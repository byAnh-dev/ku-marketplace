/*
 * FavoriteTests.swift | KU Marketplace | EECS 581
 * Purpose: Verify account isolation and persistence of saved listings.
 * Inputs: Two test accounts and a listing that changes status.
 * Outputs: HTTP and saved-list assertions across sessions.
 * First tracked: 2026-12-04 by Kodai Nakae. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Swift Testing and VaporTesting.
 */

@testable import Marketplace
import Fluent
import Foundation
import Testing
import VaporTesting

@Suite struct FavoriteTests {
    struct Summary: Decodable {
        struct Item: Decodable { let id, status: String }
        let items: [Item]
    }

    @Test func favoritesFollowTheBuyerAcrossSessionsAndListingChanges() async throws {
        try await withApp(configure: { app in
            _ = try await configureApplication(app)
        }) { app in
            let password = "test-buyer-password"
            func account(_ email: String) async throws -> Account {
                let hash = try await app.password.async.hash(password)
                let user = Account(displayName: "Student", email: email, passwordHash: hash)
                user.verified = true
                try await user.create(on: app.db)
                return user
            }
            func login(_ email: String) async throws -> String {
                let response = try await app.testing().sendRequest(.POST, "api/v1/auth/login", beforeRequest: { req in
                    try req.content.encode(["email": email, "password": password])
                })
                return try response.content.decode(LoginResponse.self).token
            }
            func favorites(_ method: HTTPMethod, _ token: String?, _ suffix: String = "") async throws -> TestingHTTPResponse {
                try await app.testing().sendRequest(method, "api/v1/me/favorites" + suffix, beforeRequest: { req in
                    if let token { req.headers.bearerAuthorization = .init(token: token) }
                })
            }
            let buyer = try await account("buyer@ku.edu"), other = try await account("other@ku.edu")
            let token = try await login(buyer.email), otherToken = try await login(other.email)
            let item = try #require(try await ListingRecord.query(on: app.db).filter(\.$listingID == "desk-lamp").first())
            item.ownerID = try other.requireID().uuidString
            try await item.update(on: app.db)
            let path = "/" + item.listingID
            // Exercise each route without a session before testing ownership with valid credentials.
            for method in [HTTPMethod.GET, .PUT, .DELETE] {
                #expect(try await favorites(method, nil, method == .GET ? "" : path).status == .unauthorized)
            }
            #expect(try await favorites(.PUT, otherToken, path).status == .conflict)
            for _ in 0..<2 {
                let saved = try await favorites(.PUT, token, path)
                #expect(try saved.content.decode(Summary.self).items.map(\.id) == [item.listingID])
            }
            #expect(try await favorites(.DELETE, otherToken, path).content.decode(Summary.self).items.isEmpty)
            let logout = try await app.testing().sendRequest(.POST, "api/v1/auth/logout", beforeRequest: { req in
                req.headers.bearerAuthorization = .init(token: token)
            })
            #expect(logout.status == .noContent)
            #expect(try await favorites(.GET, token).status == .unauthorized)
            // A fresh session must recover the saved row and reflect every later status transition.
            let fresh = try await login(buyer.email)
            for status in ["active", "sold", "reserved", "deleted"] {
                item.status = status
                try await item.update(on: app.db)
                let saved = try await favorites(.GET, fresh)
                #expect(try saved.content.decode(Summary.self).items.map(\.status) == [status])
            }
            for _ in 0..<2 {
                #expect(try await favorites(.DELETE, fresh, path).content.decode(Summary.self).items.isEmpty)
            }
            #expect(try await favorites(.PUT, fresh, path).status == .notFound)
        }
    }
}
