/*
 * SellerIdentity.swift | KU Marketplace | EECS 581
 * Purpose: Expose public school and response statistics while keeping contact details private.
 * Inputs: Seller identity and conversation history.
 * Outputs: Public seller summary.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Fluent
import FluentSQL
import Foundation
import Vapor

struct AddSellerIdentity: AsyncMigration {
    // No default date. An upgrade cannot establish when an existing account was created.
    func prepare(on db: any Database) async throws {
        guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
        struct Column: Decodable { let name: String }
        // A partially upgraded database may already have one of the optional public fields.
        let columns = try await sql.raw("PRAGMA table_info(marketplace_users)").all(decoding: Column.self)
        for field in ["public_school", "public_graduation_year", "created_at"]
            where !columns.contains(where: { $0.name == field }) {
            try await db.schema(Account.schema)
                .field(.string(field), field == "created_at" ? .datetime : .string).update()
        }
    }

    func revert(on db: any Database) async throws {
        for field in ["created_at", "public_graduation_year", "public_school"] {
            try await db.schema(Account.schema).deleteField(.string(field)).update()
        }
    }
}

// Only this allowlist crosses the public boundary. No account or conversation identifiers.
struct SellerIdentity: Content {
    let verifiedKUEmail: Bool
    let joinedMonth: String?
    let school: String?
    let expectedGraduationYear: String?
    let responseRate: Double?
    let averageResponseSeconds: Double?
}

private func sellerIdentity(_ account: Account, on db: any Database) async throws -> SellerIdentity {
    guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
    let seller = try account.requireID()
    struct Stats: Decodable {
        let rate: Double?
        let seconds: Double?
    }
    // Migrated offers can have older timestamps than their sequence suggests.
    // Include each buyer-started thread once. AVG ignores unanswered threads.
    guard let stats = try await sql.raw("""
        WITH inquiries AS (
            SELECT c.id, first.created_at AS started, MIN(reply.created_at) AS replied
            FROM conversations c
            JOIN messages first ON first.sequence = (
                SELECT m.sequence FROM messages m WHERE m.conversation_id = c.id
                ORDER BY m.created_at, m.sequence LIMIT 1
            )
            LEFT JOIN messages reply ON reply.conversation_id = c.id
                AND reply.sender_id = c.seller_id AND reply.recipient_id = c.buyer_id
            WHERE c.seller_id = \(bind: seller)
                AND first.sender_id = c.buyer_id AND first.recipient_id = c.seller_id
            GROUP BY c.id, first.created_at
        )
        SELECT 100.0 * COUNT(replied) / NULLIF(COUNT(*), 0) AS rate,
               AVG(replied - started) AS seconds FROM inquiries
        """).first(decoding: Stats.self) else { throw Abort(.internalServerError) }
    return SellerIdentity(
        verifiedKUEmail: account.verified && validKUEmail(normalizedEmail(account.email)),
        joinedMonth: account.createdAt.map { String(ISO8601DateFormatter().string(from: $0).prefix(7)) },
        school: account.school, expectedGraduationYear: account.expectedGraduationYear,
        responseRate: stats.rate, averageResponseSeconds: stats.seconds
    )
}

func registerSellerIdentityRoutes(_ app: Application) {
    app.get("api", "v1", "me", "seller-identity") { req async throws -> SellerIdentity in
        let (account, _) = try await currentSession(req)
        return try await sellerIdentity(account, on: req.db)
    }
    app.get("api", "v1", "listings", ":id", "seller-identity") { req async throws -> SellerIdentity in
        let id = try req.parameters.require("id")
        return try await req.db.transaction { db in
            guard let listing = try await ListingRecord.query(on: db)
                .field(\.$ownerID)
                .filter(\.$listingID == id)
                .filter(\.$status == Catalog.Status.active.rawValue).first(),
                  let owner = UUID(uuidString: listing.ownerID),
                  let seller = try await Account.query(on: db)
                    .field(\.$id).field(\.$verified).field(\.$email).field(\.$createdAt)
                    .field(\.$school).field(\.$expectedGraduationYear)
                    .filter(\.$id == owner).filter(\.$suspendedAt == nil).first()
            else { throw Abort(.notFound) }
            return try await sellerIdentity(seller, on: db)
        }
    }
}
