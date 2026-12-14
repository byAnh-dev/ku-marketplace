/*
 * OfferTests.swift | KU Marketplace | EECS 581
 * Purpose: Exercise negotiation permissions and migration of legacy proposals.
 * Inputs: Test sessions, listings, offers and a database fixture.
 * Outputs: Assertions for decisions, quotas, privacy and chat history.
 * First tracked: 2026-12-04 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Swift Testing and VaporTesting.
 */

@testable import Marketplace
import Fluent
import FluentSQL
import Foundation
import Testing
import VaporTesting

/// Requirements 27 and 28: offers are validated, private to their two parties,
/// withdrawable, and accepting one settles the whole board.
@Suite struct OfferTests {
    private let password = "Offer-tests-password-2026"

    private func account(_ app: Application, email: String) async throws -> (token: String, id: UUID) {
        let user = Account(displayName: "Offer Student", email: email,
                           passwordHash: try await app.password.async.hash(password))
        user.verified = true
        try await user.create(on: app.db)
        let login = try await app.testing().sendRequest(.POST, "api/v1/auth/login", beforeRequest: { req in
            try req.content.encode(LoginBody(email: email, password: password))
        })
        try #require(login.status == .ok)
        return (try login.content.decode(LoginResponse.self).token, try user.requireID())
    }

