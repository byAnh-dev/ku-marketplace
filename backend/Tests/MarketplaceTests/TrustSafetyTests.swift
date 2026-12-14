/*
 * TrustSafetyTests.swift | KU Marketplace | EECS 581
 * Purpose: Verify moderation access, reports and public rules.
 * Inputs: Test accounts, reports and isolated API requests.
 * Outputs: Policy, privacy and permission assertions.
 * First tracked: 2026-12-04 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Swift Testing and VaporTesting.
 */

@testable import Marketplace
import Fluent
import Foundation
import Testing
import VaporTesting

/// Requirements 20–22 and 34: reporting, moderator actions, suspension and the
/// rules/safety copy.
@Suite struct TrustSafetyTests {
    private let password = "Trust-safety-password-2026"

    private func account(_ app: Application, email: String, admin: Bool = false) async throws -> (token: String, id: UUID) {
        let user = Account(displayName: admin ? "Moderator" : "Student", email: email,
                           passwordHash: try await app.password.async.hash(password))
        user.verified = true
        if admin { user.role = "admin" }
        try await user.create(on: app.db)
        let login = try await app.testing().sendRequest(.POST, "api/v1/auth/login", beforeRequest: { req in
            try req.content.encode(LoginBody(email: email, password: password))
        })
        try #require(login.status == .ok)
        return (try login.content.decode(LoginResponse.self).token, try user.requireID())
    }

