/*
 * BlockRoutes.swift | KU Marketplace | EECS 581
 * Purpose: Manage outgoing blocks without exposing incoming blocks.
 * Inputs: Verified actor, conversation or blocked account ID.
 * Outputs: Block list, updated permissions or empty success response.
 * First tracked: 2026-11-22 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Fluent
import FluentSQL
import Vapor

private struct BlockedAccount: Content {
    let id: UUID
    let displayName: String
}

func registerBlockRoutes(_ secured: RoutesBuilder) {
    // R37 lists outgoing blocks only. Neither email addresses nor the
    // other person's block state belong in this response.
    let accounts = secured.grouped("me", "blocks")
    accounts.get { req async throws -> [BlockedAccount] in
        let actor = try messagingActor(req)
        guard let sql = req.db as? any SQLDatabase else { throw Abort(.internalServerError) }
        return try await sql.raw("""
            SELECT u.id, u.display_name AS displayName
            FROM user_blocks b JOIN marketplace_users u ON u.id = b.blocked_id
            WHERE b.blocker_id = \(bind: actor)
            ORDER BY u.display_name COLLATE NOCASE, u.id
            """).all(decoding: BlockedAccount.self)
    }
    accounts.delete(":peer") { req async throws -> HTTPStatus in
        let actor = try messagingActor(req)
        guard let peer = req.parameters.get("peer", as: UUID.self) else { throw Abort(.notFound) }
        // Retry safely after a dropped response. This deletes only actor → peer.
        _ = try await setUserBlock(false, actor: actor, peer: peer, on: req.db)
        return .noContent
    }

    let block = secured.grouped("conversations", ":id", "block")
    block.put { req async throws -> BlockState in
        let participants = try await messagingParticipants(req)
        return try await setUserBlock(true, actor: participants.actor, peer: participants.peer, on: req.db)
    }
    block.delete { req async throws -> BlockState in
        let participants = try await messagingParticipants(req)
        return try await setUserBlock(false, actor: participants.actor, peer: participants.peer, on: req.db)
    }
}
