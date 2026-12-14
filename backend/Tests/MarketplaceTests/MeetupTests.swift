/*
 * MeetupTests.swift | KU Marketplace | EECS 581
 * Purpose: Verify participant confirmations and rating eligibility.
 * Inputs: Isolated test accounts and database fixtures.
 * Outputs: Pass or failure details for each test case.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Swift Testing and VaporTesting.
 */

@testable import Marketplace
import Fluent
import Foundation
import Testing
import VaporTesting

@Suite struct MeetupTests {
    private struct Participant {
        let id: UUID
        let token: String
    }

    private func account(_ app: Application, _ name: String) async throws -> Participant {
        let user = Account(displayName: name, email: "\(name)@ku.edu", passwordHash: "unused")
        user.verified = true
        try await user.create(on: app.db)
        let session = try await issueSession(for: user, on: app.db)
        return Participant(id: try user.requireID(), token: session.token)
    }

    private func publish(_ app: Application, _ seller: Participant) async throws -> String {
        let response = try await app.testing().sendRequest(.POST, "api/v1/listings", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: seller.token)
            try req.content.encode(CreateListingBody(
                title: "Reading lamp", description: "Desk lamp with adjustable neck.", priceCents: 5000,
                category: "Electronics", condition: "Good", pickupArea: "Watson Library"))
        })
        try #require(response.status == .created)
        return try response.content.decode(Listing.self).id
    }

    private func bid(_ app: Application, _ buyer: Participant, _ listing: String) async throws -> OfferView {
        let result = try await app.testing().sendRequest(.POST, "api/v1/listings/\(listing)/offers",
                                                        beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: buyer.token)
            try req.content.encode(MakeOfferBody(amountCents: 4200, note: "Private note"))
        })
        try #require(result.status == .created)
        return try result.content.decode(OfferView.self)
    }

    @Test func onlyBothParticipantsUnlockOneBuyerReview() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, "seller")
            let buyer = try await account(app, "buyer")
            let other = try await account(app, "other")
            let item = try await publish(app, seller)
            let publicItem = try await publish(app, seller)
            let otherItem = try await publish(app, other)
            let losing = try await bid(app, other, item)
            let winning = try await bid(app, buyer, item)
            let id = try #require(UUID(uuidString: winning.id))
            let path = "api/v1/conversations/\(winning.conversationId)/meetup"
            let publicPath = "api/v1/listings/\(publicItem)/seller-reviews"
            func summary() async throws -> SellerReviewSummary {
                try await app.testing().sendRequest(.GET, publicPath).content.decode(SellerReviewSummary.self)
            }
            func confirm(_ person: Participant, offer: UUID) async throws -> TestingHTTPResponse {
                try await app.testing().sendRequest(.POST, path + "/confirm", beforeRequest: { req in
                    req.headers.bearerAuthorization = .init(token: person.token)
                    try req.content.encode(MeetupConfirmation(offerId: offer))
                })
            }
            func review(_ person: Participant, _ rating: Int, _ comment: String? = nil) async throws -> TestingHTTPResponse {
                try await app.testing().sendRequest(.POST, path + "/review", beforeRequest: { req in
                    req.headers.bearerAuthorization = .init(token: person.token)
                    try req.content.encode(SellerReviewInput(offerId: id, rating: rating, comment: comment))
                })
            }

            #expect(try await confirm(buyer, offer: id).status == .notFound)
            let accepted = try await app.testing().sendRequest(.POST, "api/v1/offers/\(id)/accept",
                                                               headers: ["Authorization": "Bearer \(seller.token)"])
            try #require(accepted.status == .ok)
            #expect(try await app.testing().sendRequest(.GET, path).status == .unauthorized)
            #expect(try await confirm(other, offer: id).status == .notFound)
            #expect(try await confirm(buyer, offer: UUID()).status == .conflict)
            let declined = try await app.testing().sendRequest(.GET,
                "api/v1/conversations/\(losing.conversationId)/meetup", headers: ["Authorization": "Bearer \(other.token)"])
            // Repeat only the buyer request. Two deliveries of one request cannot stand in for both people.
            #expect(declined.status == .notFound)
            for _ in 0..<2 {
                let result = try await confirm(buyer, offer: id)
                let view = try result.content.decode(MeetupView.self)
                #expect(view.confirmedByMe && !view.confirmedByPeer && view.isBuyer)
            }
            #expect(try await review(buyer, 5).status == .conflict)
            let listing = try #require(try await ListingRecord.query(on: app.db).filter(\.$listingID == item).first())
            listing.status = "sold"
            try await listing.update(on: app.db)
            let before = try await summary()
            // A block interrupts pickup even for a previously accepted deal.
            #expect(before.confirmedMeetups == 0 && before.averageRating == nil && before.reviews.isEmpty)
            _ = try await setUserBlock(true, actor: seller.id, peer: buyer.id, on: app.db)
            #expect(try await confirm(seller, offer: id).status == .forbidden)
            _ = try await setUserBlock(false, actor: seller.id, peer: buyer.id, on: app.db)
            #expect(try await confirm(seller, offer: id).status == .ok)
            let met = try await summary()
            #expect(met.confirmedMeetups == 1 && met.reviewCount == 0)
            #expect(try await review(seller, 4).status == .forbidden)
            #expect(try await review(other, 4).status == .notFound)
            #expect(try await review(buyer, 0).status == .unprocessableEntity)
            #expect(try await review(buyer, 6).status == .unprocessableEntity)
            #expect(try await review(buyer, 4, String(repeating: "a", count: 301)).status == .unprocessableEntity)
            _ = try await setUserBlock(true, actor: buyer.id, peer: seller.id, on: app.db)
            #expect(try await review(buyer, 4).status == .forbidden)
            _ = try await setUserBlock(false, actor: buyer.id, peer: seller.id, on: app.db)
            for _ in 0..<2 {
                #expect(try await review(buyer, 4, " Helpful! ").status == .ok)
            }
            #expect(try await review(buyer, 5).status == .conflict)
            let reload = try await app.testing().sendRequest(.GET, path, headers: ["Authorization": "Bearer \(buyer.token)"])
            #expect(try reload.content.decode(MeetupView.self).rating == 4)
            let visible = try await app.testing().sendRequest(.GET, publicPath)
            let after = try visible.content.decode(SellerReviewSummary.self)
            #expect(after.confirmedMeetups == 1 && after.reviewCount == 1 && after.averageRating == 4)
            #expect(after.reviews.map(\.comment) == ["Helpful!"])
            let json = visible.body.string
            for secret in [buyer.id.uuidString, seller.id.uuidString, winning.id, winning.conversationId.uuidString,
                           "Private note", "@ku.edu", "buyer", "seller"] {
                #expect(!json.contains(secret))
            }
            let unrelated = try await app.testing().sendRequest(.GET, "api/v1/listings/\(otherItem)/seller-reviews")
            #expect(try unrelated.content.decode(SellerReviewSummary.self).confirmedMeetups == 0)
            let logout = try await app.testing().sendRequest(.POST, "api/v1/auth/logout",
                                                              headers: ["Authorization": "Bearer \(buyer.token)"])
            try #require(logout.status == .noContent)
            #expect(try await review(buyer, 4, "Helpful!").status == .unauthorized)
        }
    }

    @Test func manualReservationDoesNotReviveAnOldOffer() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, "seller")
            let buyer = try await account(app, "buyer")
            let item = try await publish(app, seller)
            let offer = try await bid(app, buyer, item)
            let accepted = try await app.testing().sendRequest(.POST, "api/v1/offers/\(offer.id)/accept",
                                                               headers: ["Authorization": "Bearer \(seller.token)"])
            try #require(accepted.status == .ok)
            let listing = try #require(try await ListingRecord.query(on: app.db).filter(\.$listingID == item).first())
            for status in ["active", "reserved", "sold", "deleted"] {
                listing.status = status
                try await listing.update(on: app.db)
                let response = try await app.testing().sendRequest(.GET,
                    "api/v1/conversations/\(offer.conversationId)/meetup", headers: ["Authorization": "Bearer \(buyer.token)"])
                #expect(response.status == .notFound)
            }
        }
    }
}
