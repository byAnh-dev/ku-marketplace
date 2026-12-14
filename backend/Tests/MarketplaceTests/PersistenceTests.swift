/*
 * PersistenceTests.swift | KU Marketplace | EECS 581
 * Purpose: Verify database upgrades and retained listing state.
 * Inputs: Isolated test accounts and database fixtures.
 * Outputs: Pass or failure details for each test case.
 * First tracked: 2026-11-08 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Swift Testing and VaporTesting.
 */

@testable import Marketplace
import Fluent
import FluentSQLiteDriver
import SQLKit
import Foundation
import Testing
import VaporTesting

// Expectations come from the existing HTTP contract and the restart requirement.
// Each withApp closes its database before the next application opens the same file.
@Suite struct PersistenceTests {
    private let password = "Persistence-test-password-2026"
    private static let png = Array(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAOSURBVBhXY/jPwPAfhAER9wP9lTZx2QAAAABJRU5ErkJggg==")!)
    private static let jpeg = Array(Data(base64Encoded: "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAACAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDu6KKK/h8/ziP/2Q==")!)

    private func directory() throws -> String {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("persistence-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory.path + "/"
    }

    private func login(_ app: Application, email: String) async throws -> LoginResponse {
        let response = try await app.testing().sendRequest(.POST, "api/v1/auth/login", beforeRequest: { req in
            try req.content.encode(LoginBody(email: email, password: password))
        })
        try #require(response.status == .ok)
        return try response.content.decode(LoginResponse.self)
    }

    private func createAccount(_ app: Application, email: String) async throws -> Account {
        let account = Account(displayName: "Persistent seller", email: email,
                              passwordHash: try await app.password.async.hash(password))
        account.verified = true
        try await account.create(on: app.db)
        return account
    }

    private func account(_ app: Application, email: String) async throws -> LoginResponse {
        _ = try await createAccount(app, email: email)
        return try await login(app, email: email)
    }

    // Reproduce a session written by the pre-Google app using only its schema.
    private func legacyAccount(_ app: Application, email: String) async throws -> LoginResponse {
        // Seed exactly the original columns. The current Fluent model adds timestamps on create.
        let account = Account(displayName: "Persistent seller", email: email,
                              passwordHash: try await app.password.async.hash(password))
        account.verified = true
        let sql = try #require(app.db as? any SQLDatabase)
        let id = try account.requireID()
        try await sql.raw("""
            INSERT INTO marketplace_users (id, display_name, email, password_hash, verified)
            VALUES (\(bind: id), \(bind: account.displayName), \(bind: email), \(bind: account.passwordHash), 1)
            """).run()
        let token = UUID().uuidString + UUID().uuidString
        try await AuthCredential(userID: account.requireID(), tokenHash: sessionTokenDigest(token),
                                 kind: "session", expiresAt: Date().addingTimeInterval(3600)).create(on: app.db)
        return try LoginResponse(token: token, user: PublicUser(account, googleLinked: false))
    }

    private func get(_ app: Application, _ path: String, token: String? = nil) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.GET, path, beforeRequest: { req in
            if let token { req.headers.bearerAuthorization = .init(token: token) }
        })
    }

