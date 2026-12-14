/*
 * OfferMessaging.swift | KU Marketplace | EECS 581
 * Purpose: Attach price proposals to private chat history and migrate earlier offers.
 * Inputs: Conversation participants, offer details and legacy rows.
 * Outputs: Encrypted notes, linked messages and offer integrity constraints.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Fluent, FluentSQL, Vapor and MessageEncryption.
 */

import Fluent
import FluentSQL
import Vapor

// All callers hold the same writer transaction for the message and offer.
// Only the server links a message sequence to an offer, never the message text.
func postOffer(in thread: ConversationRecord, from proposer: UUID, amount: Int, note: String?,
               counter: Bool, on db: any Database, id: UUID = UUID(), created: Date = Date(),
               status: String = "pending", decided: Date? = nil) async throws -> OfferRecord {
    let offer = OfferRecord()
    offer.id = id
    offer.listingID = thread.listingID
    offer.buyerID = thread.buyerID
    offer.sellerID = thread.sellerID
    offer.conversationID = try thread.requireID()
    offer.proposerID = proposer
    offer.isCounter = counter
    offer.amountCents = amount
    offer.note = try note.map(MessageEncryption.encrypt)
    offer.createdAt = created
    offer.status = status
    offer.decidedAt = decided
    let label = counter ? "Counteroffer" : "Offer"
    let message = try await offerMessage("\(label) · \(offer.price)", offer: offer, from: proposer,
                                         date: created, historical: status != "pending", on: db)
    offer.messageSequence = try message.requireID()
    try await offer.create(on: db)
    return offer
}

extension OfferRecord {
    var price: String { String(format: "$%d.%02d", amountCents / 100, amountCents % 100) }
}

@discardableResult
func offerMessage(_ text: String, offer: OfferRecord, from actor: UUID, date: Date = Date(),
                  historical: Bool = false, on db: any Database) async throws -> MessageRecord {
    let message = MessageRecord(conversationID: offer.conversationID, senderID: actor,
                                recipientID: actor == offer.buyerID ? offer.sellerID : offer.buyerID,
                                clientMessageID: UUID(), body: try MessageEncryption.encrypt(text), createdAt: date)
    // Replaying a completed negotiation during migration must not add an unread alert.
    if historical { message.readAt = date }
    try await message.create(on: db)
    return message
}

func offerThread(listing: String, buyer: UUID, seller: UUID, on db: any Database) async throws -> ConversationRecord {
    // Reuse a thread only when the listing and both participants match.
    if let existing = try await ConversationRecord.query(on: db)
        .filter(\.$listingID == listing).filter(\.$buyerID == buyer).filter(\.$sellerID == seller).first() {
        return existing
    }
    let thread = ConversationRecord(listingID: listing, buyerID: buyer, sellerID: seller)
    try await thread.create(on: db)
    return thread
}

struct LinkOffersToMessages: AsyncMigration {
    private struct Legacy: Decodable {
        let id, buyer, seller: UUID
        let listing, status: String
        let amount: Int
        let note: String?
        let created: Date
        let decided: Date?
    }

    func prepare(on db: any Database) async throws {
        try await db.transaction { db in
            guard let sql = db as? any SQLDatabase else { throw Abort(.internalServerError) }
            // SQLite requires rebuilding the table to remove the old all-status unique key.
            try await sql.raw("ALTER TABLE offers RENAME TO prior_offers").run()
            try await sql.raw("""
                CREATE TABLE offers (
                    id BLOB PRIMARY KEY NOT NULL,
                    listing_id TEXT NOT NULL REFERENCES listings(listing_id),
                    buyer_id BLOB NOT NULL, seller_id BLOB NOT NULL,
                    amount_cents INTEGER NOT NULL, note TEXT, status TEXT NOT NULL,
                    created_at REAL NOT NULL, decided_at REAL,
                    conversation_id BLOB NOT NULL REFERENCES conversations(id),
                    message_sequence INTEGER UNIQUE NOT NULL REFERENCES messages(sequence),
                    proposer_id BLOB NOT NULL, is_counter INTEGER NOT NULL,
                    CHECK (proposer_id = buyer_id OR proposer_id = seller_id)
                )
                """).run()
            try await sql.raw("""
                CREATE UNIQUE INDEX one_pending_offer ON offers(listing_id, buyer_id) WHERE status = 'pending'
                """).run()
            // The partial unique index allows past decisions to coexist with a single live bid.
            // The next two indexes serve chronological reads and the per-proposer quota.
            try await sql.raw("CREATE INDEX offer_history ON offers(conversation_id, message_sequence)").run()
            try await sql.raw("CREATE INDEX offer_quota ON offers(proposer_id, created_at)").run()
            // Also cover manual reservations, sales, deletion, and moderator removals.
            try await sql.raw("""
                CREATE TRIGGER close_pending_offers AFTER UPDATE OF status ON listings
                WHEN NEW.status <> 'active'
                BEGIN
                    UPDATE offers SET status = 'closed', decided_at = CAST(strftime('%s','now') AS REAL)
                    WHERE listing_id = NEW.listing_id AND status = 'pending';
                END
                """).run()
            try await sql.raw("""
                CREATE TRIGGER close_blocked_offers AFTER INSERT ON user_blocks
                BEGIN
                    UPDATE offers SET status = 'closed', decided_at = CAST(strftime('%s','now') AS REAL)
                    WHERE status = 'pending' AND (
                        (seller_id = NEW.blocker_id AND buyer_id = NEW.blocked_id) OR
                        (buyer_id = NEW.blocker_id AND seller_id = NEW.blocked_id)
                    );
                END
                """).run()
            // Apply the block and listing rules to preexisting rows as well as future writes.
            // Replay in a stable order so equal timestamps produce deterministic message sequences.
            let old = try await sql.raw("""
                SELECT o.id, o.buyer_id AS buyer, o.seller_id AS seller, o.listing_id AS listing,
                       o.amount_cents AS amount, o.note, o.created_at AS created, o.decided_at AS decided,
                       CASE WHEN o.status = 'pending' AND (l.status <> 'active' OR EXISTS (
                           SELECT 1 FROM user_blocks b
                           WHERE (b.blocker_id = o.buyer_id AND b.blocked_id = o.seller_id)
                              OR (b.blocker_id = o.seller_id AND b.blocked_id = o.buyer_id)
                       )) THEN 'closed'
                            ELSE o.status END AS status
                FROM prior_offers o LEFT JOIN listings l ON l.listing_id = o.listing_id
                ORDER BY o.created_at, o.id
                """).all(decoding: Legacy.self)
            for row in old {
                let thread = try await offerThread(listing: row.listing, buyer: row.buyer, seller: row.seller, on: db)
                _ = try await postOffer(in: thread, from: row.buyer, amount: row.amount, note: row.note,
                                        counter: false, on: db, id: row.id, created: row.created,
                                        status: row.status, decided: row.decided)
            }
            try await sql.raw("DROP TABLE prior_offers").run()
        }
    }

    func revert(on db: any Database) async throws {
        // The old schema cannot represent repeated decisions or seller counteroffers.
        guard try await OfferRecord.query(on: db).count() == 0,
              let sql = db as? any SQLDatabase else {
            throw Abort(.conflict, reason: "Restore a pre-migration backup to roll back offer history.")
        }
        try await sql.raw("DROP TRIGGER close_blocked_offers").run()
        try await sql.raw("DROP TRIGGER close_pending_offers").run()
        try await db.schema("offers").delete()
        try await CreateOffers().prepare(on: db)
    }
}
