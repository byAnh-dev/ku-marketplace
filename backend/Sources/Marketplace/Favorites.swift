/*
 * Favorites.swift | KU Marketplace | EECS 581
 * Purpose: Keep saved listings scoped to one account.
 * Inputs: Authenticated user and listing ID.
 * Outputs: Saved items with current status and active listings owned by the viewer.
 * First tracked: 2026-12-04 by Kodai Nakae. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor, Fluent and SQLKit.
 */

import Fluent
import SQLKit
import Vapor

struct CreateFavorites: AsyncMigration {
    func prepare(on db: any Database) async throws {
        // A repeated save resolves to the same account and listing pair.
        try await db.schema("favorites")
            .field("account_id", .string, .required)
            .field("listing_id", .string, .required, .references("listings", "listing_id"))
            .compositeIdentifier(over: "account_id", "listing_id")
            .create()
    }

    func revert(on db: any Database) async throws {
        try await db.schema("favorites").delete()
    }
}

private struct FavoriteItem: Content {
    let id: String
    let title: String
    let status: String
}

private struct Favorites: Content {
    let items: [FavoriteItem]
    let ownedListingIDs: [String]
}

private func favorites(_ user: String, on db: any Database) async throws -> Favorites {
    guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
    // Keep unavailable listings visible so the buyer can see why a saved item disappeared from Browse.
    let items = try await sql.raw("""
        SELECT l.listing_id AS id, l.title, l.status FROM favorites f
        JOIN listings l ON l.listing_id = f.listing_id
        WHERE f.account_id = \(bind: user) ORDER BY l.title, l.listing_id
        """).all(decoding: FavoriteItem.self)
    let owned = try await ListingRecord.query(on: db)
        .filter(\.$ownerID == user).filter(\.$status == "active").all(\.$listingID)
    return Favorites(items: items, ownedListingIDs: owned)
}

func registerFavorites(_ secured: any RoutesBuilder) {
    let group = secured.grouped("me", "favorites")
    group.get { req in
        try await favorites(req.auth.require(AuthenticatedUser.self).id, on: req.db)
    }
    group.put(":id") { req -> Favorites in
        let user = try req.auth.require(AuthenticatedUser.self).id
        let id = try req.parameters.require("id")
        return try await req.db.transaction { db in
            guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
            // A single write serializes saves with listing status and ownership changes.
            try await sql.raw("""
                INSERT INTO favorites (account_id, listing_id)
                SELECT \(bind: user), listing_id FROM listings
                WHERE listing_id = \(bind: id) AND owner_id != \(bind: user) AND status = 'active'
                ON CONFLICT (account_id, listing_id) DO NOTHING
                """).run()
            let result = try await favorites(user, on: db)
            if result.ownedListingIDs.contains(id) { throw Abort(.conflict, reason: "You cannot save your own listing.") }
            guard result.items.contains(where: { $0.id == id }) else { throw Abort(.notFound) }
            return result
        }
    }
    // Deleting a favorite must leave every other account’s saved list untouched.
    group.delete(":id") { req -> Favorites in
        let user = try req.auth.require(AuthenticatedUser.self).id
        let id = try req.parameters.require("id")
        return try await req.db.transaction { db in
            guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
            try await sql.raw("DELETE FROM favorites WHERE account_id = \(bind: user) AND listing_id = \(bind: id)").run()
            return try await favorites(user, on: db)
        }
    }
}
