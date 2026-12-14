/*
 * OfferRoutes.swift | KU Marketplace | EECS 581
 * Purpose: Create and settle private negotiations in the listing transaction.
 * Inputs: Verified session, listing or offer ID and optional price proposal.
 * Outputs: Offer cards, account history and a revised listing on acceptance.
 * First tracked: 2026-12-04 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor, Fluent and FluentSQL.
 */

import Fluent
import FluentSQL
import Foundation
import Vapor

struct OffersBoard: Content {
    let received: [OfferView]
    let sent: [OfferView]
}

struct AcceptedOffer: Content {
    let offer: OfferView
    let listing: Listing
    let revision: String
}

private enum OfferAction: String, Sendable {
    case accept, decline, withdraw, counter
}

func registerOfferRoutes(_ app: Application) {
    let secured = app.grouped("api", "v1")
        .grouped(SessionAuthenticator(), AuthenticatedUser.guardMiddleware())

    secured.post("listings", ":id", "offers") { req async throws -> Response in
        let buyer = try messagingActor(req)
        let id = try req.parameters.require("id")
        let body = try req.content.decode(MakeOfferBody.self)
        return try await offerTransaction(req) { db in
            guard let listing = try await ListingRecord.query(on: db).filter(\.$listingID == id).first()
            else { throw Abort(.notFound, reason: "This listing is unavailable.") }
            guard listing.status == "active", let seller = UUID(uuidString: listing.ownerID) else {
                throw Abort(.conflict, reason: "This listing is not accepting offers.")
            }
            guard seller != buyer else { throw Abort(.forbidden, reason: "You cannot offer on your own listing.") }
            let peer = try await offerPeer(buyer, seller, on: db)
            // A buyer with a live bid must continue that negotiation in the existing thread.
            guard try await OfferRecord.query(on: db)
                .filter(\.$listingID == id).filter(\.$buyerID == buyer).filter(\.$status == "pending").first() == nil
            else { throw Abort(.conflict, reason: "You already have a pending offer. Open Messages to discuss it.") }
            let thread = try await offerThread(listing: id, buyer: buyer, seller: seller, on: db)
            return try await propose(body, in: thread, listing: listing, proposer: buyer,
                                     peer: peer, counter: false, on: db)
        }
    }

    secured.get("me", "offers") { req async throws -> OffersBoard in
        let me = try messagingActor(req)
        // Join the opposite account on each side so profile changes also reach old offers.
        func views(asSeller: Bool) async throws -> [OfferView] {
            let query = OfferRecord.query(on: req.db)
                .join(ListingRecord.self, on: \OfferRecord.$listingID == \ListingRecord.$listingID)
            if asSeller {
                query.filter(\.$sellerID == me)
                    .join(Account.self, on: \OfferRecord.$buyerID == \Account.$id)
            } else {
                query.filter(\.$buyerID == me)
                    .join(Account.self, on: \OfferRecord.$sellerID == \Account.$id)
            }
            let rows = try await query.sort(\.$messageSequence, .descending).all()
            return try rows.map { row in
                try OfferView(offer: row, listingTitle: row.joined(ListingRecord.self).title,
                              counterparty: row.joined(Account.self).displayName, viewer: me)
            }
        }
        return try await OffersBoard(received: views(asSeller: true), sent: views(asSeller: false))
    }

    // Counters swap proposal roles. Only the proposer can withdraw and only the other party can respond.
    for action in [OfferAction.accept, .decline, .withdraw, .counter] {
        secured.post("offers", ":id", .constant(action.rawValue)) { req async throws -> Response in
            let actor = try messagingActor(req)
            guard let id = req.parameters.get("id", as: UUID.self) else { throw Abort(.notFound) }
            let body = action == .counter ? try req.content.decode(MakeOfferBody.self) : nil
            return try await offerTransaction(req) { db in
                guard let offer = try await OfferRecord.find(id, on: db),
                      (action == .withdraw ? offer.proposerID : offer.responderID) == actor
                else { throw Abort(.notFound, reason: "This offer is unavailable.") }
                guard offer.status == "pending",
                      let listing = try await ListingRecord.query(on: db)
                        .filter(\.$listingID == offer.listingID).first(),
                      listing.status == "active", UUID(uuidString: listing.ownerID) == offer.sellerID
                else { throw Abort(.conflict, reason: "This offer is no longer pending.") }

                let peerID = actor == offer.buyerID ? offer.sellerID : offer.buyerID
                let peer = try await offerPeer(actor, peerID, on: db)
                let now = Date()
                let status: OfferStatus
                switch action {
                case .accept: status = .accepted
                case .decline: status = .declined
                case .withdraw: status = .withdrawn
                case .counter: status = .countered
                }
                offer.status = status.rawValue
                offer.decidedAt = now
                try await offer.update(on: db)

                // The old decision rolls back if the replacement price, note or quota check fails.
                if let body {
                    guard body.amountCents != offer.amountCents else {
                        throw Abort(.unprocessableEntity, reason: "A counteroffer must change the amount.")
                    }
                    let thread = try await memberConversation(offer.conversationID, actor: actor, on: db)
                    return try await propose(body, in: thread, listing: listing, proposer: actor,
                                             peer: peer, counter: true, on: db)
                }

                try await offerMessage("Offer \(offer.price) · \(offer.status.capitalized)", offer: offer,
                                       from: actor, on: db)
                let view = try OfferView(offer: offer, listingTitle: listing.title, counterparty: peer, viewer: actor)
                let response = Response(status: .ok)
                // Decline competing bids before the listing trigger closes any remaining pending offers.
                // Rotate the revision so a stale seller editor cannot overwrite this reservation.
                if action == .accept {
                    try await OfferRecord.query(on: db)
                        .filter(\.$listingID == offer.listingID).filter(\.$status == "pending")
                        .set(\.$status, to: "declined").set(\.$decidedAt, to: now).update()
                    listing.status = "reserved"
                    listing.revision = UUID().uuidString
                    listing.updatedAt = now
                    try await listing.update(on: db)
                    try response.content.encode(AcceptedOffer(offer: view, listing: listing.listing,
                                                              revision: listing.revision ?? "initial"))
                } else {
                    try response.content.encode(view)
                }
                return response
            }
        }
    }
}

