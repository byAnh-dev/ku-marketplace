@testable import Marketplace
import Fluent
import FluentSQL
import Foundation
import Testing
import VaporTesting

@Suite struct ProfileTests {
    private let password = "Profile-test-password-2026"
    private let email = "profile@ku.edu"
    // Same 2x1 PNG fixture as PhotoTests. The server must decode the bytes.
    private static let png = Array(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAOSURBVBhXY/jPwPAfhAER9wP9lTZx2QAAAABJRU5ErkJggg==")!)

    private actor Mailbox {
        private(set) var token: String?
        func receive(_ token: String) { self.token = token }
    }

    private func login(_ app: Application) async throws -> LoginResponse {
        let response = try await app.testing().sendRequest(.POST, "api/v1/auth/login", beforeRequest: { req in
            try req.content.encode(LoginBody(email: email, password: password))
        })
        try #require(response.status == .ok)
        return try response.content.decode(LoginResponse.self)
    }

    private func me(_ app: Application, token: String) async throws -> PublicUser {
        let response = try await app.testing().sendRequest(.GET, "api/v1/auth/me", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
        })
        try #require(response.status == .ok)
        return try response.content.decode(PublicUser.self)
    }

    private func save(_ app: Application, token: String?, name: String,
                      avatars: [[UInt8]] = [], remove: Bool = false,
                      details: [String: String] = [:]) async throws -> TestingHTTPResponse {
        let boundary = "profile-\(UUID().uuidString)"
        var body = ByteBuffer()
        body.writeString("--\(boundary)\r\nContent-Disposition: form-data; name=\"displayName\"\r\n\r\n\(name)\r\n")
        for (key, value) in details {
            body.writeString("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n")
        }
        if remove {
            body.writeString("--\(boundary)\r\nContent-Disposition: form-data; name=\"removeAvatar\"\r\n\r\ntrue\r\n")
        }
        for bytes in avatars {
            body.writeString("--\(boundary)\r\nContent-Disposition: form-data; name=\"avatar\"; filename=\"profile.png\"\r\nContent-Type: image/png\r\n\r\n")
            body.writeBytes(bytes)
            body.writeString("\r\n")
        }
        body.writeString("--\(boundary)--\r\n")
        return try await app.testing().sendRequest(.POST, "api/v1/auth/profile", beforeRequest: { req in
            req.headers.contentType = HTTPMediaType(type: "multipart", subType: "form-data", parameters: ["boundary": boundary])
            if let token { req.headers.bearerAuthorization = .init(token: token) }
            req.body = body
        })
    }

    @Test func studentDetailsPersistPrivatelyAndCanBeCleared() async throws {
        try await withApp(configure: { app in
            _ = try await configureApplication(app, seedListings: [])
        }) { app in
            let user = Account(displayName: "Student", email: email, passwordHash: try await app.password.async.hash(password))
            user.verified = true
            try await user.create(on: app.db)
            let token = try await login(app).token
            let details = ["major": "  Computer Science  ", "classYear": "Junior", "gender": "Nonbinary"]
            let response = try await save(app, token: token, name: "Student", details: details)
            try #require(response.status == .ok)
            let legacy = try await save(app, token: token, name: "Taylor")
            try #require(legacy.status == .ok)
            let restored = try await login(app).user
            #expect(restored.major == "Computer Science")
            #expect(restored.classYear == "Junior")
            #expect(restored.gender == "Nonbinary")
            for bad in [["classYear": "Unknown"], ["gender": String(repeating: "x", count: 65)],
                        ["major": String(repeating: "x", count: 101)], ["major": "Line\nbreak"]] {
                let rejected = try await save(app, token: token, name: "Changed", details: bad)
                #expect(rejected.status == .badRequest)
            }
            let unchanged = try await me(app, token: token)
            #expect(unchanged.displayName == "Taylor")
            #expect(unchanged.major == "Computer Science")
            let cleared = try await save(app, token: token, name: "Taylor", details: ["gender": "", "classYear": "", "major": " "])
            try #require(cleared.status == .ok)
            let current = try await me(app, token: token)
            #expect(current.gender == nil && current.classYear == nil && current.major == nil)
        }
    }

