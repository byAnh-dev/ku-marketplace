
import Fluent
import FluentSQLiteDriver
import Vapor

private struct APIResponseCacheMiddleware: AsyncMiddleware {
    func respond(
        to request: Request,
        chainingTo next: AsyncResponder
    ) async throws -> Response {

        let response = try await next.respond(to: request)

        if request.url.path.hasPrefix("/api/v1/") {
            response.headers.replaceOrAdd(
                name: .cacheControl,
                value: "no-store"
            )
        }

        return response
    }
}

@discardableResult
func configureApplication(
    _ app: Application,
    databasePath: String? = nil,
    seedListings: [Catalog.Row] = Catalog.samples
) async throws -> Catalog {

    if let databasePath {
        app.databases.use(
            .sqlite(.file(databasePath)),
            as: .sqlite
        )
    } else if app.environment == .testing {
        app.databases.use(
            .sqlite(.memory),
            as: .sqlite
        )
    } else {
        let path = Environment.get("DATABASE_PATH")
            ?? "marketplace.sqlite"

        app.databases.use(
            .sqlite(.file(path)),
            as: .sqlite
        )
    }

    app.middleware.use(
        APIResponseCacheMiddleware(),
        at: .beginning
    )

    app.middleware.use(
        SecurityHeadersMiddleware(),
        at: .beginning
    )

    app.migrations.add(CreateMarketplaceUsers())
    app.migrations.add(
        CreateListings(seedRows: seedListings)
    )
    app.migrations.add(AddListingRevisions())
    app.migrations.add(AddListingUpdatedAt())
    app.migrations.add(CreateMarketplaceIndexes())
    app.migrations.add(CreateMessaging())
    app.migrations.add(CreateUserBlocks())
    app.migrations.add(CreateUnreadIndex())
    app.migrations.add(CreateGoogleIdentities())
    app.migrations.add(AddAccountModeration())
    app.migrations.add(CreateReports())
    app.migrations.add(CreateOffers())
    app.migrations.add(LinkOffersToMessages())
    app.migrations.add(CreateFavorites())
    app.migrations.add(AddAccountProfile())
    app.migrations.add(AddStudentDetails())
    app.migrations.add(AddDefaultPickup())
    app.migrations.add(AddSellerIdentity())
    app.migrations.add(AddListingExtras())
    app.migrations.add(CreateMeetups())

    try await app.autoMigrate()

    // Existing account registration, login and verification.
    registerAuthRoutes(app)
    registerGoogleAuthRoutes(app)
    registerSellerIdentityRoutes(app)
    registerMeetupRoutes(app)

    let catalog = Catalog(database: app.db)

    // Listing management, publishing, search and photos.
    configureRoutes(app, catalog: catalog)

    // Protected messaging endpoints.
    let secured = app.grouped("api", "v1")
        .grouped(
            SessionAuthenticator(),
            AuthenticatedUser.guardMiddleware()
        )

    // Preserve teammates' messaging and blocking features.
    registerMessageSends(secured)
    registerMessagingHistory(secured)
    registerUnreadRoutes(secured)
    registerBlockRoutes(secured)
    registerFavorites(secured)

    return catalog
}
