/*
 * MessagingHistory.swift | KU Marketplace | EECS 581
 * Purpose: Read threads with current peer names, portraits and permissions.
 * Inputs: Authenticated participant and pagination cursor.
 * Outputs: Inbox summaries and private message pages.
 * First tracked: 2026-11-22 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Fluent
import FluentSQL
import Vapor

private struct InboxConversation: Content {
    let id: UUID
    let listingId: String
    let listingTitle: String
    let listingStatus: String
    let peerDisplayName: String
    let peerAvatarURL: String?
    let isBuyer: Bool
    var latestMessage: String?
    let latestAt: Date?
    let priceCents: Int
    let thumbnail: String?
    let blockedByMe: Bool
    let canMessage: Bool
}

private struct HistoryQuery: Decodable {
    let before: Int?
    let after: Int?
    let limit: Int?
}

private struct HistoryPage: Content {
    let items: [MessageView]
    let offers: [OfferView]
    let peerDisplayName: String
    let peerAvatarURL: String?
    let hasOlder: Bool
    let hasNewer: Bool
    let blockedByMe: Bool
    let canMessage: Bool
    let listingStatus: String
}

private struct HistoryMetadata: Decodable {
    let peerDisplayName: String
    let peerAvatarURL: String?
    let oldest: Int?
    let newest: Int?
}

func registerMessagingHistory(_ secured: RoutesBuilder) {

    // Private inbox: only conversations involving the actor.
    secured.get("conversations") {
        req async throws -> [InboxConversation] in

        let actor = try messagingActor(req)

        guard let sql = req.db as? any SQLDatabase else {
            throw Abort(.internalServerError)
        }

        // Resolve the opposite participant for each thread. The two block
        // joins distinguish the viewer's own choice from read-only access.
        var inbox = try await sql.raw("""
            SELECT c.id,
                   c.listing_id AS listingId,
                   l.title AS listingTitle,
                   l.status AS listingStatus,
                   peer.display_name AS peerDisplayName,
                   peer.avatar_url AS peerAvatarURL,
                   latest.body AS latestMessage,
                   latest.created_at AS latestAt,
                   l.price_cents AS priceCents,
                   json_extract(l.photo_urls, '$[0]') AS thumbnail,
                   (c.buyer_id = \(bind: actor)) AS isBuyer,
                   (outgoing.blocker_id IS NOT NULL) AS blockedByMe,
                   (
                       l.status IN ('active', 'reserved')
                       AND outgoing.blocker_id IS NULL
                       AND incoming.blocker_id IS NULL
                   ) AS canMessage
            FROM conversations c
            JOIN listings l
                ON l.listing_id = c.listing_id
            JOIN marketplace_users peer
                ON peer.id = CASE
                    WHEN c.buyer_id = \(bind: actor)
                    THEN c.seller_id
                    ELSE c.buyer_id
                END
            LEFT JOIN user_blocks outgoing
                ON outgoing.blocker_id = \(bind: actor)
                AND outgoing.blocked_id = peer.id
            LEFT JOIN user_blocks incoming
                ON incoming.blocker_id = peer.id
                AND incoming.blocked_id = \(bind: actor)
            LEFT JOIN messages latest
                ON latest.sequence = (
                    SELECT MAX(sequence)
                    FROM messages
                    WHERE conversation_id = c.id
                )
            WHERE c.buyer_id = \(bind: actor)
               OR c.seller_id = \(bind: actor)
            ORDER BY latest.sequence DESC, c.id
            """).all(decoding: InboxConversation.self)

        for index in inbox.indices {
            if let stored = inbox[index].latestMessage {
                inbox[index].latestMessage =
                    try MessageEncryption.decrypt(stored)
            }
        }

        return inbox
    }

    // Private chronological message history.
    secured.get(
        "conversations",
        ":id",
        "messages"
    ) { req async throws -> HistoryPage in

        let (conversation, actor, peer) =
            try await messagingParticipants(req)

        let id = try conversation.requireID()
        let query = try req.query.decode(HistoryQuery.self)

        guard query.before == nil || query.after == nil,
              query.before.map({ $0 > 0 }) ?? true,
              query.after.map({ $0 >= 0 }) ?? true,
              (query.limit ?? 30) > 0 else {
            throw Abort(
                .badRequest,
                reason: "Use one valid message cursor and a positive page size."
            )
        }

        let limit = min(query.limit ?? 30, 50)

        return try await req.db.transaction {
            db -> HistoryPage in

            guard let sql = db as? any SQLDatabase else {
                throw Abort(.internalServerError)
            }

            let request = MessageRecord.query(on: db)
                .join(
                    Account.self,
                    on: \MessageRecord.$senderID == \Account.$id
                )
                .filter(\.$conversationID == id)

            if let before = query.before {
                request.filter(\.$id < before)
            }

            if let after = query.after {
                request.filter(\.$id > after)
            }

            var messages = try await request
                .sort(
                    \.$id,
                    query.after == nil ? .descending : .ascending
                )
                .range(0..<limit)
                .all()

            // Fetch older messages newest first for the limit, then render the page in reading order.
            if query.after == nil {
                messages.reverse()
            }

            // Empty polls still need the current profile when a peer changes or removes their photo.
            guard let metadata = try await sql.raw("""
                SELECT
                    display_name AS peerDisplayName,
                    avatar_url AS peerAvatarURL,
                    (
                        SELECT MIN(sequence)
                        FROM messages
                        WHERE conversation_id = \(bind: id)
                    ) AS oldest,
                    (
                        SELECT MAX(sequence)
                        FROM messages
                        WHERE conversation_id = \(bind: id)
                    ) AS newest
                FROM marketplace_users
                WHERE id = \(bind: peer)
                """).first(decoding: HistoryMetadata.self),

                let listing = try await ListingRecord
                    .query(on: db)
                    .filter(
                        \.$listingID == conversation.listingID
                    )
                    .first()
            else {
                throw Abort(.notFound)
            }

            let blocks = try await blockState(
                actor: actor,
                peer: peer,
                on: db
            )

            // A poll may contain no new messages even though another buyer won.
            // Return the current decisions separately so loaded cards can update.
            let rows = try await OfferRecord.query(on: db)
                .filter(\.$conversationID == id).sort(\.$messageSequence, .ascending).all()
            let offers = try rows.map {
                try OfferView(offer: $0, listingTitle: listing.title, counterparty: metadata.peerDisplayName, viewer: actor)
            }
            // Attach price cards by the server-assigned sequence so plain chat text cannot impersonate an offer.
            let bySequence = Dictionary(uniqueKeysWithValues: zip(rows.map(\.messageSequence), offers))
            let items = try messages.map { row in
                var item = try MessageView(row, senderName: row.joined(Account.self).displayName)
                item.offer = bySequence[item.sequence]
                return item
            }

            let hasOlder = items.first.map {
                (metadata.oldest ?? $0.sequence) < $0.sequence
            } ?? (
                query.after != nil &&
                metadata.oldest != nil
            )

            let hasNewer = items.last.map {
                (metadata.newest ?? $0.sequence) > $0.sequence
            } ?? (
                query.before != nil &&
                metadata.newest != nil
            )

            return HistoryPage(
                items: items,
                offers: offers,
                peerDisplayName: metadata.peerDisplayName,
                peerAvatarURL: metadata.peerAvatarURL,
                hasOlder: hasOlder,
                hasNewer: hasNewer,
                blockedByMe: blocks.blockedByMe,
                canMessage: blocks.canMessage &&
                    ["active", "reserved"].contains(listing.status),
                listingStatus: listing.status
            )
        }
    }
}
