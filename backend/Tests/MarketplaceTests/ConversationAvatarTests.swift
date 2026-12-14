/*
 * ConversationAvatarTests.swift | KU Marketplace | EECS 581
 * Purpose: Verify peer names, portraits and participant privacy.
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

@Suite struct ConversationAvatarTests {
    private struct Peer: Content, Equatable {
        let peerDisplayName: String
        let peerAvatarURL: String?
    }

    private func account(_ app: Application, _ name: String, photo: String?) async throws -> (id: UUID, token: String) {
        let user = Account(displayName: name, email: "\(UUID())@ku.edu", passwordHash: "private-hash")
        user.verified = true
        user.avatarURL = photo
        user.major = "private-major"
        try await user.create(on: app.db)
        let id = try user.requireID()
        let token = UUID().uuidString + UUID().uuidString
        try await AuthCredential(userID: id, tokenHash: sessionTokenDigest(token), kind: "session",
                                 expiresAt: Date().addingTimeInterval(3600)).create(on: app.db)
        return (id, token)
    }

    private func get(_ app: Application, _ path: String, _ token: String) async throws -> TestingHTTPResponse {
        let response = try await app.testing().sendRequest(.GET, "api/v1/conversations" + path, beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
        })
        for secret in ["@ku.edu", "private-hash", "private-major"] {
            #expect(!response.body.string.contains(secret))
        }
        return response
    }

    // Poll after the last known sequence to separate profile refresh from new-message delivery.
    @Test func inboxAndEmptyPollsExposeOnlyTheCurrentPeerProfileToParticipants() async throws {
        try await withApp(configure: { app in
            _ = try await configureApplication(app, seedListings: [])
        }) { app in
            let seller = try await account(app, "Kai Brown", photo: "/avatars/kai.jpg")
            let buyer = try await account(app, "Sam Lee", photo: nil)
            let stranger = try await account(app, "Other", photo: nil)
            let listing = Listing(id: "desk", title: "Desk", description: "Oak", priceCents: 1200,
                                  condition: "Good", category: "Home", sellerDisplayName: "Old name",
                                  pickupArea: "Campus", photoURLs: [])
            try await Catalog(database: app.db).add(listing, ownerID: seller.id.uuidString)
            let thread = ConversationRecord(listingID: listing.id, buyerID: buyer.id, sellerID: seller.id)
            try await thread.create(on: app.db)
            let path = "/\(try thread.requireID())/messages?after=0"
            let buyerPeer = Peer(peerDisplayName: "Kai Brown", peerAvatarURL: "/avatars/kai.jpg")
            let sellerPeer = Peer(peerDisplayName: "Sam Lee", peerAvatarURL: nil)
            for (token, expected) in [(buyer.token, buyerPeer), (seller.token, sellerPeer)] {
                let inbox = try await get(app, "", token)
                let history = try await get(app, path, token)
                #expect(try inbox.content.decode([Peer].self) == [expected])
                #expect(try history.content.decode(Peer.self) == expected)
            }
            let user = try #require(try await Account.find(seller.id, on: app.db))
            user.displayName = "Kai Smith"
            user.avatarURL = nil
            try await user.update(on: app.db)
            let updated = Peer(peerDisplayName: "Kai Smith", peerAvatarURL: nil)
            let inbox = try await get(app, "", buyer.token)
            let poll = try await get(app, path, buyer.token)
            #expect(try inbox.content.decode([Peer].self) == [updated])
            #expect(try poll.content.decode(Peer.self) == updated)
            let hidden = try await get(app, "", stranger.token)
            #expect(try hidden.content.decode([Peer].self).isEmpty)
            #expect(try await get(app, path, stranger.token).status == .notFound)
        }
    }
}