    private func publish(_ app: Application, title: String, description: String, token: String) async throws -> Listing {
        let response = try await app.testing().sendRequest(.POST, "api/v1/listings", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            try req.content.encode(CreateListingBody(title: title, description: description, priceCents: 2750,
                                                    category: "Furniture", condition: "Like new", pickupArea: "Watson Library"))
        })
        try #require(response.status == .created)
        let listing = try response.content.decode(Listing.self)
        #expect(response.headers.first(name: .location) == "/api/v1/listings/\(listing.id)")
        return listing
    }

    private func upload(_ app: Application, id: String, files: [[UInt8]], token: String) async throws -> TestingHTTPResponse {
        let boundary = "persistence-test-\(UUID().uuidString)"
        var body = ByteBuffer()
        for (index, bytes) in files.enumerated() {
            body.writeString("--\(boundary)\r\nContent-Disposition: form-data; name=\"photos[]\"; filename=\"image-\(index).jpg\"\r\nContent-Type: image/jpeg\r\n\r\n")
            body.writeBytes(bytes)
            body.writeString("\r\n")
        }
        body.writeString("--\(boundary)--\r\n")
        return try await app.testing().sendRequest(.POST, "api/v1/listings/\(id)/photos", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            req.headers.contentType = HTTPMediaType(type: "multipart", subType: "form-data", parameters: ["boundary": boundary])
            req.body = body
        })
    }

    private func images(_ app: Application, _ urls: [String]) async throws -> [[UInt8]] {
        var bytes: [[UInt8]] = []
        for url in urls {
            let response = try await get(app, String(url.dropFirst()))
            try #require(response.status == .ok)
            bytes.append(Array(response.body.readableBytesView))
        }
        return bytes
    }

    private func expectSameListing(_ actual: Listing, _ expected: Listing) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        #expect(try encoder.encode(actual) == encoder.encode(expected))
    }

    @Test func listingsOwnershipAndOrderedPhotosSurviveRepeatedRestarts() async throws {
        let directory = try directory()
        defer { try? FileManager.default.removeItem(atPath: directory) }
        let database = directory + "marketplace.sqlite"
        var owner: LoginResponse?
        var stranger: LoginResponse?
        var older: Listing?
        var newer: Listing?
        var originalBytes: [[UInt8]] = []
        try await withApp(configure: { app in
            app.directory = DirectoryConfiguration(workingDirectory: directory)
            try await configureApplication(app, databasePath: database, seedListings: [])
        }) { app in
            let seller = try await account(app, email: "persistent-owner@ku.edu")
            owner = seller
            stranger = try await account(app, email: "persistent-other@ku.edu")
            let first = try await publish(app, title: "Persistent desk", description: "Desk for a DORM room", token: seller.token)
            newer = try await publish(app, title: "Persistent chair", description: "Chair for studying", token: seller.token)
            let uploaded = try await upload(app, id: first.id, files: [Self.png, Self.jpeg], token: seller.token)
            try #require(uploaded.status == .ok)
            let listing = try uploaded.content.decode(Listing.self)
            older = listing
            try #require(listing.photoURLs.count == 2)
            originalBytes = try await images(app, listing.photoURLs)
            #expect(originalBytes[0].starts(with: [0x89, 0x50, 0x4e, 0x47]))
            #expect(originalBytes[1].starts(with: [0xff, 0xd8, 0xff]))
        }

        let seller = try #require(owner)
        let other = try #require(stranger)
        let first = try #require(older)
        let second = try #require(newer)
        var replaced: Listing?
        var replacementBytes: [[UInt8]] = []
        // Default samples must not appear in a database already migrated with an empty seed.
        try await withApp(configure: { app in
            app.directory = DirectoryConfiguration(workingDirectory: directory)
            try await configureApplication(app, databasePath: database)
        }) { app in
            let feed = try await get(app, "api/v1/listings")
            let listings = try feed.content.decode([Listing].self)
            try #require(listings.count == 2)
            try expectSameListing(listings[0], second)
            try expectSameListing(listings[1], first)
            let searched = try await get(app, "api/v1/listings?q=%20dOrM%20")
            #expect(try searched.content.decode([Listing].self).map(\.id) == [first.id])
            let profile = try await get(app, "api/v1/auth/me", token: seller.token)
            #expect(profile.status == .ok)
            #expect(try profile.content.decode(PublicUser.self).id == seller.user.id)
            let mine = try await get(app, "api/v1/me/listings", token: seller.token)
            let owned = try mine.content.decode([OwnedListing].self)
            #expect(owned.map { $0.listing.id } == [second.id, first.id])
            #expect(owned.map(\.status) == [.active, .active])
            let ownedDetail = try await get(app, "api/v1/me/listings/\(first.id)", token: seller.token)
            try expectSameListing(try ownedDetail.content.decode(OwnedListing.self).listing, first)
            let others = try await get(app, "api/v1/me/listings", token: other.token)
            #expect(try others.content.decode([OwnedListing].self).isEmpty)
            #expect(try await get(app, "api/v1/me/listings/\(first.id)", token: other.token).status == .notFound)
            #expect(try await upload(app, id: first.id, files: [Self.jpeg], token: other.token).status == .notFound)
            #expect(try await images(app, first.photoURLs) == originalBytes)
            let uploaded = try await upload(app, id: first.id, files: [Self.jpeg], token: seller.token)
            try #require(uploaded.status == .ok)
            let updated = try uploaded.content.decode(Listing.self)
            replaced = updated
            #expect(updated.photoURLs.count == 1)
            #expect(updated.photoURLs != first.photoURLs)
            replacementBytes = try await images(app, updated.photoURLs)
        }

        let replacement = try #require(replaced)
        try await withApp(configure: { app in
            app.directory = DirectoryConfiguration(workingDirectory: directory)
            try await configureApplication(app, databasePath: database)
        }) { app in
            let detail = try await get(app, "api/v1/listings/\(first.id)")
            try expectSameListing(try detail.content.decode(Listing.self), replacement)
            let feed = try await get(app, "api/v1/listings")
            #expect(try feed.content.decode([Listing].self).map(\.id) == [second.id, first.id])
            #expect(try await images(app, replacement.photoURLs) == replacementBytes)
            for old in first.photoURLs {
                #expect(try await get(app, String(old.dropFirst())).status == .notFound)
            }
        }
    }

    @Test func accountOnlyDatabaseUpgradesWithoutResettingUsersSessionsOrSeedData() async throws {
        let directory = try directory()
        defer { try? FileManager.default.removeItem(atPath: directory) }
        let database = directory + "marketplace.sqlite"
        var original: LoginResponse?
        // Construct the pre-change schema using its unchanged account migration.
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.file(database)), as: .sqlite)
            app.migrations.add(CreateMarketplaceUsers())
            app.migrations.add(AddAccountModeration())
            try await app.autoMigrate()
        }) { app in
            original = try await legacyAccount(app, email: "upgrade@ku.edu")
        }
        let account = try #require(original)
        var created: Listing?
        try await withApp(configure: { app in
            try await configureApplication(app, databasePath: database)
        }) { app in
            let profile = try await get(app, "api/v1/auth/me", token: account.token)
            #expect(profile.status == .ok)
            let upgraded = try profile.content.decode(PublicUser.self)
            #expect(upgraded.id == account.user.id)
            #expect(upgraded.displayName == account.user.displayName)
            #expect(upgraded.avatarURL == nil)
            #expect(upgraded.gender == nil && upgraded.classYear == nil && upgraded.major == nil)
            #expect(upgraded.school == nil && upgraded.expectedGraduationYear == nil)
            let legacy = try #require(try await Account.find(account.user.id, on: app.db))
            #expect(legacy.createdAt == nil)
            #expect(!upgraded.needsProfileSetup)
            #expect(try await login(app, email: account.user.email).user.id == account.user.id)
            #expect(try await Account.query(on: app.db).count() == 1)
            let feed = try await get(app, "api/v1/listings")
            #expect(try feed.content.decode([Listing].self).map(\.id) == ["desk-lamp", "calculus"])
            #expect(try await get(app, "api/v1/listings/bike").status == .notFound)
            created = try await publish(app, title: "After upgrade", description: "Must survive another migration check", token: account.token)
        }
        let listing = try #require(created)
        try await withApp(configure: { app in
            try await configureApplication(app, databasePath: database)
        }) { app in
            let feed = try await get(app, "api/v1/listings")
            #expect(try feed.content.decode([Listing].self).map(\.id) == [listing.id, "desk-lamp", "calculus"])
            let mine = try await get(app, "api/v1/me/listings", token: account.token)
            let entries = try mine.content.decode([OwnedListing].self)
            try #require(entries.count == 1)
            try expectSameListing(entries[0].listing, listing)
            #expect(try await Account.query(on: app.db).count() == 1)
        }
    }

    @Test func startupRecoversWhenListingMigrationFinishedBeforeItsHistoryWasRecorded() async throws {
        let directory = try directory()
        defer { try? FileManager.default.removeItem(atPath: directory) }
        let database = directory + "marketplace.sqlite"
        var owner: LoginResponse?
        var created: Listing?
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.file(database)), as: .sqlite)
            app.migrations.add(CreateMarketplaceUsers())
            app.migrations.add(AddAccountModeration())
            app.migrations.add(AddAccountProfile())
            app.migrations.add(AddStudentDetails())
            app.migrations.add(AddDefaultPickup())
            app.migrations.add(AddSellerIdentity())
            try await app.autoMigrate()
            // Simulate a stop after prepare commits but before Fluent records completion.
            // Deliberately do not register this migration with the migrator.
            try await CreateListings(seedRows: Catalog.samples).prepare(on: app.db)
            configureRoutes(app, catalog: Catalog(database: app.db))
        }) { app in
            let account = try await legacyAccount(app, email: "migration-recovery@ku.edu")
            owner = account
            created = try await publish(app, title: "Keep this listing", description: "Already stored before migration recovery", token: account.token)
        }
        let account = try #require(owner)
        let listing = try #require(created)
        try await withApp(configure: { app in
            try await configureApplication(app, databasePath: database)
        }) { app in
            let feed = try await get(app, "api/v1/listings")
            #expect(try feed.content.decode([Listing].self).map(\.id) == [listing.id, "desk-lamp", "calculus"])
            let detail = try await get(app, "api/v1/listings/\(listing.id)")
            try expectSameListing(try detail.content.decode(Listing.self), listing)
            let mine = try await get(app, "api/v1/me/listings", token: account.token)
            #expect(try mine.content.decode([OwnedListing].self).map { $0.listing.id } == [listing.id])
        }
    }

    @Test func editsSurviveRestartAndUpgradeExistingListingsWithoutChangingDates() async throws {
        let directory = try directory()
        defer { try? FileManager.default.removeItem(atPath: directory) }
        let database = directory + "marketplace.sqlite"
        var owner: LoginResponse?
        var listingID = ""
        var postedAt: Date?
        var savedRevision = ""
        // Build the Sprint 1 shape, with real accounts and listings but no revision column.
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.file(database)), as: .sqlite)
            app.migrations.add(CreateMarketplaceUsers())
            app.migrations.add(AddAccountModeration())
            app.migrations.add(AddAccountProfile())
            app.migrations.add(AddStudentDetails())
            app.migrations.add(AddDefaultPickup())
            app.migrations.add(AddSellerIdentity())
            app.migrations.add(CreateListings(seedRows: []))
            try await app.autoMigrate()
            configureRoutes(app, catalog: Catalog(database: app.db))
        }) { app in
            let seller = try await legacyAccount(app, email: "edit-upgrade@ku.edu")
            owner = seller
            let item = try await publish(app, title: "Original", description: "Original description", token: seller.token)
            listingID = item.id
            postedAt = try await ListingRecord.query(on: app.db).filter(\.$listingID == item.id).first()?.createdAt
            try await app.db.schema(ListingRecord.schema).deleteField("revision").update()
        }
        let seller = try #require(owner)
        let id = listingID
        try await withApp(configure: { app in
            try await configureApplication(app, databasePath: database)
        }) { app in
            let loaded = try await get(app, "api/v1/me/listings/\(id)", token: seller.token)
            #expect(try loaded.content.decode(OwnedListing.self).revision == "initial")
            let other = try await account(app, email: "edit-stranger@ku.edu")
            for (token, expected) in [(other.token, HTTPStatus.notFound), (seller.token, .ok)] {
                let edited = try await app.testing().sendRequest(.PATCH, "api/v1/listings/\(id)", beforeRequest: { req in
                    req.headers.bearerAuthorization = .init(token: token)
                    req.headers.add(name: .ifMatch, value: "initial")
                    try req.content.encode(CreateListingBody(title: "Edited after upgrade", description: "Still persistent", priceCents: 3250,
                        category: "Furniture", condition: "Good", pickupArea: "Watson Library"))
                })
                #expect(edited.status == expected)
                if expected == .ok { savedRevision = try edited.content.decode(OwnedListing.self).revision }
            }
        }
        let revision = savedRevision
        try await withApp(configure: { app in
            try await configureApplication(app, databasePath: database)
        }) { app in
            let record = try #require(try await ListingRecord.query(on: app.db).filter(\.$listingID == id).first())
            #expect(record.createdAt == postedAt)
            #expect(record.title == "Edited after upgrade")
            #expect(record.priceCents == 3250)
            #expect(record.ownerID == seller.user.id.uuidString)
            #expect(record.pickupArea == "Watson Library")
            let loaded = try await get(app, "api/v1/me/listings/\(id)", token: seller.token)
            #expect(try loaded.content.decode(OwnedListing.self).revision == revision)
            let stale = try await app.testing().sendRequest(.PATCH, "api/v1/listings/\(id)", beforeRequest: { req in
                req.headers.bearerAuthorization = .init(token: seller.token)
                req.headers.add(name: .ifMatch, value: "initial")
                try req.content.encode(CreateListingBody(title: "Old tab", description: "Stale", priceCents: 100,
                    category: "Home", condition: "Good", pickupArea: nil))
            })
            #expect(stale.status == .conflict)
        }
    }


    @Test func soldAndDeletedStatusSurviveRestart() async throws {
        let directory = try directory()
        defer { try? FileManager.default.removeItem(atPath: directory) }
        let database = directory + "marketplace.sqlite"
        var savedOwner: LoginResponse?
        var soldID = ""
        var deletedID = ""
        try await withApp(configure: { app in
            try await configureApplication(app, databasePath: database, seedListings: [])
        }) { app in
            let seller = try await account(app, email: "status-owner@ku.edu")
            let stranger = try await account(app, email: "status-stranger@ku.edu")
            savedOwner = seller
            let sold = try await publish(app, title: "Sold desk", description: "Completed sale", token: seller.token)
            let deleted = try await publish(app, title: "Removed chair", description: "Remove this item", token: seller.token)
            soldID = sold.id; deletedID = deleted.id
            for (method, path) in [(HTTPMethod.POST, "api/v1/listings/\(sold.id)/sold"), (.DELETE, "api/v1/listings/\(deleted.id)")] {
                for (token, expected) in [(stranger.token, HTTPStatus.notFound), (seller.token, .ok)] {
                    let result = try await app.testing().sendRequest(method, path, beforeRequest: { req in
                        req.headers.bearerAuthorization = .init(token: token)
                        req.headers.add(name: .ifMatch, value: "initial")
                    })
                    #expect(result.status == expected)
                }
            }
        }
        let owner = try #require(savedOwner)
        let sold = soldID; let deleted = deletedID
        try await withApp(configure: { app in
            try await configureApplication(app, databasePath: database)
        }) { app in
            let feed = try await get(app, "api/v1/listings")
            #expect(try feed.content.decode([Listing].self).isEmpty)
            let mine = try await get(app, "api/v1/me/listings", token: owner.token)
            let rows = try mine.content.decode([OwnedListing].self)
            #expect(rows.count == 1)
            #expect(rows.first?.listing.id == sold)
            #expect(rows.first?.status == .sold)
            for id in [sold, deleted] {
                #expect(try await get(app, "api/v1/listings/\(id)").status == .notFound)
                #expect(try await upload(app, id: id, files: [Self.png], token: owner.token).status == .notFound)
            }
            #expect(try await get(app, "api/v1/me/listings/\(deleted)", token: owner.token).status == .notFound)
        }
    }

}
