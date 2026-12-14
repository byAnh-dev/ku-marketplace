/*
 * Offers.swift | KU Marketplace | EECS 581
 * Purpose: Model an offer and validate the price and optional note.
 * Inputs: Proposer, listing price in cents, participant IDs and offer data.
 * Outputs: Validated proposal or field errors and a viewer-specific offer card.
 * First tracked: 2026-12-04 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Foundation, Fluent, Vapor and MessageEncryption.
 */

import Fluent
import Foundation
import Vapor

/// Requirement 27/28: a buyer offers an amount on an active listing and the
/// seller accepts, declines, or lets the buyer withdraw. Exactly one pending
/// offer per buyer per listing keeps the board unambiguous.
final class OfferRecord: Model, @unchecked Sendable {
    static let schema = "offers"

    @ID(key: .id) var id: UUID?
    @Field(key: "listing_id") var listingID: String
    @Field(key: "buyer_id") var buyerID: UUID
    @Field(key: "seller_id") var sellerID: UUID
    @Field(key: "amount_cents") var amountCents: Int
    @OptionalField(key: "note") var note: String?
    @Field(key: "status") var status: String
    @Field(key: "created_at") var createdAt: Date
    @OptionalField(key: "decided_at") var decidedAt: Date?

    init() {}

    @Field(key: "conversation_id") var conversationID: UUID
    @Field(key: "message_sequence") var messageSequence: Int
    @Field(key: "proposer_id") var proposerID: UUID
    @Field(key: "is_counter") var isCounter: Bool

    // The buyer and seller stay fixed even when the seller proposes the latest price.
    var responderID: UUID { proposerID == buyerID ? sellerID : buyerID }
}

enum OfferStatus: String, Sendable {
    case pending, accepted, declined, withdrawn, countered, closed
}

// Preserve the initial schema for upgrading older databases. LinkOffersToMessages
// replaces this constraint with uniqueness limited to pending offers.
struct CreateOffers: AsyncMigration {
    func prepare(on db: any Database) async throws {
        try await db.schema(OfferRecord.schema)
            .id()
            .field("listing_id", .string, .required)
            .field("buyer_id", .uuid, .required)
            .field("seller_id", .uuid, .required)
            .field("amount_cents", .int, .required)
            .field("note", .string)
            .field("status", .string, .required)
            .field("created_at", .datetime, .required)
            .field("decided_at", .datetime)
            // SQLite cannot add columns later, so the uniqueness rule lives in
            // the CREATE TABLE statement.
            .unique(on: "listing_id", "buyer_id", "status")
            .create()
    }

    func revert(on db: any Database) async throws {
        try await db.schema(OfferRecord.schema).delete()
    }
}

/// What the app renders in the offers list and on the listing details screen.
struct OfferView: Content {
    let id: String
    let conversationId: UUID
    let isMine: Bool
    let isCounter: Bool
    let listingID: String
    let listingTitle: String
    let amountCents: Int
    let note: String?
    let status: String
    let createdAt: String
    let decidedAt: String?
    /// Display name of the other party, from the viewer's perspective.
    let counterparty: String

    init(offer: OfferRecord, listingTitle: String, counterparty: String, viewer: UUID) throws {
        conversationId = offer.conversationID
        // The client uses this flag to choose between withdrawal and response actions.
        isMine = offer.proposerID == viewer
        isCounter = offer.isCounter
        self.id = try offer.requireID().uuidString
        self.listingID = offer.listingID
        self.listingTitle = listingTitle
        self.amountCents = offer.amountCents
        self.note = try offer.note.map(MessageEncryption.decrypt)
        self.status = offer.status
        self.createdAt = offer.createdAt.ISO8601Format()
        self.decidedAt = offer.decidedAt?.ISO8601Format()
        self.counterparty = counterparty
    }
}

struct MakeOfferBody: Content {
    let amountCents: Int?
    let note: String?
}

/// Notes are guidance, not a discussion: 500 characters is plenty and keeps the
/// board readable.
enum OfferRules {
    static let amountRange = 1...10_000_000
    static let noteLimit = 500
    static let perWindow = 5
    static let window: TimeInterval = 600
}

func validateOffer(_ body: MakeOfferBody, askingCents: Int) throws(ListingFieldErrors) -> (amount: Int, note: String?) {
    var fields: [String: String] = [:]

    let amount = body.amountCents ?? 0
    if body.amountCents == nil { fields["amountCents"] = "Enter an offer amount." }
    else if !OfferRules.amountRange.contains(amount) {
        fields["amountCents"] = "Offer must be between $0.01 and $100,000.00."
    } else if amount > askingCents {
        fields["amountCents"] = "Offer cannot be above the asking price."
    }

    // Normalize whitespace before checking length so blank notes are stored as absent.
    let note = body.note?.trimmingCharacters(in: .whitespacesAndNewlines)
    if let note, note.count > OfferRules.noteLimit {
        fields["note"] = "Note must be \(OfferRules.noteLimit) characters or fewer."
    }

    guard fields.isEmpty else { throw ListingFieldErrors(fields: fields) }
    return (amount, (note?.isEmpty ?? true) ? nil : note)
}
