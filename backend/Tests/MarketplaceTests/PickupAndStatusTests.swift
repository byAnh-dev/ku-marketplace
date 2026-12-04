@testable import Marketplace
import Foundation
import Testing
import VaporTesting

/// Requirements 24 and 29: pickup points come from the approved list, and the
/// seller moves a listing between Active, Reserved and Sold.
@Suite struct PickupAndStatusTests {
    private let password = "Pickup-status-password-2026"

    private func account(_ app: Application, email: String) async throws -> (token: String, id: String) {
        let user = Account(displayName: "Lifecycle Owner", email: email,
                           passwordHash: try await app.password.async.hash(password))
        user.verified = true
        try await user.create(on: app.db)
        let login = try await app.testing().sendRequest(.POST, "api/v1/auth/login", beforeRequest: { req in
            try req.content.encode(LoginBody(email: email, password: password))
        })
        try #require(login.status == .ok)
        return (try login.content.decode(LoginResponse.self).token, try user.requireID().uuidString)
    }

    private func body(pickup: String?, title: String = "Pickup test listing") -> CreateListingBody {
        CreateListingBody(title: title, description: "Checks the pickup list.",
                          priceCents: 2000, category: "Electronics", condition: "Good", pickupArea: pickup)
    }

    private func publish(_ app: Application, token: String, pickup: String?,
                         title: String = "Pickup test listing") async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.POST, "api/v1/listings", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            try req.content.encode(body(pickup: pickup, title: title))
        })
    }

    private func owned(_ app: Application, id: String, token: String) async throws -> OwnedListing {
        let response = try await app.testing().sendRequest(.GET, "api/v1/me/listings/\(id)",
                                                          headers: ["Authorization": "Bearer \(token)"])
        try #require(response.status == .ok)
        return try response.content.decode(OwnedListing.self)
    }

    private func setStatus(_ app: Application, id: String, token: String, revision: String,
                           status: String) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(.POST, "api/v1/listings/\(id)/status", beforeRequest: { req in
            req.headers.bearerAuthorization = .init(token: token)
            req.headers.add(name: .ifMatch, value: revision)
            try req.content.encode(["status": status])
        })
    }

    private func feed(_ app: Application) async throws -> [Listing] {
        let response = try await app.testing().sendRequest(.GET, "api/v1/listings?per=50")
        try #require(response.status == .ok)
        return try response.content.decode([Listing].self)
    }

    // MARK: pickup list

    @Test func approvedPickupIsStoredCanonically() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let token = try await account(app, email: "pickup@ku.edu").token
            let response = try await publish(app, token: token, pickup: "watson library")
            try #require(response.status == .created)
            #expect(try response.content.decode(Listing.self).pickupArea == "Watson Library")
        }
    }

    @Test func unpublishedPickupDefaultsToToBeArranged() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let token = try await account(app, email: "blankpickup@ku.edu").token
            let response = try await publish(app, token: token, pickup: "   ")
            try #require(response.status == .created)
            #expect(try response.content.decode(Listing.self).pickupArea == PickupLocations.arranged)
        }
    }

    @Test func aHomeAddressIsRejectedOnPublishAndEdit() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let token = try await account(app, email: "address@ku.edu").token

            let rejected = try await publish(app, token: token, pickup: "Apt 4B, 1234 Main St")
            #expect(rejected.status == .unprocessableEntity)
            let fields = try #require(try? rejected.content.decode(FieldErrorBody.self).fieldErrors)
            #expect(fields["pickupArea"] != nil, "the error must name the pickup field")

            // The listing was never created.
            #expect(try await feed(app).isEmpty)

            let created = try await publish(app, token: token, pickup: "Kansas Union")
            try #require(created.status == .created)
            let listing = try created.content.decode(Listing.self)
            let current = try await owned(app, id: listing.id, token: token)

            let edited = try await app.testing().sendRequest(.PATCH, "api/v1/listings/\(listing.id)", beforeRequest: { req in
                req.headers.bearerAuthorization = .init(token: token)
                req.headers.add(name: .ifMatch, value: current.revision)
                try req.content.encode(body(pickup: "Room 214, Lewis Hall", title: "Still mine"))
            })
            #expect(edited.status == .unprocessableEntity, "an edit must re-check the pickup list")
            #expect(try await owned(app, id: listing.id, token: token).listing.pickupArea == "Kansas Union")
        }
    }

    // MARK: lifecycle

    @Test func reservedLeavesTheFeedAndComesBackWhenActive() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let token = try await account(app, email: "reserve@ku.edu").token
            let listing = try await publish(app, token: token, pickup: "Watson Library").content.decode(Listing.self)
            let current = try await owned(app, id: listing.id, token: token)

            let reserved = try await setStatus(app, id: listing.id, token: token,
                                               revision: current.revision, status: "reserved")
            try #require(reserved.status == .ok)
            let reservedOwned = try reserved.content.decode(OwnedListing.self)
            #expect(reservedOwned.status == .reserved)
            #expect(try await feed(app).isEmpty, "a reserved listing must leave the active feed")
            #expect(try await app.testing().sendRequest(.GET, "api/v1/listings/\(listing.id)").status == .notFound)

            let active = try await setStatus(app, id: listing.id, token: token,
                                             revision: reservedOwned.revision, status: "active")
            #expect(active.status == .ok)
            #expect(try await feed(app).map(\.id) == [listing.id], "Active must return it to the feed")
        }
    }

    @Test func soldAndReopenedAndDeletionAreOwnerControlled() async throws {
        try await withApp(configure: { app in _ = try await configureApplication(app, seedListings: []) }) { app in
            let owner = try await account(app, email: "lifecycle@ku.edu").token
            let stranger = try await account(app, email: "stranger@ku.edu").token
            let listing = try await publish(app, token: owner, pickup: "Budig Hall").content.decode(Listing.self)
            var current = try await owned(app, id: listing.id, token: owner)

            // A stranger cannot move someone else's listing.
            let foreign = try await setStatus(app, id: listing.id, token: stranger,
                                              revision: current.revision, status: "reserved")
            #expect(foreign.status == .notFound)

            // A missing If-Match is refused before anything changes.
            let noRevision = try await app.testing().sendRequest(.POST, "api/v1/listings/\(listing.id)/status", beforeRequest: { req in
                req.headers.bearerAuthorization = .init(token: owner)
                try req.content.encode(["status": "sold"])
            })
            #expect(noRevision.status == .preconditionRequired)

            let sold = try await setStatus(app, id: listing.id, token: owner, revision: current.revision, status: "sold")
            try #require(sold.status == .ok)
            let soldOwned = try sold.content.decode(OwnedListing.self)
            #expect(soldOwned.status == .sold)

            // A stale revision is a conflict, not a silent overwrite.
            let stale = try await setStatus(app, id: listing.id, token: owner,
                                            revision: current.revision, status: "active")
            #expect(stale.status == .conflict)

            let reopened = try await setStatus(app, id: listing.id, token: owner,
                                               revision: soldOwned.revision, status: "active")
            try #require(reopened.status == .ok)
            current = try reopened.content.decode(OwnedListing.self)
            #expect(current.status == .active)

            // An unknown status names the field instead of guessing.
            let junk = try await setStatus(app, id: listing.id, token: owner,
                                           revision: current.revision, status: "hidden")
            #expect(junk.status == .unprocessableEntity)
            #expect(try #require(try? junk.content.decode(FieldErrorBody.self).fieldErrors)["status"] != nil)

            // Deleted is terminal for the seller.
            let deleted = try await app.testing().sendRequest(.DELETE, "api/v1/listings/\(listing.id)", beforeRequest: { req in
                req.headers.bearerAuthorization = .init(token: owner)
                req.headers.add(name: .ifMatch, value: current.revision)
            })
            #expect(deleted.status == .ok)
            let afterDelete = try await setStatus(app, id: listing.id, token: owner,
                                                  revision: current.revision, status: "active")
            #expect(afterDelete.status == .notFound, "a deleted listing cannot be reopened")
        }
    }
}
