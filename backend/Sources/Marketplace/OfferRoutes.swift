import Fluent
import Foundation
import Vapor

/// Requirements 27 and 28: make, withdraw, accept and decline offers.
///
/// Accepting is the only action that touches more than its own row: it reserves
/// the listing and declines every competing pending offer in the same
/// transaction, so the board cannot end up with two winners.
struct OffersBoard: Content {
    let received: [OfferView]
    let sent: [OfferView]
}

struct AcceptedOffer: Content {
    let offer: OfferView
    let listing: Listing
    let revision: String
}

func registerOfferRoutes(_ app: Application) {
    let listings = app.grouped("api", "v1", "listings")
    let offers = app.grouped("api", "v1", "offers")
    let mine = app.grouped("api", "v1", "me")

    let signedIn = listings.grouped(SessionAuthenticator(), AuthenticatedUser.guardMiddleware())
    let signedInOffers = offers.grouped(SessionAuthenticator(), AuthenticatedUser.guardMiddleware())
    let signedInMine = mine.grouped(SessionAuthenticator(), AuthenticatedUser.guardMiddleware())

    signedIn.post(":id", "offers") { req async throws -> Response in
        let user = try req.auth.require(AuthenticatedUser.self)
        guard user.verified, let buyerID = UUID(uuidString: user.id) else {
            throw Abort(.forbidden, reason: "Verify your KU email before making offers.")
        }
        guard let listingID = req.parameters.get("id"),
              let record = try await ListingRecord.query(on: req.db)
                  .filter(\.$listingID == listingID).first()
        else {
            throw Abort(.notFound, reason: "This listing is unavailable.")
        }
        // Only active listings take offers: Reserved already has a winner and
        // Sold is gone.
        guard record.status == Catalog.Status.active.rawValue else {
            throw Abort(.conflict, reason: "This listing is not accepting offers.")
        }
        guard let sellerID = UUID(uuidString: record.ownerID) else {
            throw Abort(.conflict, reason: "This listing is not accepting offers.")
        }
        guard sellerID != buyerID else {
            throw Abort(.forbidden, reason: "You cannot make an offer on your own listing.")
        }

        // Same rule messaging uses: a block in either direction stops contact.
        let blocks = try await blockState(actor: buyerID, peer: sellerID, on: req.db)
        guard blocks.canMessage else {
            throw Abort(.forbidden, reason: "You cannot make an offer on this listing.")
        }

        let body = try req.content.decode(MakeOfferBody.self)
        let draft: (amount: Int, note: String?)
        do {
            draft = try validateOffer(body, askingCents: record.priceCents)
        } catch let failure as ListingFieldErrors {
            let response = Response(status: .unprocessableEntity)
            try response.content.encode(FieldErrorBody(message: "Check the highlighted fields.",
                                                       fieldErrors: failure.fields))
            return response
        }

        let pending = try await OfferRecord.query(on: req.db)
            .filter(\.$listingID == listingID)
            .filter(\.$buyerID == buyerID)
            .filter(\.$status == OfferStatus.pending.rawValue)
            .first()
        guard pending == nil else {
            throw Abort(.conflict, reason: "You already have a pending offer on this listing.")
        }

        // Five offers per rolling ten minutes, counted per buyer.
        let cutoff = Date().addingTimeInterval(-OfferRules.window)
        let recent = try await OfferRecord.query(on: req.db)
            .filter(\.$buyerID == buyerID)
            .filter(\.$createdAt > cutoff)
            .all()
        if recent.count >= OfferRules.perWindow,
           let oldest = recent.sorted(by: { $0.createdAt < $1.createdAt }).first {
            let seconds = max(1, Int(ceil(oldest.createdAt
                .addingTimeInterval(OfferRules.window)
                .timeIntervalSinceNow)))
            let response = Response(status: .tooManyRequests)
            response.headers.replaceOrAdd(name: .retryAfter, value: String(seconds))
            response.headers.contentType = .json
            try response.content.encode(["reason":
                "Maximum five offers per ten minutes. Try again in \(seconds) seconds."])
            return response
        }

        let offer = OfferRecord(listingID: listingID, buyerID: buyerID, sellerID: sellerID,
                                amountCents: draft.amount, note: draft.note)
        try await offer.create(on: req.db)

        let sellerName = try await Account.find(sellerID, on: req.db)?.displayName ?? "Seller"
        let response = Response(status: .created)
        try response.content.encode(try OfferView(offer: offer, listingTitle: record.title,
                                                  counterparty: sellerName))
        return response
    }

    signedInMine.get("offers") { req async throws -> OffersBoard in
        let user = try req.auth.require(AuthenticatedUser.self)
        guard let me = UUID(uuidString: user.id) else {
            throw Abort(.unauthorized)
        }

        let receivedRows = try await OfferRecord.query(on: req.db)
            .filter(\.$sellerID == me).sort(\.$createdAt, .descending).all()
        let sentRows = try await OfferRecord.query(on: req.db)
            .filter(\.$buyerID == me).sort(\.$createdAt, .descending).all()

        func views(_ rows: [OfferRecord], asSeller: Bool) async throws -> [OfferView] {
            var out: [OfferView] = []
            for row in rows {
                let listing = try await ListingRecord.query(on: req.db)
                    .filter(\.$listingID == row.listingID).first()
                let peerID = asSeller ? row.buyerID : row.sellerID
                let peer = try await Account.find(peerID, on: req.db)?.displayName ?? "Student"
                out.append(try OfferView(offer: row, listingTitle: listing?.title ?? "Removed listing",
                                         counterparty: peer))
            }
            return out
        }

        return OffersBoard(received: try await views(receivedRows, asSeller: true),
                           sent: try await views(sentRows, asSeller: false))
    }

    signedInOffers.post(":id", "withdraw") { req async throws -> OfferView in
        let user = try req.auth.require(AuthenticatedUser.self)
        guard let me = UUID(uuidString: user.id), let offerID = req.parameters.get("id", as: UUID.self),
              let offer = try await OfferRecord.find(offerID, on: req.db)
        else { throw Abort(.notFound, reason: "This offer is unavailable.") }

        guard offer.buyerID == me else { throw Abort(.notFound, reason: "This offer is unavailable.") }
        guard offer.status == OfferStatus.pending.rawValue else {
            throw Abort(.conflict, reason: "This offer can no longer be withdrawn.")
        }

        offer.status = OfferStatus.withdrawn.rawValue
        offer.decidedAt = Date()
        try await offer.update(on: req.db)

        let seller = try await Account.find(offer.sellerID, on: req.db)?.displayName ?? "Seller"
        let title = try await ListingRecord.query(on: req.db)
            .filter(\.$listingID == offer.listingID).first()?.title ?? "Removed listing"
        return try OfferView(offer: offer, listingTitle: title, counterparty: seller)
    }

    signedInOffers.post(":id", "decline") { req async throws -> OfferView in
        let offer = try await decideOffer(req, accept: false)
        let buyer = try await Account.find(offer.buyerID, on: req.db)?.displayName ?? "Student"
        let title = try await ListingRecord.query(on: req.db)
            .filter(\.$listingID == offer.listingID).first()?.title ?? "Removed listing"
        return try OfferView(offer: offer, listingTitle: title, counterparty: buyer)
    }

    signedInOffers.post(":id", "accept") { req async throws -> AcceptedOffer in
        let user = try req.auth.require(AuthenticatedUser.self)
        guard let me = UUID(uuidString: user.id), let offerID = req.parameters.get("id", as: UUID.self)
        else { throw Abort(.notFound, reason: "This offer is unavailable.") }
        guard let found = try await OfferRecord.find(offerID, on: req.db) else {
            throw Abort(.notFound, reason: "This offer is unavailable.")
        }
        guard found.sellerID == me else { throw Abort(.notFound, reason: "This offer is unavailable.") }
        guard found.status == OfferStatus.pending.rawValue else {
            throw Abort(.conflict, reason: "This offer is no longer pending.")
        }
        guard let record = try await ListingRecord.query(on: req.db)
            .filter(\.$listingID == found.listingID).first(),
              record.status == Catalog.Status.active.rawValue
        else {
            throw Abort(.conflict, reason: "This listing is not accepting offers.")
        }

        // Accept, decline the competition and reserve the listing as one unit.
        let result = try await req.db.transaction { db -> (OfferRecord, ListingRecord) in
            guard let offer = try await OfferRecord.find(offerID, on: db) else {
                throw Abort(.notFound, reason: "This offer is unavailable.")
            }
            guard offer.status == OfferStatus.pending.rawValue else {
                throw Abort(.conflict, reason: "This offer is no longer pending.")
            }
            guard let listing = try await ListingRecord.query(on: db)
                .filter(\.$listingID == offer.listingID).first(),
                  listing.status == Catalog.Status.active.rawValue
            else {
                throw Abort(.conflict, reason: "This listing is not accepting offers.")
            }

            let now = Date()
            offer.status = OfferStatus.accepted.rawValue
            offer.decidedAt = now
            try await offer.update(on: db)

            let competitors = try await OfferRecord.query(on: db)
                .filter(\.$listingID == offer.listingID)
                .filter(\.$status == OfferStatus.pending.rawValue)
                .all()
            for competitor in competitors where try competitor.requireID() != offer.requireID() {
                competitor.status = OfferStatus.declined.rawValue
                competitor.decidedAt = now
                try await competitor.update(on: db)
            }

            listing.status = Catalog.Status.reserved.rawValue
            listing.revision = UUID().uuidString
            listing.updatedAt = now
            try await listing.update(on: db)
            return (offer, listing)
        }

        let buyer = try await Account.find(result.0.buyerID, on: req.db)?.displayName ?? "Student"
        return AcceptedOffer(
            offer: try OfferView(offer: result.0, listingTitle: result.1.title, counterparty: buyer),
            listing: result.1.listing,
            revision: result.1.revision ?? "initial"
        )
    }
}

/// Shared seller decision: owner-only, pending-only, listing must still be active.
private func decideOffer(_ req: Request, accept: Bool) async throws -> OfferRecord {
    let user = try req.auth.require(AuthenticatedUser.self)
    guard let me = UUID(uuidString: user.id), let offerID = req.parameters.get("id", as: UUID.self),
          let offer = try await OfferRecord.find(offerID, on: req.db)
    else { throw Abort(.notFound, reason: "This offer is unavailable.") }

    guard offer.sellerID == me else { throw Abort(.notFound, reason: "This offer is unavailable.") }
    guard offer.status == OfferStatus.pending.rawValue else {
        throw Abort(.conflict, reason: "This offer is no longer pending.")
    }

    offer.status = (accept ? OfferStatus.accepted : OfferStatus.declined).rawValue
    offer.decidedAt = Date()
    try await offer.update(on: req.db)
    return offer
}
