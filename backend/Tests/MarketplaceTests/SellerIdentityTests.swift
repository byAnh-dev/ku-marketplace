/*
 * SellerIdentityTests.swift | KU Marketplace | EECS 581
 * Purpose: Verify public seller fields and private information boundaries.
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

@Suite struct SellerIdentityTests {
    private func account(_ app: Application) async throws -> LoginResponse {
        let account = Account(displayName: "Seller", email: "\(UUID())@ku.edu", passwordHash: "unused")
        account.verified = true
        try await account.create(on: app.db)
        return try await issueSession(for: account, on: app.db)
    }

    private func save(_ app: Application, token: String, fields: [String: String]) async throws -> TestingHTTPResponse {
        let boundary = UUID().uuidString
        var body = ByteBuffer()
        for (key, value) in fields.merging(["displayName": "Seller"], uniquingKeysWith: { _, new in new }) {
            body.writeString("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n")
        }
        body.writeString("--\(boundary)--\r\n")
        return try await app.testing().sendRequest(.POST, "api/v1/auth/profile", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            req.headers.contentType = HTTPMediaType(type: "multipart", subType: "form-data", parameters: ["boundary": boundary])
            req.body = body
        })
    }

    @Test func publicFieldsAreOptInClearableAndOnlyAvailableForActiveListings() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            try await AddSellerIdentity().prepare(on: app.db) // interrupted upgrade retry
            let owner = try await account(app)
            let other = try await account(app)
            let item = Catalog.samples[0].listing
            let catalog = Catalog(database: app.db)
            try await catalog.add(item, ownerID: owner.user.id.uuidString)
            let path = "api/v1/listings/\(item.id)/seller-identity"
            let denied = try await app.testing().sendRequest(.GET, "api/v1/me/seller-identity")
            #expect(denied.status == .unauthorized)
            let initial = try await app.testing().sendRequest(.GET, path).content.decode(SellerIdentity.self)
            #expect(initial.verifiedKUEmail && initial.joinedMonth != nil)
            #expect(initial.school == nil && initial.expectedGraduationYear == nil)
            #expect(initial.responseRate == nil && initial.averageResponseSeconds == nil)

            let details = ["school": " Engineering ", "expectedGraduationYear": "2099",
                           "major": "Private", "gender": "Private", "classYear": "Junior"]
            let saved = try await save(app, token: owner.token, fields: details)
            try #require(saved.status == .ok)
            #expect(try saved.content.decode(PublicUser.self).school == "Engineering")
            for invalid in [["school": "Line\nbreak"], ["school": String(repeating: "x", count: 101)],
                            ["expectedGraduationYear": "1998"], ["expectedGraduationYear": "20XX"],
                            ["verified": "true"], ["createdAt": "2000"]] {
                let rejected = try await save(app, token: owner.token, fields: invalid)
                #expect(rejected.status == .badRequest)
            }
            _ = try await save(app, token: other.token, fields: ["school": "Other"])
            _ = try await save(app, token: owner.token, fields: [:])
            // Inspect the wire keys because a typed decoder would silently ignore leaked private fields.
            let response = try await app.testing().sendRequest(.GET, path)
            let object = try #require(try JSONSerialization.jsonObject(with: Data(response.body.readableBytesView)) as? [String: Any])
            #expect(Set(object.keys) == Set(["school", "expectedGraduationYear", "verifiedKUEmail", "joinedMonth"]))
            #expect(object["school"] as? String == "Engineering")
            #expect(object["expectedGraduationYear"] as? String == "2099")
            _ = try await save(app, token: owner.token, fields: ["school": "", "expectedGraduationYear": " "])
            let cleared = try await app.testing().sendRequest(.GET, path).content.decode(SellerIdentity.self)
            #expect(cleared.school == nil && cleared.expectedGraduationYear == nil)
            let seller = try #require(try await Account.find(owner.user.id, on: app.db))
            seller.verified = false
            try await seller.update(on: app.db)
            let unverified = try await app.testing().sendRequest(.GET, path).content.decode(SellerIdentity.self)
            #expect(!unverified.verifiedKUEmail)
            _ = try await catalog.changeStatus(.sold, listingID: item.id, ownerID: owner.user.id.uuidString, revision: "initial")
            let inactive = try await app.testing().sendRequest(.GET, path)
            #expect(inactive.status == .notFound)
        }
    }

    @Test func firstRepliesIncludeOffersAndExcludeEmptyAndSellerInitiatedThreads() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let owner = try await account(app)
            let seller = owner.user.id
            let item = Catalog.samples[0].listing
            try await Catalog(database: app.db).add(item, ownerID: seller.uuidString)
            let start = Date(timeIntervalSince1970: 1_765_000_000)
            func thread() async throws -> ConversationRecord {
                let buyer = try await account(app)
                return try await offerThread(listing: item.id, buyer: buyer.user.id, seller: seller, on: app.db)
            }
            func send(_ thread: ConversationRecord, at offset: Double, reply: Bool = false) async throws {
                let message = MessageRecord(conversationID: try thread.requireID(), senderID: reply ? seller : thread.buyerID,
                    recipientID: reply ? thread.buyerID : seller, clientMessageID: UUID(), body: "enc:v1:invalid",
                    createdAt: start.addingTimeInterval(offset))
                try await message.create(on: app.db)
            }
            _ = try await thread()
            // Vary who starts the conversation and whether the seller answers to exercise both denominators.
            let outbound = try await thread()
            try await send(outbound, at: 0, reply: true)
            try await send(outbound, at: 5)
            try await send(outbound, at: 10, reply: true)
            let unanswered = try await thread()
            try await send(unanswered, at: 0)
            let path = "api/v1/listings/\(item.id)/seller-identity"
            let waiting = try await app.testing().sendRequest(.GET, path).content.decode(SellerIdentity.self)
            #expect(waiting.responseRate == 0 && waiting.averageResponseSeconds == nil)
            let answered = try await thread()
            try await send(answered, at: 0)
            try await send(answered, at: 20)
            try await send(answered, at: 60, reply: true)
            try await send(answered, at: 120, reply: true)
            let offer = try await thread()
            _ = try await postOffer(in: offer, from: offer.buyerID, amount: 800, note: nil, counter: false,
                                    on: app.db, created: start)
            try await send(offer, at: 180, reply: true)
            let own = try await app.testing().sendRequest(.GET, "api/v1/me/seller-identity",
                headers: ["Authorization": "Bearer \(owner.token)"])
            let listing = try await app.testing().sendRequest(.GET, path)
            for response in [own, listing] {
                let identity = try response.content.decode(SellerIdentity.self)
                #expect(identity.responseRate == 200.0 / 3.0)
                #expect(identity.averageResponseSeconds == 120)
            }
        }
    }
}
