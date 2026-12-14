/*
 * Routes.swift | KU Marketplace | EECS 581
 * Purpose: Serve public browsing and protected listing operations.
 * Inputs: HTTP parameters, session and catalog.
 * Outputs: Listing responses, revisions and status codes.
 * First tracked: 2026-11-08 by sreeja-na. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Foundation
import Vapor

struct AuthenticatedUser: Authenticatable, Sendable {
    let id: String
    let displayName: String
    let verified: Bool
}

func configureRoutes(
    _ app: Application,
    catalog: Catalog
) {
    app.middleware.use(
        PhotoDeliveryMiddleware(
            publicDirectory: app.directory.publicDirectory
        )
    )

    app.middleware.use(
        FileMiddleware(
            publicDirectory: app.directory.publicDirectory
        )
    )

    let photoStorage = PhotoStorage(
        publicDirectory: app.directory.publicDirectory
    )

    app.get("health") { _ in
        ["status": "ok"]
    }

    registerTrustSafetyRoutes(app)
    registerOfferRoutes(app)

    let listings = app.grouped("api", "v1", "listings")

    // Public browse and pagination.
    listings.get { req async throws -> Response in
        let query = try req.query.decode(SearchQuery.self)
        let filters: ListingFilters
        let sort: Catalog.Sort
        let liveToday: Bool
        do {
            filters = try ListingFilters(
                category: query.category,
                condition: query.condition,
                minPriceCents: query.minPriceCents,
                maxPriceCents: query.maxPriceCents,
                pickupArea: query.pickupArea
            )
            guard let parsed = Catalog.Sort(queryValue: query.sort ?? "") else {
                throw ListingFieldErrors(
                    fields: [
                        "sort": "Sort must be one of newest, price_asc or price_desc."
                    ]
                )
            }
            sort = parsed
            guard let today = Bool(query.liveToday ?? "false") else {
                throw ListingFieldErrors(fields: ["liveToday": "Live Today must be true or false."])
            }
            liveToday = today
        } catch let failure as ListingFieldErrors {
            let response = Response(status: .unprocessableEntity)
            try response.content.encode(
                FieldErrorBody(
                    message: "Check the filter values.",
                    fieldErrors: failure.fields
                )
            )
            return response
        }

        let page = try await catalog.search(
            query.q ?? "",
            page: query.page ?? 1,
            per: query.per ?? 20,
            filters: filters,
            sort: sort,
            liveToday: liveToday
        )
        let response = Response(status: .ok)

        response.headers.replaceOrAdd(
            name: "X-Page",
            value: String(page.page)
        )

        response.headers.replaceOrAdd(
            name: "X-Page-Size",
            value: String(page.per)
        )

        response.headers.replaceOrAdd(
            name: "X-Has-More",
            value: page.hasMore ? "true" : "false"
        )

        try response.content.encode(page.items)
        return response
    }

    listings.get(":id") { req async throws -> Listing in
        guard let id = req.parameters.get("id"),
              let listing = try await catalog.active(id)
        else {
            throw Abort(
                .notFound,
                reason: "This listing is unavailable."
            )
        }

        return listing
    }

    listings.grouped(
        SessionAuthenticator(),
        AuthenticatedUser.guardMiddleware()
    )
    .on(
        .POST,
        body: .collect(maxSize: "55mb")
    ) { req async throws -> Response in

        let user = try req.auth.require(
            AuthenticatedUser.self
        )

        guard user.verified else {
            throw Abort(
                .forbidden,
                reason: "Verify your KU email before publishing."
            )
        }

        do {
            let (draft, photos) = try decodePublishRequest(req)

            let id = UUID().uuidString.lowercased()

            // Stage photo files before inserting the listing. A rejected insert must discard those files.
            let urls = try await photoStorage.prepareForPublish(
                photos,
                listingID: id,
                on: req
            )

            let listing = Listing(
                id: id,
                title: draft.title,
                description: draft.description,
                priceCents: draft.priceCents,
                condition: draft.condition,
                category: draft.category,
                sellerDisplayName: user.displayName,
                pickupArea: draft.pickupArea,
                photoURLs: urls,
                originalPriceCents: draft.originalPriceCents,
                featureTags: draft.featureTags
            )

            var stored = listing

            do {
                // Catalog.add applies the persistent rolling
                // five-listings-per-ten-minutes limit.
                stored = try await catalog.add(
                    listing,
                    ownerID: user.id
                )
            } catch {
                // A failed insert must not leave public photos.
                await photoStorage.discard(
                    urls,
                    listingID: id,
                    on: req
                )
                throw error
            }

            let response = Response(status: .created)

            response.headers.replaceOrAdd(
                name: .location,
                value: "/api/v1/listings/\(listing.id)"
            )

            try response.content.encode(stored)
            return response

        } catch let failure as ListingFieldErrors {
            let response = Response(
                status: .unprocessableEntity
            )

            try response.content.encode(
                FieldErrorBody(
                    message: "Check the highlighted fields.",
                    fieldErrors: failure.fields
                )
            )

            return response
        }
    }

    // Edit an owned active listing.
    listings.grouped(
        SessionAuthenticator(),
        AuthenticatedUser.guardMiddleware()
    )
    .patch(":id") { req async throws -> Response in

        let user = try req.auth.require(
            AuthenticatedUser.self
        )

        guard user.verified else {
            throw Abort(
                .forbidden,
                reason: "Verify your KU email before editing."
            )
        }

        guard let id = req.parameters.get("id") else {
            throw Abort(.notFound)
        }

        // Require the revision the editor displayed to detect concurrent seller changes.
        guard let revision = req.headers.first(
            name: .ifMatch
        ), !revision.isEmpty else {
            throw Abort(
                .preconditionRequired,
                reason: "Reload the listing before saving."
            )
        }

        do {
            let draft = try ListingDraft(
                try req.content.decode(CreateListingBody.self)
            )

            let updated = try await catalog.edit(
                draft,
                listingID: id,
                ownerID: user.id,
                revision: revision
            )

            let response = Response(status: .ok)
            try response.content.encode(updated)
            return response

        } catch let failure as ListingFieldErrors {
            let response = Response(
                status: .unprocessableEntity
            )

            try response.content.encode(
                FieldErrorBody(
                    message: "Check the highlighted fields.",
                    fieldErrors: failure.fields
                )
            )

            return response
        }
    }

    // Sold and deleted listing actions.
    let managed = listings.grouped(
        SessionAuthenticator(),
        AuthenticatedUser.guardMiddleware()
    )

    managed.post(":id", "sold") {
        req async throws -> OwnedListing in

        try await changeListingStatus(
            req,
            catalog: catalog,
            target: .sold
        )
    }

    managed.delete(":id") {
        req async throws -> OwnedListing in

        try await changeListingStatus(
            req,
            catalog: catalog,
            target: .deleted
        )
    }

    // Requirement 29: the seller moves a listing between Active, Reserved and
    // Sold. Deletion keeps its own route because the app hides deleted rows.
    managed.post(":id", "status") {
        req async throws -> Response in

        let body = try req.content.decode(StatusUpdateBody.self)
        let raw = body.status?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let allowed: [String: Catalog.Status] = [
            "active": .active, "reserved": .reserved, "sold": .sold,
        ]

        guard let target = allowed[raw.lowercased()] else {
            let response = Response(status: .unprocessableEntity)
            try response.content.encode(
                FieldErrorBody(
                    message: "Check the highlighted fields.",
                    fieldErrors: ["status": "Status must be active, reserved or sold."]
                )
            )
            return response
        }

        let owned = try await changeListingStatus(
            req,
            catalog: catalog,
            target: target
        )

        let response = Response(status: .ok)
        try response.content.encode(owned)
        return response
    }

    // Replace photos for an owned listing.
    listings.grouped(
        SessionAuthenticator(),
        AuthenticatedUser.guardMiddleware()
    )
    .on(
        .POST,
        ":id",
        "photos",
        body: .collect(maxSize: "55mb")
    ) { req async throws -> Response in

        let user = try req.auth.require(
            AuthenticatedUser.self
        )

        guard user.verified else {
            throw Abort(
                .forbidden,
                reason: "Verify your KU email before publishing."
            )
        }

        guard let id = req.parameters.get("id") else {
            throw Abort(
                .notFound,
                reason: "This listing is unavailable."
            )
        }

        do {
            let body: PhotoUploadBody

            do {
                body = try req.content.decode(
                    PhotoUploadBody.self
                )
            } catch let failure as AbortError {
                throw failure
            } catch {
                throw Abort(
                    .badRequest,
                    reason: "The photo upload body is malformed."
                )
            }

            // Image decoding can block, so keep it off Vapor’s request event loop.
            let upload = try await req.application.threadPool
                .runIfActive(eventLoop: req.eventLoop) {
                    try PhotoUpload(body)
                }
                .get()

            let listing = try await photoStorage.replace(
                listingID: id,
                ownerID: user.id,
                with: upload,
                catalog: catalog,
                on: req
            )

            let response = Response(status: .ok)
            try response.content.encode(listing)
            return response

        } catch let failure as ListingFieldErrors {
            let response = Response(
                status: .unprocessableEntity
            )

            try response.content.encode(
                FieldErrorBody(
                    message: "Check the highlighted fields.",
                    fieldErrors: failure.fields
                )
            )

            return response
        }
    }

    let mine = app.grouped(
        "api", "v1", "me", "listings"
    )
    .grouped(
        SessionAuthenticator(),
        AuthenticatedUser.guardMiddleware()
    )

    mine.get { req async throws -> [OwnedListing] in
        let user = try req.auth.require(
            AuthenticatedUser.self
        )

        return try await catalog.owned(by: user.id)
    }

    mine.get(":id") {
        req async throws -> OwnedListing in

        let user = try req.auth.require(
            AuthenticatedUser.self
        )

        guard let id = req.parameters.get("id"),
              let listing = try await catalog.owned(
                listingID: id,
                by: user.id
              )
        else {
            throw Abort(
                .notFound,
                reason: "This listing is unavailable."
            )
        }

        return listing
    }
}

struct StatusUpdateBody: Content {
    let status: String?
}

private func changeListingStatus(
    _ req: Request,
    catalog: Catalog,
    target: Catalog.Status
) async throws -> OwnedListing {

    let user = try req.auth.require(
        AuthenticatedUser.self
    )

    guard user.verified else {
        throw Abort(
            .forbidden,
            reason: "Verify your KU email before managing listings."
        )
    }

    guard let id = req.parameters.get("id") else {
        throw Abort(.notFound)
    }

    guard let revision = req.headers.first(
        name: .ifMatch
    ), !revision.isEmpty else {
        throw Abort(
            .preconditionRequired,
            reason: "Reload your listings before trying again."
        )
    }

    return try await catalog.changeStatus(
        target,
        listingID: id,
        ownerID: user.id,
        revision: revision
    )
}

private struct SearchQuery: Decodable {
    let q: String?
    let page: Int?
    let per: Int?
    // Strings so an invalid price becomes a `422` field error rather than a `400` decode failure.
    let category: String?
    let condition: String?
    let pickupArea: String?
    let minPriceCents: String?
    let maxPriceCents: String?
    let sort: String?
    let liveToday: String?
}

private struct PublishWithPhotosBody: Content {
    let listing: String
    let photos: [File]
}

private func decodePublishRequest(
    _ req: Request
) throws -> (ListingDraft, [File]) {

    // Both JSON and multipart requests flow through the same listing validation.
    guard let type = req.headers.contentType,
          type.type == "multipart",
          type.subType == "form-data"
    else {
        return (
            try ListingDraft(
                try req.content.decode(CreateListingBody.self)
            ),
            []
        )
    }

    let form: PublishWithPhotosBody
    let fields: CreateListingBody

    do {
        form = try req.content.decode(
            PublishWithPhotosBody.self
        )

        fields = try JSONDecoder().decode(
            CreateListingBody.self,
            from: Data(form.listing.utf8)
        )
    } catch {
        throw Abort(
            .badRequest,
            reason: "Send listing details and selected photos in the multipart form."
        )
    }

    return (try ListingDraft(fields), form.photos)
}