    private func publish(_ app: Application, token: String) async throws -> Listing {
        let response = try await app.testing().sendRequest(.POST, "api/v1/listings", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            try req.content.encode(CreateListingBody(
                title: "Reported listing", description: "Something to report.", priceCents: 1000,
                category: "Electronics", condition: "Good", pickupArea: "Watson Library"))
        })
        try #require(response.status == .created)
        return try response.content.decode(Listing.self)
    }

    private func report(_ app: Application, token: String, listing: String,
                        reason: String?, comment: String? = nil) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.POST, "api/v1/listings/\(listing)/reports", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            try req.content.encode(ReportBody(reason: reason, comment: comment))
        })
    }

    private func queue(_ app: Application, token: String) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.GET, "api/v1/admin/reports",
                                            headers: ["Authorization": "Bearer \(token)"])
    }

    private func adminAction(_ app: Application, token: String, path: String) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.POST, "api/v1/admin/\(path)", headers: ["Authorization": "Bearer \(token)"])
    }

    @Test func reportingRequiresReasonPrivacyAndDeduplication() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller@ku.edu")
            let reporter = try await account(app, email: "reporter@ku.edu")
            let listing = try await publish(app, token: seller.token)

            let own = try await report(app, token: seller.token, listing: listing.id, reason: "spam")
            #expect(own.status == .forbidden, "a seller cannot report their own listing")

            let junk = try await report(app, token: reporter.token, listing: listing.id, reason: "because")
            #expect(junk.status == .unprocessableEntity)
            #expect(try #require(try? junk.content.decode(FieldErrorBody.self).fieldErrors)["reason"] != nil)

            let long = try await report(app, token: reporter.token, listing: listing.id,
                                        reason: "spam", comment: String(repeating: "y", count: 501))
            #expect(long.status == .unprocessableEntity)

            let created = try await report(app, token: reporter.token, listing: listing.id,
                                           reason: "scam-or-fraud", comment: "Asked for a deposit up front.")
            #expect(created.status == .created)

            let duplicate = try await report(app, token: reporter.token, listing: listing.id, reason: "spam")
            #expect(duplicate.status == .conflict, "one report per reporter per listing")

            // The listing stays public and the seller sees nothing about the report.
            let feed = try await app.testing().sendRequest(.GET, "api/v1/listings?per=50")
            #expect(try feed.content.decode([Listing].self).map(\.id) == [listing.id])
            let mine = try await app.testing().sendRequest(.GET, "api/v1/me/listings",
                                                          headers: ["Authorization": "Bearer \(seller.token)"])
            #expect(!mine.body.string.contains("reporter"), "the seller must never learn who reported")
        }
    }

    @Test func onlyModeratorsReachTheQueueAndTheirActionsAreAudited() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller2@ku.edu")
            let reporter = try await account(app, email: "reporter2@ku.edu")
            let student = try await account(app, email: "student2@ku.edu")
            let moderator = try await account(app, email: "mod@ku.edu", admin: true)
            let listing = try await publish(app, token: seller.token)
            _ = try await report(app, token: reporter.token, listing: listing.id, reason: "prohibited-item")

            #expect(try await queue(app, token: student.token).status == .forbidden)
            #expect(try await adminAction(app, token: student.token, path: "reports/00000000-0000-0000-0000-000000000000/dismiss").status == .forbidden)

            let open = try await queue(app, token: moderator.token)
            try #require(open.status == .ok)
            let rows = try open.content.decode([ReportView].self)
            try #require(rows.count == 1)
            #expect(rows[0].reason == "prohibited-item")
            #expect(rows[0].status == "open")
            #expect(rows[0].reporterName == "Student")

            let dismissed = try await adminAction(app, token: moderator.token, path: "reports/\(rows[0].id)/dismiss")
            try #require(dismissed.status == .ok)
            #expect(try dismissed.content.decode(ReportView.self).status == "dismissed")

            let again = try await adminAction(app, token: moderator.token, path: "reports/\(rows[0].id)/dismiss")
            #expect(again.status == .conflict, "a handled report cannot be handled twice")

            let auditRows = try await AuditRecord.query(on: app.db).all()
            #expect(auditRows.map(\.action) == ["dismiss-report"])
            #expect(auditRows.first?.targetType == "report")
        }
    }

    @Test func removingAListingHidesItFromBuyersAndKeepsTheRecord() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller3@ku.edu")
            let reporter = try await account(app, email: "reporter3@ku.edu")
            let moderator = try await account(app, email: "mod3@ku.edu", admin: true)
            let listing = try await publish(app, token: seller.token)
            _ = try await report(app, token: reporter.token, listing: listing.id, reason: "prohibited-item")

            let rows = try await queue(app, token: moderator.token).content.decode([ReportView].self)
            let removed = try await adminAction(app, token: moderator.token, path: "reports/\(rows[0].id)/remove-listing")
            try #require(removed.status == .ok)

            let feed = try await app.testing().sendRequest(.GET, "api/v1/listings?per=50")
            #expect(try feed.content.decode([Listing].self).isEmpty, "a removed listing leaves the feed")
            #expect(try await app.testing().sendRequest(.GET, "api/v1/listings/\(listing.id)").status == .notFound)

            // Deleted rows leave the owner's list too, but the record survives so
            // the audit and the report still point at something real.
            let mine = try await app.testing().sendRequest(.GET, "api/v1/me/listings",
                                                          headers: ["Authorization": "Bearer \(seller.token)"])
            #expect(try mine.content.decode([OwnedListing].self).isEmpty)
            let record = try #require(try await ListingRecord.query(on: app.db)
                .filter(\.$listingID == listing.id).first())
            #expect(record.status == Catalog.Status.deleted.rawValue)

            let audit = try await AuditRecord.query(on: app.db).all()
            #expect(audit.map(\.action) == ["remove-listing"])
            #expect(audit.first?.targetID == listing.id)
        }
    }

    @Test func suspensionBlocksTheSessionAndReversalRestoresIt() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let seller = try await account(app, email: "seller4@ku.edu")
            let moderator = try await account(app, email: "mod4@ku.edu", admin: true)
            _ = try await publish(app, token: seller.token)

            let suspended = try await app.testing().sendRequest(.POST, "api/v1/admin/users/\(seller.id)/suspend", beforeRequest: { req in
                req.headers.bearerAuthorization = .init(token: moderator.token)
                try req.content.encode(SuspendBody(reason: "Selling prohibited items."))
            })
            try #require(suspended.status == .ok)

            let blocked = try await app.testing().sendRequest(.GET, "api/v1/me/listings",
                                                             headers: ["Authorization": "Bearer \(seller.token)"])
            #expect(blocked.status == .forbidden, "a suspended seller loses authenticated routes")

            let selfSuspend = try await adminAction(app, token: moderator.token, path: "users/\(moderator.id)/suspend")
            #expect(selfSuspend.status == .forbidden)

            let restored = try await adminAction(app, token: moderator.token, path: "users/\(seller.id)/unsuspend")
            try #require(restored.status == .ok)
            let after = try await app.testing().sendRequest(.GET, "api/v1/me/listings",
                                                           headers: ["Authorization": "Bearer \(seller.token)"])
            #expect(after.status == .ok, "suspension reversal restores access")

            let audit = try await AuditRecord.query(on: app.db).all().map(\.action)
            #expect(audit == ["suspend-seller", "unsuspend-seller"])
        }
    }

    @Test func rulesAndSafetyCopyArePublic() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let response = try await app.testing().sendRequest(.GET, "api/v1/rules")
            try #require(response.status == .ok)
            let page = try response.content.decode(RulesPage.self)
            #expect(!page.lastUpdated.isEmpty)
            #expect(page.paymentDisclaimer.contains("does not handle payments"))
            #expect(page.paymentDisclaimer.contains("hold funds or guarantee items"))
            #expect(page.meetingSafety.count >= 3)
            #expect(page.sections.map(\.title).contains("Prohibited items"))
            #expect(page.sections.first?.items.contains { $0.contains("Weapons") } == true)
        }
    }
}
