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

        // Dedupe, quota and insert run as one unit: a request racing an accept
        // must not leave a pending offer on a listing that just got reserved.
        let offer = try await req.db.transaction { db -> OfferRecord in
            guard let listing = try await ListingRecord.query(on: db)
                .filter(\.$listingID == listingID).first(),
                  listing.status == Catalog.Status.active.rawValue
            else {
                throw Abort(.conflict, reason: "This listing is not accepting offers.")
            }

            let pending = try await OfferRecord.query(on: db)
                .filter(\.$listingID == listingID)
                .filter(\.$buyerID == buyerID)
                .filter(\.$status == OfferStatus.pending.rawValue)
                .first()
            guard pending == nil else {
                throw Abort(.conflict, reason: "You already have a pending offer on this listing.")
            }

            let cutoff = Date().addingTimeInterval(-OfferRules.window)
            let recent = try await OfferRecord.query(on: db)
                .filter(\.$buyerID == buyerID)
                .filter(\.$createdAt > cutoff)
                .all()
            if recent.count >= OfferRules.perWindow,
               let oldest = recent.min(by: { $0.createdAt < $1.createdAt }) {
                let seconds = max(1, Int(ceil(oldest.createdAt
                    .addingTimeInterval(OfferRules.window)
                    .timeIntervalSinceNow)))
                throw Abort(.tooManyRequests, reason:
                    "Maximum five offers per ten minutes. Try again in \(seconds) seconds.")
            }

            let created = OfferRecord(listingID: listingID, buyerID: buyerID, sellerID: sellerID,
                                      amountCents: draft.amount, note: draft.note)
            try await created.create(on: db)
            return created
        }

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

        // Re-read inside the transaction: an accept that lands between the read
        // above and this write must win, not be overwritten with "withdrawn".
        let withdrawn = try await req.db.transaction { db -> OfferRecord in
            guard let current = try await OfferRecord.find(offerID, on: db) else {
                throw Abort(.notFound, reason: "This offer is unavailable.")
            }
            guard current.status == OfferStatus.pending.rawValue else {
                throw Abort(.conflict, reason: "This offer can no longer be withdrawn.")
            }
            current.status = OfferStatus.withdrawn.rawValue
            current.decidedAt = Date()
            try await current.update(on: db)
            return current
        }

        let seller = try await Account.find(withdrawn.sellerID, on: req.db)?.displayName ?? "Seller"
        let title = try await ListingRecord.query(on: req.db)
            .filter(\.$listingID == withdrawn.listingID).first()?.title ?? "Removed listing"
        return try OfferView(offer: withdrawn, listingTitle: title, counterparty: seller)
    }

    signedInOffers.post(":id", "decline") { req async throws -> OfferView in
        let offer = try await decline(req)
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
        // ponytail: SQLite serialises writers, so the re-check below is enough
        // here; on a row-level-locking database this needs SELECT ... FOR UPDATE
        // or a conditional UPDATE with an affected-rows check.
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

/// Seller declines; accepting has its own transaction because it touches more.
private func decline(_ req: Request) async throws -> OfferRecord {
    let user = try req.auth.require(AuthenticatedUser.self)
    guard let me = UUID(uuidString: user.id), let offerID = req.parameters.get("id", as: UUID.self),
          let offer = try await OfferRecord.find(offerID, on: req.db)
    else { throw Abort(.notFound, reason: "This offer is unavailable.") }

    guard offer.sellerID == me else { throw Abort(.notFound, reason: "This offer is unavailable.") }
    guard offer.status == OfferStatus.pending.rawValue else {
        throw Abort(.conflict, reason: "This offer is no longer pending.")
    }

    offer.status = OfferStatus.declined.rawValue
    offer.decidedAt = Date()
    try await offer.update(on: req.db)
    return offer
}