    @Test func emailRegistrationNeedsSetupUntilFirstSuccessfulSave() async throws {
        let mailbox = Mailbox()
        try await withApp(configure: { app in
            app.verificationEmailSender = VerificationEmailSender { _, _, token in await mailbox.receive(token) }
            _ = try await configureApplication(app, seedListings: [])
        }) { app in
            let registration = try await app.testing().sendRequest(.POST, "api/v1/auth/register", beforeRequest: { req in
                try req.content.encode(RegisterBody(displayName: "Student", email: email,
                                                    password: password, passwordConfirmation: password))
            })
            try #require(registration.status == .ok)
            let verification = try #require(await mailbox.token)
            let verified = try await app.testing().sendRequest(.GET, "api/v1/auth/verify?token=\(verification)")
            try #require(verified.status == .ok)
            let session = try await login(app)
            #expect(session.user.needsProfileSetup)
            #expect(session.user.avatarURL == nil)
            let denied = try await save(app, token: nil, name: "Changed")
            #expect(denied.status == .unauthorized)
            for name in [" a ", String(repeating: "a", count: 81)] {
                let invalid = try await save(app, token: session.token, name: name)
                #expect(invalid.status == .badRequest || invalid.status == .unprocessableEntity)
            }
            let pending = try await me(app, token: session.token)
            #expect(pending.needsProfileSetup)
            #expect(pending.displayName == "Student")

            // Skip for now saves the existing name without an avatar.
            let skipped = try await save(app, token: session.token, name: pending.displayName)
            try #require(skipped.status == .ok)
            let saved = try skipped.content.decode(PublicUser.self)
            #expect(!saved.needsProfileSetup)
            #expect(saved.avatarURL == nil)
            let next = try await login(app)
            #expect(!next.user.needsProfileSetup)
            #expect(next.user.id == pending.id)
            let expired = try #require(try await AuthCredential.query(on: app.db)
                .filter(\.$tokenHash == sessionTokenDigest(session.token)).first())
            expired.expiresAt = Date().addingTimeInterval(-1)
            try await expired.save(on: app.db)
            let rejected = try await save(app, token: session.token, name: "Expired")
            #expect(rejected.status == .unauthorized)
            #expect(try await me(app, token: next.token).displayName == "Student")
        }
    }

    @Test func failedAccountSaveRollsBackListingsAndDiscardsUploadedPhoto() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("profile-\(UUID().uuidString)").path + "/"
        defer { try? FileManager.default.removeItem(atPath: directory) }
        try await withApp(configure: { app in
            app.directory = DirectoryConfiguration(workingDirectory: directory)
            _ = try await configureApplication(app, seedListings: [])
        }) { app in
            let user = Account(displayName: "Student", email: email, passwordHash: try await app.password.async.hash(password))
            user.verified = true
            user.needsProfileSetup = true
            try await user.create(on: app.db)
            let session = try await login(app)
            let listing = Listing(id: "mine", title: "Desk", description: "A desk", priceCents: 1200, condition: "Good",
                                  category: "Furniture", sellerDisplayName: "Student", pickupArea: "Campus", photoURLs: [])
            let row = Catalog.Row(ownerID: session.user.id.uuidString, status: .active, listing: listing)
            try await ListingRecord(row: row).create(on: app.db)
            let sql = try #require(app.db as? any SQLDatabase)
            try await sql.raw("""
                CREATE TRIGGER reject_profile_update BEFORE UPDATE OF display_name ON marketplace_users
                BEGIN SELECT RAISE(ABORT, 'forced profile update failure'); END
                """).run()
            let failed = try await save(app, token: session.token, name: "Changed", avatars: [Self.png])
            #expect(failed.status == .internalServerError)
            let unchanged = try await me(app, token: session.token)
            #expect(unchanged.displayName == "Student")
            #expect(unchanged.needsProfileSetup)
            #expect(unchanged.avatarURL == nil)
            #expect(try await ListingRecord.query(on: app.db).first()?.sellerDisplayName == "Student")
            let root = app.directory.publicDirectory
            let paths = try FileManager.default.subpathsOfDirectory(atPath: root)
            let files = try paths.filter { path in
                let attributes = try FileManager.default.attributesOfItem(atPath: (root as NSString).appendingPathComponent(path))
                return attributes[.type] as? FileAttributeType == .typeRegular
            }
            #expect(files.isEmpty)
        }
    }

    @Test func existingAccountCanChangeOnlyItsOwnNameAndAvatar() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("profile-\(UUID().uuidString)").path + "/"
        defer { try? FileManager.default.removeItem(atPath: directory) }
        let owner = UUID()
        let other = UUID()
        func row(_ id: String, _ user: UUID, _ status: Catalog.Status) -> Catalog.Row {
            let listing = Listing(id: id, title: "Desk", description: "A desk", priceCents: 1200, condition: "Good",
                                  category: "Furniture", sellerDisplayName: "Student", pickupArea: "Campus", photoURLs: [])
            return .init(ownerID: user.uuidString, status: status, listing: listing)
        }
        let rows = [row("mine", owner, .active), row("sold", owner, .sold), row("other", other, .active)]
        try await withApp(configure: { app in
            app.directory = DirectoryConfiguration(workingDirectory: directory)
            _ = try await configureApplication(app, seedListings: rows)
        }) { app in
            let user = Account(displayName: "Student", email: email, passwordHash: try await app.password.async.hash(password))
            user.id = owner
            user.verified = true
            try await user.create(on: app.db)
            let session = try await login(app)
            #expect(!session.user.needsProfileSetup)
            let token = session.token
            let first = try await save(app, token: token, name: "  New Name  ", avatars: [Self.png])
            try #require(first.status == .ok)
            let saved = try first.content.decode(PublicUser.self)
            #expect(saved.id == owner)
            #expect(saved.displayName == "New Name")
            #expect(saved.verified)
            #expect(saved.email == email)
            let url = try #require(saved.avatarURL)
            try #require(url.hasPrefix("/"))
            #expect(!url.lowercased().contains(owner.uuidString.lowercased()))
            let image = try await app.testing().sendRequest(.GET, String(url.dropFirst()))
            #expect(image.status == .ok)
            #expect(image.body.readableBytes > 0)
            let records = try await ListingRecord.query(on: app.db).all()
            #expect(records.count == 3)
            for record in records {
                let expected = record.ownerID == owner.uuidString ? "New Name" : "Student"
                #expect(record.sellerDisplayName == expected)
            }

            let invalid: [([[UInt8]], Bool)] = [([[1, 2, 3]], false), ([Self.png], true), ([Self.png, Self.png], false)]
            for (files, remove) in invalid {
                let rejected = try await save(app, token: token, name: "Rejected", avatars: files, remove: remove)
                #expect(rejected.status == .badRequest || rejected.status == .unprocessableEntity)
            }
            let unchanged = try await me(app, token: token)
            #expect(unchanged.displayName == "New Name")
            #expect(unchanged.avatarURL == url)
            let renamed = try await save(app, token: token, name: "Another Name")
            try #require(renamed.status == .ok)
            #expect(try renamed.content.decode(PublicUser.self).avatarURL == url)
            #expect(try await login(app).user.avatarURL == url)
            let replaced = try await save(app, token: token, name: "Another Name", avatars: [Self.png])
            try #require(replaced.status == .ok)
            let replacement = try #require(replaced.content.decode(PublicUser.self).avatarURL)
            #expect(replacement != url)
            #expect(try await app.testing().sendRequest(.GET, String(url.dropFirst())).status == .notFound)
            #expect(try await app.testing().sendRequest(.GET, String(replacement.dropFirst())).status == .ok)
            let removed = try await save(app, token: token, name: "Another Name", remove: true)
            try #require(removed.status == .ok)
            #expect(try removed.content.decode(PublicUser.self).avatarURL == nil)
            #expect(try await me(app, token: token).avatarURL == nil)
            #expect(try await app.testing().sendRequest(.GET, String(replacement.dropFirst())).status == .notFound)
        }
    }
}