private func offerPeer(_ actor: UUID, _ peerID: UUID, on db: any Database) async throws -> String {
    guard try await blockState(actor: actor, peer: peerID, on: db).canMessage,
          let peer = try await Account.find(peerID, on: db), peer.verified, peer.suspendedAt == nil
    else { throw Abort(.forbidden, reason: "Messaging is unavailable for this listing.") }
    return peer.displayName
}

private func propose(_ body: MakeOfferBody, in thread: ConversationRecord, listing: ListingRecord,
                     proposer: UUID, peer: String, counter: Bool, on db: any Database) async throws -> Response {
    let draft = try validateOffer(body, askingCents: listing.priceCents)
    let cutoff = Date().addingTimeInterval(-OfferRules.window)
    // Count both opening bids and counteroffers against the sender’s rolling quota.
    let recent = try await OfferRecord.query(on: db)
        .filter(\.$proposerID == proposer).filter(\.$createdAt > cutoff)
        .sort(\.$createdAt, .ascending).all()
    if recent.count >= OfferRules.perWindow, let oldest = recent.first {
        let seconds = max(1, Int(ceil(oldest.createdAt.addingTimeInterval(OfferRules.window).timeIntervalSinceNow)))
        throw Abort(.tooManyRequests, reason: "Maximum five offers per ten minutes. Try again in \(seconds) seconds.")
    }
    let offer = try await postOffer(in: thread, from: proposer, amount: draft.amount, note: draft.note,
                                    counter: counter, on: db)
    let response = Response(status: .created)
    try response.content.encode(try OfferView(offer: offer, listingTitle: listing.title,
                                              counterparty: peer, viewer: proposer))
    return response
}

private func offerTransaction(_ req: Request,
                              operation: @escaping @Sendable (any Database) async throws -> Response) async throws -> Response {
    do {
        return try await req.db.transaction { db in
            guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
            // Take SQLite's writer lock before checking ownership, status or blocks.
            try await sql.raw("UPDATE offers SET status = status WHERE 0").run()
            return try await operation(db)
        }
    } catch let failure as ListingFieldErrors {
        // Translate field errors after rollback so a failed counter leaves the original offer pending.
        let response = Response(status: .unprocessableEntity)
        try response.content.encode(FieldErrorBody(message: "Check the highlighted fields.", fieldErrors: failure.fields))
        return response
    }
}
