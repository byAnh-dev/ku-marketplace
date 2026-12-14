/*
 * ListingExtrasTests.swift | KU Marketplace | EECS 581
 * Purpose: Verify optional listing fields and filtered discovery.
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

@Suite struct ListingExtrasTests {
    private func token(_ app: Application, email: String) async throws -> String {
        let password = "Listing-extras-password-2026"
        let account = Account(displayName: "Desk Seller", email: email,
                              passwordHash: try await app.password.async.hash(password))
        account.verified = true
        try await account.create(on: app.db)
        let login = try await app.testing().sendRequest(.POST, "api/v1/auth/login", beforeRequest: { req in
            try req.content.encode(LoginBody(email: email, password: password))
        })
        try #require(login.status == .ok)
        return try login.content.decode(LoginResponse.self).token
    }

    @Test func publishEditSearchAndClear() async throws {
        try await withApp(configure: { app in
            _ = try await configureApplication(app, seedListings: [])
        }) { app in
            let owner = try await token(app, email: "extras-owner@ku.edu")
            let other = try await token(app, email: "extras-other@ku.edu")
            let published = try await app.testing().sendRequest(.POST, "api/v1/listings", beforeRequest: { req in
                req.headers.bearerAuthorization = .init(token: owner)
                try req.content.encode(CreateListingBody(
                    title: "Oak desk", description: "Folds flat", priceCents: 1200, category: "Furniture",
                    condition: "Good", pickupArea: nil, originalPriceCents: 1800,
                    featureTags: [" Oak ", "", "OAK", "Folding "]))
            })
            try #require(published.status == .created)
            let listing = try published.content.decode(Listing.self)
            #expect(listing.originalPriceCents == 1800)
            #expect(listing.featureTags == ["Oak", "Folding"])
            let path = "api/v1/listings/\(listing.id)"

            func edit(_ token: String, _ revision: String, price: Int = 1200, extras: String = "") async throws -> TestingHTTPResponse {
                try await app.testing().sendRequest(.PATCH, path, beforeRequest: { req in
                    req.headers.bearerAuthorization = .init(token: token)
                    req.headers.add(name: .ifMatch, value: revision)
                    req.headers.contentType = .json
                    req.body = ByteBuffer(string: """
                        {"title":"Desk","description":"Oak","priceCents":\(price),"category":"Furniture","condition":"Good"\(extras)}
                        """)
                })
            }

            let clear = #","originalPriceCents":null,"featureTags":[]"#
            let denied = try await edit(other, "initial", extras: clear)
            #expect(denied.status == .notFound)
            let invalid = try await edit(owner, "initial", price: 1801)
            #expect(invalid.status == .unprocessableEntity)
            // Omitted fields from an older editor should preserve extras. Explicit clearing is checked below.
            let legacy = try await edit(owner, "initial")
            let saved = try legacy.content.decode(OwnedListing.self)
            #expect(saved.listing.originalPriceCents == 1800)
            #expect(saved.listing.featureTags == ["Oak", "Folding"])

            let changed = try await edit(owner, saved.revision, extras: #","originalPriceCents":1200,"featureTags":["Wide"]"#)
            let updated = try changed.content.decode(OwnedListing.self)
            let stale = try await edit(owner, saved.revision, extras: clear)
            #expect(stale.status == .conflict)
            let feed = try await app.testing().sendRequest(.GET, "api/v1/listings?q=desk")
            let item = try #require(try feed.content.decode([Listing].self).first)
            #expect(item.originalPriceCents == 1200)
            #expect(item.featureTags == ["Wide"])
            let detail = try await app.testing().sendRequest(.GET, path)
            let read = try detail.content.decode(Listing.self)
            #expect(read.originalPriceCents == 1200)
            #expect(read.featureTags == ["Wide"])
            #expect(read.postedAt == listing.postedAt)

            let cleared = try await edit(owner, updated.revision, extras: clear)
            #expect(cleared.status == .ok)
            let reread = try await app.testing().sendRequest(.GET, path)
            let result = try reread.content.decode(Listing.self)
            #expect(result.originalPriceCents == nil)
            #expect(result.featureTags == nil)
        }
    }

    @Test func rejectsInvalidExtras() throws {
        for tags in [Array(1...7).map { String($0) }, [String(repeating: "x", count: 33)]] {
            let body = CreateListingBody(title: "Desk", description: "Oak", priceCents: 1200,
                category: "Furniture", condition: "Good", pickupArea: nil, originalPriceCents: 1199, featureTags: tags)
            do {
                _ = try ListingDraft(body)
                Issue.record("Invalid price and tags were accepted")
            } catch {
                #expect(error.fields["originalPriceCents"] != nil)
                #expect(error.fields["featureTags"] != nil)
            }
        }
    }

    @Test func upgradeAfterPartialMigrationPreservesRows() async throws {
        try await withApp(configure: { app in
            _ = try await configureApplication(app)
        }) { app in
            try await app.db.schema(ListingRecord.schema).deleteField("feature_tags").update()
            try await ListingRecord.query(on: app.db).filter(\.$listingID == "desk-lamp")
                .set(\.$originalPriceCents, to: 2000).update()
            try await AddListingExtras().prepare(on: app.db)
            try await AddListingExtras().prepare(on: app.db)
            let listing = try #require(try await Catalog(database: app.db).active("desk-lamp"))
            #expect(listing.originalPriceCents == 2000)
            #expect(listing.featureTags == nil)
            #expect(listing.priceCents == 1200)
        }
    }

    @Test func pickupFilterCombinesWithSearchAndPriceBeforePagination() async throws {
        try await withApp(configure: { app in
            _ = try await configureApplication(app, seedListings: [])
        }) { app in
            // Interleave cheaper nonmatches to catch filtering after the page limit.
            let rows: [(String, String, Catalog.Status)] = [
                ("Desk", "Kansas Union", .active), ("Desk", "Watson Library", .sold),
                ("Lamp", "Watson Library", .active), ("Desk", "Watson Library", .reserved),
                ("Desk", "Watson Library", .active), ("Desk", "Watson Library", .active),
                ("Desk", "Watson Library", .active), ("Desk", "To be arranged", .active)
            ]
            for (i, row) in rows.enumerated() {
                let item = Listing(id: "item-\(i)", title: row.0, description: "Oak", priceCents: 100 + i,
                    condition: "Good", category: "Furniture", sellerDisplayName: "Seller", pickupArea: row.1, photoURLs: [])
                try await ListingRecord(row: .init(ownerID: "seller", status: row.2, listing: item)).create(on: app.db)
            }
            let url = "api/v1/listings?q=desk&sort=price_asc&pickupArea="
            for page in 1...2 {
                // Constrain the page as well as the query to catch filtering after pagination.
                let result = try await app.testing().sendRequest(.GET, url + "watson%20library&maxPriceCents=105&per=1&page=\(page)")
                #expect(try result.content.decode([Listing].self).map(\.id) == ["item-\(page + 3)"])
                #expect(result.headers.first(name: "X-Has-More") == (page == 1 ? "true" : "false"))
            }
            let any = try await app.testing().sendRequest(.GET, url + "%20")
            #expect(try any.content.decode([Listing].self).count == 5)
            let flexible = try await app.testing().sendRequest(.GET, url + "To%20be%20arranged")
            #expect(try flexible.content.decode([Listing].self).map(\.id) == ["item-7"])
            let invalid = try await app.testing().sendRequest(.GET, url + "Apartment%2012")
            #expect(invalid.status == .unprocessableEntity)
            #expect(try invalid.content.decode(FieldErrorBody.self).fieldErrors["pickupArea"] != nil)
        }
    }

    @Test func chicagoMidnightsFollowDaylightSavingChanges() throws {
        let formatter = ISO8601DateFormatter()
        for (start, end) in [("2026-03-08T06:00:00Z", "2026-03-09T05:00:00Z"),
                             ("2026-11-01T05:00:00Z", "2026-11-02T06:00:00Z")] {
            let midnight = try #require(formatter.date(from: start))
            let day = try Catalog.chicagoDay(containing: midnight)
            #expect(day.start == midnight)
            #expect(day.end == formatter.date(from: end))
        }
    }

    @Test func liveTodayFiltersBeforePagingAndExcludesTomorrow() async throws {
        try await withApp(configure: { app in
            _ = try await configureApplication(app, seedListings: [])
        }) { app in
            let day = try Catalog.chicagoDay(containing: Date())
            let dates = [day.start.addingTimeInterval(-1), day.start, day.end.addingTimeInterval(-1), day.end]
            for (index, date) in dates.enumerated() {
                let listing = Listing(id: "desk-\(index)", title: "Desk", description: "Oak", priceCents: 100 + index,
                    condition: "Good", category: "Furniture", sellerDisplayName: "Seller", pickupArea: "Kansas Union", photoURLs: [])
                let row = ListingRecord(row: .init(ownerID: "seller", status: .active, listing: listing))
                row.createdAt = date
                try await row.create(on: app.db)
            }
            let path = "api/v1/listings?sort=price_asc&per=1&q=desk"
            let all = try await app.testing().sendRequest(.GET, path)
            #expect(try all.content.decode([Listing].self).first?.id == "desk-0")
            for page in 1...2 {
                let feed = try await app.testing().sendRequest(.GET, path + "&liveToday=true&page=\(page)")
                #expect(try feed.content.decode([Listing].self).map(\.id) == ["desk-\(page)"])
                #expect(feed.headers.first(name: "X-Has-More") == (page == 1 ? "true" : "false"))
            }
            let invalid = try await app.testing().sendRequest(.GET, path + "&liveToday=maybe")
            #expect(invalid.status == .unprocessableEntity)
        }
    }
}
