/*
 * AddListingExtras.swift | KU Marketplace | EECS 581
 * Purpose: Upgrade existing listings for optional price and tag metadata.
 * Inputs: Listing schema.
 * Outputs: Columns for original prices and features.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Fluent
import SQLKit
import Vapor

/// Existing listings have no comparison price or tags. SQLite adds each column separately.
struct AddListingExtras: AsyncMigration {
    func prepare(on db: any Database) async throws {
        guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
        struct Column: Decodable { let name: String }
        let columns = try await sql.raw("PRAGMA table_info(listings)").all(decoding: Column.self)
        if !columns.contains(where: { $0.name == "original_price_cents" }) {
            try await db.schema(ListingRecord.schema).field("original_price_cents", .int).update()
        }
        if !columns.contains(where: { $0.name == "feature_tags" }) {
            try await db.schema(ListingRecord.schema).field("feature_tags", .json).update()
        }
    }

    func revert(on db: any Database) async throws {
        try await db.schema(ListingRecord.schema).deleteField("feature_tags").update()
        try await db.schema(ListingRecord.schema).deleteField("original_price_cents").update()
    }
}
