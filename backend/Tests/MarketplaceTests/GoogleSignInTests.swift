@testable import Marketplace
import Fluent
import Foundation
import Testing
import VaporTesting

@Suite struct GoogleSignInTests {
    // Only Google's remote code exchange is substituted. Each route still
    // performs the account checks, SQLite writes and session authentication.
    private func configure(_ app: Application) async throws {
        try await configureApplication(app)
        app.googleCodeExchange = GoogleCodeExchange { _, code in
            guard ["managed", "personal", "unmanaged", "unverified", "renamed"].contains(code) else {
                throw Abort(.unauthorized)
            }
            return GoogleClaims(iss: "https://accounts.google.com", aud: "test", exp: 4_000_000_000,
                sub: code == "renamed" ? "managed" : code,
                email: code == "personal" ? "person@gmail.com" : code == "renamed" ? "renamed@ku.edu" : "student@ku.edu",
                email_verified: code != "unverified", hd: ["managed", "renamed"].contains(code) ? "ku.edu" : nil,
                name: "KU Student")
        }
    }

    private func post(_ app: Application, _ code: String, link: Bool = false, token: String? = nil) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.POST, link ? "api/v1/auth/google/link" : "api/v1/auth/google", beforeRequest: { req in
            if let token { req.headers.bearerAuthorization = .init(token: token) }
            try req.content.encode(["code": code])
        })
    }

    @Test func googleRegistrationUsesHostedDomainAndStableSubject() async throws {
        try await withApp(configure: configure) { app in
            for code in ["personal", "unmanaged", "unverified"] {
                #expect(try await post(app, code).status == .forbidden)
            }
            #expect(try await post(app, "expired").status == .unauthorized)
            #expect(try await Account.query(on: app.db).count() == 0)
            let response = try await post(app, "managed")
            try #require(response.status == .ok)
            let login = try response.content.decode(LoginResponse.self)
            #expect(login.user.verified && login.user.googleLinked)
            let again = try await post(app, "renamed")
            #expect(try again.content.decode(LoginResponse.self).user.id == login.user.id)
            #expect(try await Account.query(on: app.db).count() == 1)
            let passwordLogin = try await app.testing().sendRequest(.POST, "api/v1/auth/login", beforeRequest: {
                try $0.content.encode(LoginBody(email: login.user.email, password: ""))
            })
            #expect(passwordLogin.status == .unauthorized)
            let profile = try await app.testing().sendRequest(.GET, "api/v1/auth/me", beforeRequest: {
                $0.headers.bearerAuthorization = .init(token: login.token)
            })
            #expect(try profile.content.decode(PublicUser.self).id == login.user.id)
        }
    }

    @Test func linkingRequiresVerifiedSessionAndKeepsIdentityUnique() async throws {
        try await withApp(configure: configure) { app in
            let user = Account(displayName: "Student", email: "student@ku.edu", passwordHash: "fixture")
            try await user.create(on: app.db)
            #expect(try await post(app, "managed").status == .conflict)
            #expect(try await Account.find(user.id, on: app.db)?.verified == false)
            #expect(try await post(app, "personal", link: true).status == .unauthorized)
            user.verified = true
            try await user.update(on: app.db)
            let token = try await issueSession(for: user, on: app.db).token
            #expect(try await post(app, "managed").status == .conflict)
            #expect(try await post(app, "personal", link: true, token: token).status == .ok)
            #expect(try await post(app, "personal", link: true, token: token).status == .ok)
            #expect(try await post(app, "managed", link: true, token: token).status == .conflict)
            let login = try await post(app, "personal")
            #expect(try login.content.decode(LoginResponse.self).user.id == user.id)
            let other = Account(displayName: "Another student", email: "other@ku.edu", passwordHash: "fixture")
            other.verified = true
            try await other.create(on: app.db)
            let otherToken = try await issueSession(for: other, on: app.db).token
            #expect(try await post(app, "personal", link: true, token: otherToken).status == .conflict)
        }
    }

    @Test func checksClaimsFromGoogleTokenEndpoint() throws {
        func token(issuer: String = "accounts.google.com", audience: String = "marketplace", expiry: Int = 4_000_000_000) throws -> String {
            let data = try JSONSerialization.data(withJSONObject: ["iss": issuer, "aud": audience, "exp": expiry,
                "sub": "example", "email": "student@ku.edu", "email_verified": true])
            let payload = data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
            return "header.\(payload).signature"
        }
        #expect(try GoogleCodeExchange.claimsFromTokenEndpoint(token(), clientID: "marketplace").sub == "example")
        for invalid in try [token(issuer: "invalid"), token(audience: "other"), token(expiry: 0), "invalid"] {
            #expect(throws: Abort.self) { try GoogleCodeExchange.claimsFromTokenEndpoint(invalid, clientID: "marketplace") }
        }
    }
}
