/*
 * Meetups.swift | KU Marketplace | EECS 581
 * Purpose: Track pickup confirmations and buyer feedback after an accepted offer.
 * Inputs: Offer participants, confirmation actions and ratings.
 * Outputs: Meetup state and public seller reviews.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Fluent
import FluentSQL
import Foundation
import Vapor

struct CreateMeetups: AsyncMigration {
    func prepare(on db: any Database) async throws {
        try await db.transaction { db in
            guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
            try await sql.raw("""
                CREATE TABLE IF NOT EXISTS meetups (
                    offer_id BLOB PRIMARY KEY NOT NULL REFERENCES offers(id),
                    listing_id TEXT NOT NULL REFERENCES listings(listing_id),
                    eligible INTEGER NOT NULL DEFAULT 1,
                    buyer_confirmed INTEGER NOT NULL DEFAULT 0,
                    seller_confirmed INTEGER NOT NULL DEFAULT 0,
                    rating INTEGER, comment TEXT, reviewed_at REAL,
                    CHECK (rating IS NULL OR
                           (rating BETWEEN 1 AND 5 AND buyer_confirmed = 1 AND seller_confirmed = 1))
                )
                """).run()
            // A listing can have several past sales but only one deal can accept new confirmations.
            try await sql.raw("""
                CREATE UNIQUE INDEX IF NOT EXISTS current_meetup ON meetups(listing_id) WHERE eligible = 1
                """).run()
            // Preserve existing reservations, with neither participant confirmed.
            try await sql.raw("""
                INSERT INTO meetups (offer_id, listing_id)
                SELECT o.id, l.listing_id FROM listings l JOIN offers o ON o.listing_id = l.listing_id
                WHERE l.status IN ('reserved', 'sold') AND o.status = 'accepted'
                  AND NOT EXISTS (SELECT 1 FROM meetups m WHERE m.listing_id = l.listing_id)
                  AND o.message_sequence = (SELECT MAX(a.message_sequence) FROM offers a
                      WHERE a.listing_id = l.listing_id AND a.status = 'accepted')
                """).run()
            try await sql.raw("""
                -- Link the accepted offer and meetup in the same transaction.
                CREATE TRIGGER IF NOT EXISTS start_meetup AFTER UPDATE OF status ON offers
                WHEN OLD.status = 'pending' AND NEW.status = 'accepted'
                BEGIN
                    INSERT INTO meetups (offer_id, listing_id) VALUES (NEW.id, NEW.listing_id);
                END
                """).run()
            // Offer history stays accepted even after relisting or manual re-reservation.
            try await sql.raw("""
                CREATE TRIGGER IF NOT EXISTS end_meetup AFTER UPDATE OF status ON listings
                WHEN NEW.status IN ('active', 'deleted') AND OLD.status <> NEW.status
                BEGIN
                    UPDATE meetups SET eligible = 0 WHERE listing_id = NEW.listing_id AND eligible = 1;
                END
                """).run()
        }
    }

    func revert(on db: any Database) async throws {
        guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
        try await sql.raw("DROP TRIGGER end_meetup").run()
        try await sql.raw("DROP TRIGGER start_meetup").run()
        try await db.schema("meetups").delete()
    }
}

struct MeetupView: Content {
    let offerId: UUID
    let isBuyer: Bool
    let confirmedByMe: Bool
    let confirmedByPeer: Bool
    let rating: Int?
}

struct SellerReviewSummary: Content {
    struct Review: Content {
        let rating: Int
        let comment: String?
    }
    let confirmedMeetups: Int
    let reviewCount: Int
    let averageRating: Double?
    let reviews: [Review]
}

struct MeetupConfirmation: Content {
    let offerId: UUID
}

struct SellerReviewInput: Content {
    let offerId: UUID
    let rating: Int
    let comment: String?
}

private enum MeetupAction: Sendable {
    case read
    case confirm(MeetupConfirmation)
    case review(SellerReviewInput)
}

func registerMeetupRoutes(_ app: Application) {
    let api = app.grouped("api", "v1")
    let meetup = api.grouped("conversations", ":id", "meetup")
        .grouped(SessionAuthenticator(), AuthenticatedUser.guardMiddleware())

    meetup.get { req async throws -> MeetupView in
        try await handleMeetup(req, .read)
    }
    meetup.post("confirm") { req async throws -> MeetupView in
        try await handleMeetup(req, .confirm(req.content.decode(MeetupConfirmation.self)))
    }
    meetup.post("review") { req async throws -> MeetupView in
        try await handleMeetup(req, .review(req.content.decode(SellerReviewInput.self)))
    }
    api.get("listings", ":id", "seller-reviews") { req async throws -> SellerReviewSummary in
        let id = try req.parameters.require("id")
        return try await req.db.transaction { db in
            try await sellerReviews(listingID: id, on: db)
        }
    }
}

private func handleMeetup(_ req: Request, _ action: MeetupAction) async throws -> MeetupView {
    let actor = try messagingActor(req)
    guard let id = req.parameters.get("id", as: UUID.self),
          let token = req.headers.bearerAuthorization?.token else { throw Abort(.notFound) }
    return try await req.db.transaction { db in
        guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
        // Serialize changes with offer decisions, relisting, logout and blocks.
        switch action {
        case .read: break
        case .confirm, .review:
            // Begin a SQLite write transaction before checking eligibility.
            // A competing confirmation must see the previous commit.
            try await sql.raw("UPDATE meetups SET eligible = eligible WHERE 0").run()
            guard try await AuthCredential.query(on: db)
                .filter(\.$userID == actor).filter(\.$kind == "session")
                .filter(\.$tokenHash == sessionTokenDigest(token)).filter(\.$used == false)
                .filter(\.$expiresAt > Date()).first() != nil else { throw Abort(.unauthorized) }
        }

        let thread = try await memberConversation(id, actor: actor, on: db)
        let buyer = thread.buyerID, seller = thread.sellerID
        let isBuyer = actor == buyer
        guard buyer != seller,
              try await blockState(actor: actor, peer: isBuyer ? seller : buyer, on: db).canMessage,
              let buyerAccount = try await Account.find(buyer, on: db),
              let sellerAccount = try await Account.find(seller, on: db),
              buyerAccount.verified, buyerAccount.suspendedAt == nil,
              sellerAccount.verified, sellerAccount.suspendedAt == nil else { throw Abort(.forbidden) }

        struct State: Decodable {
            let offer_id: UUID
            let owner_id: String
            let buyer_confirmed, seller_confirmed: Int
            let rating: Int?
            let comment: String?
        }
        // Match the entire deal to the authenticated thread. A later reservation can reuse the listing ID.
        guard let row = try await sql.raw("""
            SELECT m.offer_id, m.buyer_confirmed, m.seller_confirmed, m.rating, m.comment, l.owner_id
            FROM meetups m JOIN offers o ON m.offer_id = o.id AND m.listing_id = o.listing_id
            JOIN listings l ON m.listing_id = l.listing_id
            WHERE m.eligible = 1 AND l.status IN ('reserved', 'sold') AND o.status = 'accepted'
              AND o.conversation_id = \(bind: id) AND o.listing_id = \(bind: thread.listingID)
              AND o.buyer_id = \(bind: buyer) AND o.seller_id = \(bind: seller)
            """).first(decoding: State.self),
              UUID(uuidString: row.owner_id) == seller
        else { throw Abort(.notFound) }

        let offer = row.offer_id
        var buyerConfirmed = row.buyer_confirmed == 1
        var sellerConfirmed = row.seller_confirmed == 1
        var rating = row.rating

        switch action {
        case .read:
            break
        case .confirm(let input):
            guard input.offerId == offer else { throw Abort(.conflict, reason: "Refresh this meetup.") }
            // Retrying one side never clears the other participant’s confirmation.
            buyerConfirmed = buyerConfirmed || isBuyer
            sellerConfirmed = sellerConfirmed || !isBuyer
            try await sql.raw("""
                UPDATE meetups SET buyer_confirmed = \(bind: buyerConfirmed ? 1 : 0),
                    seller_confirmed = \(bind: sellerConfirmed ? 1 : 0) WHERE offer_id = \(bind: offer)
                """).run()
        case .review(let input):
            guard isBuyer else { throw Abort(.forbidden) }
            guard input.offerId == offer, buyerConfirmed, sellerConfirmed else {
                throw Abort(.conflict, reason: "Refresh this meetup. Both people need to confirm first.")
            }
            let comment = input.comment?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard (1...5).contains(input.rating), comment.count <= 300 else {
                throw Abort(.unprocessableEntity, reason: "Choose 1–5 stars and keep your review to 300 characters.")
            }
            // An identical retry is safe after a lost response. A different review would overwrite published feedback.
            if let existing = rating {
                let prior = row.comment ?? ""
                guard existing == input.rating, prior == comment else {
                    throw Abort(.conflict, reason: "You already reviewed this meetup.")
                }
            } else {
                rating = input.rating
                try await sql.raw("""
                    UPDATE meetups SET rating = \(bind: input.rating), comment = NULLIF(\(bind: comment), ''),
                        reviewed_at = \(bind: Date().timeIntervalSince1970) WHERE offer_id = \(bind: offer)
                    """).run()
            }
        }
        return MeetupView(offerId: offer, isBuyer: isBuyer,
                          confirmedByMe: isBuyer ? buyerConfirmed : sellerConfirmed,
                          confirmedByPeer: isBuyer ? sellerConfirmed : buyerConfirmed, rating: rating)
    }
}

private func sellerReviews(listingID: String, on db: any Database) async throws -> SellerReviewSummary {
    guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
    guard let listing = try await ListingRecord.query(on: db).field(\.$ownerID)
        .filter(\.$listingID == listingID).filter(\.$status == "active").first() else {
        throw Abort(.notFound)
    }
    guard let seller = UUID(uuidString: listing.ownerID),
          let account = try await Account.find(seller, on: db),
          account.suspendedAt == nil, account.verified else {
        return SellerReviewSummary(confirmedMeetups: 0, reviewCount: 0, averageRating: nil, reviews: [])
    }

    struct Totals: Decodable {
        let confirmed: Int
        let reviews: Int
        let average: Double?
    }
    // A seller cannot erase published feedback by relisting or deleting the original item.
    // Count completed pickups even when no review was submitted. Average only the ratings provided.
    guard let totals = try await sql.raw("""
        SELECT COUNT(*) AS confirmed, COUNT(m.rating) AS reviews, AVG(m.rating) AS average
        FROM offers o JOIN meetups m ON m.offer_id = o.id
        WHERE o.seller_id = \(bind: seller) AND m.buyer_confirmed = 1 AND m.seller_confirmed = 1
        """).first(decoding: Totals.self) else { throw Abort(.internalServerError) }
    // Return the ten latest public comments and scores without buyer or conversation identifiers.
    let reviews = try await sql.raw("""
        SELECT m.rating, m.comment FROM offers o JOIN meetups m ON m.offer_id = o.id
        WHERE o.seller_id = \(bind: seller) AND m.buyer_confirmed = 1 AND m.seller_confirmed = 1
          AND m.rating IS NOT NULL
        ORDER BY m.reviewed_at DESC, m.offer_id LIMIT 10
        """).all(decoding: SellerReviewSummary.Review.self)
    return SellerReviewSummary(confirmedMeetups: totals.confirmed, reviewCount: totals.reviews,
                               averageRating: totals.average, reviews: reviews)
}
