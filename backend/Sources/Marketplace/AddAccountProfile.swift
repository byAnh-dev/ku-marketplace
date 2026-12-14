/*
 * AddAccountProfile.swift | KU Marketplace | EECS 581
 * Purpose: Migrate profile data without replacing accounts.
 * Inputs: Existing user schema.
 * Outputs: Nullable portrait, student and pickup fields.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Fluent
import SQLKit
import Vapor

/// Existing accounts keep a nil setup flag. Only email registration opts in.
struct AddAccountProfile: AsyncMigration {
    func prepare(on db: any Database) async throws {
        guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
        // SQLite adds one column at a time. Allow retry after an interrupted upgrade.
        struct Column: Decodable { let name: String }
        let columns = try await sql.raw("PRAGMA table_info(marketplace_users)").all(decoding: Column.self)
        if !columns.contains(where: { $0.name == "avatar_url" }) {
            try await db.schema(Account.schema).field("avatar_url", .string).update()
        }
        if !columns.contains(where: { $0.name == "needs_profile_setup" }) {
            try await db.schema(Account.schema).field("needs_profile_setup", .bool).update()
        }
    }

    func revert(on db: any Database) async throws {
        try await db.schema(Account.schema).deleteField("needs_profile_setup").update()
        try await db.schema(Account.schema).deleteField("avatar_url").update()
    }
}

// A separate migration also upgrades databases that already support photos.
struct AddStudentDetails: AsyncMigration {
    private let fields = ["gender", "class_year", "major"]

    func prepare(on db: any Database) async throws {
        guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
        struct Column: Decodable { let name: String }
        let columns = try await sql.raw("PRAGMA table_info(marketplace_users)").all(decoding: Column.self)
        for field in fields where !columns.contains(where: { $0.name == field }) {
            try await db.schema(Account.schema).field(.string(field), .string).update()
        }
    }

    func revert(on db: any Database) async throws {
        for field in fields.reversed() {
            try await db.schema(Account.schema).deleteField(.string(field)).update()
        }
    }
}

// R36 needs a new migration because existing installations have already run
// AddAccountProfile. A missing preference lets old clients keep their default.
struct AddDefaultPickup: AsyncMigration {
    func prepare(on db: any Database) async throws {
        try await db.schema(Account.schema).field("default_pickup", .string).update()
    }

    func revert(on db: any Database) async throws {
        try await db.schema(Account.schema).deleteField("default_pickup").update()
    }
}