    private func publish(_ app: Application, token: String, price: Int = 5000) async throws -> Listing {
        let response = try await app.testing().sendRequest(.POST, "api/v1/listings", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            try req.content.encode(CreateListingBody(
                title: "Offer target", description: "Something to bid on.", priceCents: price,
                category: "Electronics", condition: "Good", pickupArea: "Watson Library"))
        })
        try #require(response.status == .created)
        return try response.content.decode(Listing.self)
    }

    private func offer(_ app: Application, token: String, listing: String,
                       amount: Int?, note: String? = nil) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.POST, "api/v1/listings/\(listing)/offers", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            try req.content.encode(MakeOfferBody(amountCents: amount, note: note))
        })
    }

    private func act(_ app: Application, token: String, path: String) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.POST, path, headers: ["Authorization": "Bearer \(token)"])
    }

    private func board(_ app: Application, token: String) async throws -> OffersBoard {
        let response = try await app.testing().sendRequest(.GET, "api/v1/me/offers",
                                                          headers: ["Authorization": "Bearer \(token)"])
        try #require(response.status == .ok)
        return try response.content.decode(OffersBoard.self)
    }

    @Test func aValidOfferIsPendingAndVisibleToBothSides() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller@ku.edu")
            let buyer = try await account(app, email: "buyer@ku.edu")
            let listing = try await publish(app, token: seller.token)

            let created = try await offer(app, token: buyer.token, listing: listing.id, amount: 4500, note: "Can pick up today")
            try #require(created.status == .created)
            let view = try created.content.decode(OfferView.self)
            #expect(view.status == "pending")
            #expect(view.amountCents == 4500)
            #expect(view.listingTitle == "Offer target")
            #expect(view.decidedAt == nil)
            #expect(view.counterparty == "Offer Student")

            let buyerBoard = try await board(app, token: buyer.token)
            #expect(buyerBoard.sent.map(\.id) == [view.id])
            #expect(buyerBoard.received.isEmpty)

            let sellerBoard = try await board(app, token: seller.token)
            #expect(sellerBoard.received.map(\.id) == [view.id])
            #expect(sellerBoard.sent.isEmpty)
        }
    }

    @Test func invalidDuplicateAndOutOfRangeOffersAreRefused() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller2@ku.edu")
            let buyer = try await account(app, email: "buyer2@ku.edu")
            let listing = try await publish(app, token: seller.token, price: 5000)

            let missing = try await offer(app, token: buyer.token, listing: listing.id, amount: nil)
            #expect(missing.status == .unprocessableEntity)
            #expect(try #require(try? missing.content.decode(FieldErrorBody.self).fieldErrors)["amountCents"] != nil)

            let tooHigh = try await offer(app, token: buyer.token, listing: listing.id, amount: 5001)
            #expect(tooHigh.status == .unprocessableEntity, "an offer above the asking price must be refused")

            let longNote = try await offer(app, token: buyer.token, listing: listing.id, amount: 4000,
                                           note: String(repeating: "x", count: 501))
            #expect(longNote.status == .unprocessableEntity)

            let own = try await offer(app, token: seller.token, listing: listing.id, amount: 4000)
            #expect(own.status == .forbidden)

            let first = try await offer(app, token: buyer.token, listing: listing.id, amount: 4200)
            try #require(first.status == .created)
            let duplicate = try await offer(app, token: buyer.token, listing: listing.id, amount: 4300)
            #expect(duplicate.status == .conflict, "one pending offer per buyer per listing")
        }
    }

    @Test func reservedListingRefusesNewOffers() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller3@ku.edu")
            let buyer = try await account(app, email: "buyer3@ku.edu")
            let listing = try await publish(app, token: seller.token)

            let found = try await ListingRecord.query(on: app.db)
                .filter(\.$listingID == listing.id)
                .first()
            let record = try #require(found)
            record.status = Catalog.Status.reserved.rawValue
            try await record.update(on: app.db)

            let blocked = try await offer(app, token: buyer.token, listing: listing.id, amount: 1000)
            #expect(blocked.status == .conflict, "a reserved listing takes no new offers")
        }
    }

    @Test func blockedUsersCannotOffer() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller4@ku.edu")
            let buyer = try await account(app, email: "buyer4@ku.edu")
            let listing = try await publish(app, token: seller.token)
            _ = try await setUserBlock(true, actor: seller.id, peer: buyer.id, on: app.db)

            let refused = try await offer(app, token: buyer.token, listing: listing.id, amount: 1500)
            #expect(refused.status == .forbidden)
        }
    }

    @Test func withdrawIsBuyerOnlyAndFinal() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller5@ku.edu")
            let buyer = try await account(app, email: "buyer5@ku.edu")
            let listing = try await publish(app, token: seller.token)
            let created = try await offer(app, token: buyer.token, listing: listing.id, amount: 3000)
            let view = try created.content.decode(OfferView.self)

            let bySeller = try await act(app, token: seller.token, path: "api/v1/offers/\(view.id)/withdraw")
            #expect(bySeller.status == .notFound, "only the buyer withdraws")

            let byBuyer = try await act(app, token: buyer.token, path: "api/v1/offers/\(view.id)/withdraw")
            try #require(byBuyer.status == .ok)
            #expect(try byBuyer.content.decode(OfferView.self).status == "withdrawn")

            let again = try await act(app, token: buyer.token, path: "api/v1/offers/\(view.id)/withdraw")
            #expect(again.status == .conflict)

            let accept = try await act(app, token: seller.token, path: "api/v1/offers/\(view.id)/accept")
            #expect(accept.status == .conflict, "a withdrawn offer cannot be accepted")
        }
    }

    // A losing buyer must see a settled offer even when the seller acts only on the winner.
    @Test func acceptingSettlesCompetingOffersAndReservesTheListing() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller6@ku.edu")
            let first = try await account(app, email: "first@ku.edu")
            let second = try await account(app, email: "second@ku.edu")
            let listing = try await publish(app, token: seller.token)

            let low = try (await offer(app, token: first.token, listing: listing.id, amount: 3000))
                .content.decode(OfferView.self)
            let high = try (await offer(app, token: second.token, listing: listing.id, amount: 4500))
                .content.decode(OfferView.self)

            let stranger = try await account(app, email: "stranger6@ku.edu")
            let foreign = try await act(app, token: stranger.token, path: "api/v1/offers/\(low.id)/accept")
            #expect(foreign.status == .notFound, "only the seller decides")

            let accepted = try await act(app, token: seller.token, path: "api/v1/offers/\(high.id)/accept")
            try #require(accepted.status == .ok)
            let result = try accepted.content.decode(AcceptedOffer.self)
            #expect(result.offer.status == "accepted")
            #expect(result.offer.decidedAt != nil)
            #expect(result.listing.priceCents == 4500 || result.listing.id == listing.id)
            #expect(result.revision != "initial")

            // The loser is declined and the listing left the public feed.
            let sellerBoard = try await board(app, token: seller.token)
            #expect(sellerBoard.received.first { $0.id == low.id }?.status == "declined")
            #expect(sellerBoard.received.first { $0.id == high.id }?.status == "accepted")
            let feed = try await app.testing().sendRequest(.GET, "api/v1/listings?per=50")
            #expect(try feed.content.decode([Listing].self).isEmpty, "accepting reserves the listing")

            // A second accept on the same listing cannot happen.
            let late = try await act(app, token: seller.token, path: "api/v1/offers/\(low.id)/accept")
            #expect(late.status == .conflict)
        }
    }

    @Test func declineIsSellerOnlyAndStampsTheDecision() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller7@ku.edu")
            let buyer = try await account(app, email: "buyer7@ku.edu")
            let listing = try await publish(app, token: seller.token)
            let view = try (await offer(app, token: buyer.token, listing: listing.id, amount: 2500))
                .content.decode(OfferView.self)

            let byBuyer = try await act(app, token: buyer.token, path: "api/v1/offers/\(view.id)/decline")
            #expect(byBuyer.status == .notFound)

            let declined = try await act(app, token: seller.token, path: "api/v1/offers/\(view.id)/decline")
            try #require(declined.status == .ok)
            let updated = try declined.content.decode(OfferView.self)
            #expect(updated.status == "declined")
            #expect(updated.decidedAt != nil)

            // The listing stays active, so the buyer could offer again later.
            let feed = try await app.testing().sendRequest(.GET, "api/v1/listings?per=50")
            #expect(try feed.content.decode([Listing].self).map(\.id) == [listing.id])
        }
    }

    @Test func offersAreRateLimited() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller8@ku.edu")
            let buyer = try await account(app, email: "buyer8@ku.edu")

            // Publishing six would hit the five-per-ten-minutes listing quota,
            // so the targets are seeded directly.
            var listings: [Listing] = []
            for index in 0..<6 {
                let id = "quota-\(index)"
                let listing = Listing(id: id, title: "Quota target \(index)",
                                      description: "Seeded for the rate-limit test.",
                                      priceCents: 10_000 - index, condition: "Good",
                                      category: "Electronics", sellerDisplayName: "Offer Student",
                                      pickupArea: "Watson Library", photoURLs: [])
                // Inserted straight into the table: Catalog.add would apply the
                // seller's five-listings-per-ten-minutes quota.
                try await ListingRecord(row: Catalog.Row(ownerID: seller.id.uuidString,
                                                         status: .active, listing: listing))
                    .create(on: app.db)
                listings.append(listing)
            }

            for listing in listings.prefix(5) {
                let created = try await offer(app, token: buyer.token, listing: listing.id, amount: 500)
                try #require(created.status == .created)
            }
            let throttled = try await offer(app, token: buyer.token, listing: listings[5].id, amount: 500)
            #expect(throttled.status == .tooManyRequests, "a sixth offer inside ten minutes must be throttled")
        }
    }

    // Replay a pre-chat offer through the migration before checking block behavior.
    @Test func previousOffersBecomePrivateCardsAndCloseWhenBlocked() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "old-seller@ku.edu")
            let buyer = try await account(app, email: "old-buyer@ku.edu")
            let listing = try await publish(app, token: seller.token)
            let id = UUID()
            let upgrade = LinkOffersToMessages()
            try await upgrade.revert(on: app.db)
            let sql = try #require(app.db as? any SQLDatabase)
            try await sql.raw("""
                INSERT INTO offers (id, listing_id, buyer_id, seller_id, amount_cents, note, status, created_at)
                VALUES (\(bind: id), \(bind: listing.id), \(bind: buyer.id), \(bind: seller.id),
                        3750, 'Pick up at noon', 'pending', 1735689600.0)
                """).run()
            try await upgrade.prepare(on: app.db)
            let migrated = try await board(app, token: seller.token)
            let view = try #require(migrated.received.first)
            #expect(view.id == id.uuidString)
            #expect(view.note == "Pick up at noon")
            #expect(view.createdAt == "2025-01-01T00:00:00Z")
            #expect(!view.isMine)
            let stored = try await OfferRecord.find(id, on: app.db)
            #expect(MessageEncryption.isEncrypted(stored?.note ?? ""))
            let thread = try await MessageRecord.query(on: app.db).filter(\.$conversationID == view.conversationId).all()
            #expect(thread.count == 1)
            #expect(thread.first?.recipientID == seller.id)
            _ = try await setUserBlock(true, actor: buyer.id, peer: seller.id, on: app.db)
            let after = try await board(app, token: seller.token)
            #expect(after.received.first?.status == "closed")
            let response = try await act(app, token: seller.token, path: "api/v1/offers/\(id)/accept")
            #expect(response.status == .conflict)
        }
    }
}
