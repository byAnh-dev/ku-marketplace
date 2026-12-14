/*
 * MessagingMembership.swift | KU Marketplace | EECS 581
 * Purpose: Authorize private threads and prepare messages for display.
 * Inputs: Authenticated request, conversation ID and stored message.
 * Outputs: Verified participant IDs and readable message data.
 * First tracked: 2026-11-22 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor, Fluent and MessageEncryption.
 */


import Fluent
import Vapor

func messagingActor(_ req: Request) throws -> UUID {
    let user = try req.auth.require(
        AuthenticatedUser.self
    )

    guard let id = UUID(uuidString: user.id),
          user.verified else {
        throw Abort(.unauthorized)
    }

    return id
}

func messagingParticipants(
    _ req: Request
) async throws -> (
    conversation: ConversationRecord,
    actor: UUID,
    peer: UUID
) {
    let actor = try messagingActor(req)

    guard let id = req.parameters.get(
        "id",
        as: UUID.self
    ) else {
        throw Abort(.notFound)
    }

    let conversation = try await memberConversation(
        id,
        actor: actor,
        on: req.db
    )

    // Resolve the recipient from the stored thread so the caller cannot redirect a message.
    let peer = actor == conversation.buyerID
        ? conversation.sellerID
        : conversation.buyerID

    return (conversation, actor, peer)
}

func memberConversation(
    _ id: UUID,
    actor: UUID,
    on db: any Database
) async throws -> ConversationRecord {

    // Use the same response for missing and unrelated threads to keep membership private.
    guard let conversation = try await ConversationRecord.find(
        id,
        on: db
    ),
    actor == conversation.buyerID ||
    actor == conversation.sellerID
    else {
        throw Abort(
            .notFound,
            reason: "Conversation unavailable."
        )
    }

    return conversation
}

struct MessageView: Content {
    var offer: OfferView?
    let sequence: Int
    let clientMessageId: UUID
    let senderId: UUID
    let recipientId: UUID
    let senderDisplayName: String
    let body: String
    let createdAt: String

    init(
        _ message: MessageRecord,
        senderName: String
    ) throws {
        sequence = try message.requireID()
        clientMessageId = message.clientMessageID
        senderId = message.senderID
        recipientId = message.recipientID
        senderDisplayName = senderName

        // Decrypt at the response boundary so database records retain the encrypted body.
        body = try MessageEncryption.decrypt(
            message.body
        )

        createdAt = message.createdAt.ISO8601Format()
    }
}
