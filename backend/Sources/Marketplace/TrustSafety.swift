/*
 * TrustSafety.swift | KU Marketplace | EECS 581
 * Purpose: Define reporting, moderation and marketplace policy data.
 * Inputs: Report fields, moderator actions and rules content.
 * Outputs: Database records and public policy responses.
 * First tracked: 2026-12-04 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Fluent and Vapor.
 */

import Fluent
import Foundation
import Vapor

/// Requirements 20–22: a listing can be reported once per reporter, moderators
/// work a queue, and every moderator action is written to an audit trail.
final class ReportRecord: Model, @unchecked Sendable {
    static let schema = "reports"

    @ID(key: .id) var id: UUID?
    @Field(key: "listing_id") var listingID: String
    @Field(key: "reporter_id") var reporterID: UUID
    @Field(key: "reason") var reason: String
    @OptionalField(key: "comment") var comment: String?
    @Field(key: "status") var status: String
    @Field(key: "created_at") var createdAt: Date
    @OptionalField(key: "resolved_at") var resolvedAt: Date?
    @OptionalField(key: "resolved_by") var resolvedBy: UUID?

    init() {}

    init(listingID: String, reporterID: UUID, reason: String, comment: String?) {
        self.id = UUID()
        self.listingID = listingID
        self.reporterID = reporterID
        self.reason = reason
        self.comment = comment
        self.status = ReportStatus.open.rawValue
        self.createdAt = Date()
    }
}

enum ReportStatus: String, Sendable {
    case open, dismissed, actioned
}

final class AuditRecord: Model, @unchecked Sendable {
    static let schema = "moderation_audit"

    @ID(key: .id) var id: UUID?
    @Field(key: "actor_id") var actorID: UUID
    @Field(key: "action") var action: String
    @Field(key: "target_type") var targetType: String
    @Field(key: "target_id") var targetID: String
    @OptionalField(key: "detail") var detail: String?
    @Field(key: "created_at") var createdAt: Date

    init() {}

    init(actorID: UUID, action: String, targetType: String, targetID: String, detail: String?) {
        self.id = UUID()
        self.actorID = actorID
        self.action = action
        self.targetType = targetType
        self.targetID = targetID
        self.detail = detail
        self.createdAt = Date()
    }
}

struct CreateReports: AsyncMigration {
    func prepare(on db: any Database) async throws {
        try await db.schema(ReportRecord.schema)
            .id()
            .field("listing_id", .string, .required)
            .field("reporter_id", .uuid, .required)
            .field("reason", .string, .required)
            .field("comment", .string)
            .field("status", .string, .required)
            .field("created_at", .datetime, .required)
            .field("resolved_at", .datetime)
            .field("resolved_by", .uuid)
            // One report per reporter per listing. Declared here because SQLite
            // cannot add columns or constraints to an existing table.
            .unique(on: "listing_id", "reporter_id")
            .create()

        try await db.schema(AuditRecord.schema)
            .id()
            .field("actor_id", .uuid, .required)
            .field("action", .string, .required)
            .field("target_type", .string, .required)
            .field("target_id", .string, .required)
            .field("detail", .string)
            .field("created_at", .datetime, .required)
            .create()
    }

    func revert(on db: any Database) async throws {
        try await db.schema(AuditRecord.schema).delete()
        try await db.schema(ReportRecord.schema).delete()
    }
}

/// Adds moderator state to existing accounts. Nullable so no backfill is needed:
/// nil role means student, nil suspension means active.
struct AddAccountModeration: AsyncMigration {
    func prepare(on db: any Database) async throws {
        // SQLite takes one ADD COLUMN per ALTER TABLE, so these stay separate.
        try await db.schema(Account.schema).field("role", .string).update()
        try await db.schema(Account.schema).field("suspended_at", .datetime).update()
        try await db.schema(Account.schema).field("suspension_reason", .string).update()
    }

    func revert(on db: any Database) async throws {
        try await db.schema(Account.schema)
            .deleteField("role")
            .deleteField("suspended_at")
            .deleteField("suspension_reason")
            .update()
    }
}

enum ReportReason: String, CaseIterable, Sendable {
    case prohibitedItem = "prohibited-item"
    case scamOrFraud = "scam-or-fraud"
    case harassment = "harassment"
    case spam = "spam"
    case other

    var label: String {
        switch self {
        case .prohibitedItem: "Prohibited item"
        case .scamOrFraud: "Scam or fraud"
        case .harassment: "Harassment"
        case .spam: "Spam"
        case .other: "Something else"
        }
    }
}

struct ReportBody: Content {
    let reason: String?
    let comment: String?
}

struct ReportView: Content {
    let id: String
    let listingID: String
    let listingTitle: String
    let sellerName: String
    let reporterName: String
    let reason: String
    let comment: String?
    let status: String
    let createdAt: String

    init(report: ReportRecord, listingTitle: String, sellerName: String, reporterName: String) throws {
        self.id = try report.requireID().uuidString
        self.listingID = report.listingID
        self.listingTitle = listingTitle
        self.sellerName = sellerName
        self.reporterName = reporterName
        self.reason = report.reason
        self.comment = report.comment
        self.status = report.status
        self.createdAt = report.createdAt.ISO8601Format()
    }
}

/// Requirement 34: the rules page and the safety copy the app shows. Kept on the
/// server so the wording can change without shipping a build.
struct RulesPage: Content {
    struct Section: Content {
        let title: String
        let items: [String]
    }

    struct Moderator: Content {
        let role: String
        let actions: [String]
    }

    let lastUpdated: String
    /// Payments never run through the app; this line appears on details and Make Offer.
    let paymentDisclaimer: String
    let meetingSafety: [String]
    let sections: [Section]
}

enum TrustSafetyContent {
    static let lastUpdated = "2026-12-13"

    static let paymentDisclaimer = """
    Students pay each other outside the app. KU Marketplace does not handle payments, \
    hold funds or guarantee items. Meet in public on campus. Pay in person after inspecting the \
    item, and never send money, gift cards or crypto to someone you have not met.
    """

    static let meetingSafety = [
        "Meet in a busy, public campus location during daylight.",
        "Inspect the item before paying and confirm the price in person.",
        "Do not share your home address, room number or dorm details.",
        "Bring a friend for expensive items, and tell someone where you are going.",
    ]

    static let prohibited = [
        "Alcohol, tobacco, vaping products and other age-restricted goods.",
        "Weapons, ammunition, fireworks and anything designed to cause harm.",
        "Drugs, prescription medication and drug paraphernalia.",
        "Live animals, animal products and regulated wildlife items.",
        "Academic work offered as a service: essays, exam help, homework.",
        "Stolen goods, counterfeit items, KU property and someone else's ID.",
        "Adult content, gambling services and financial instruments.",
        "Recalled, unsafe or illegally modified electrical items.",
    ]

    static let conduct = [
        "Describe the item honestly, including damage, and use your own photos.",
        "Keep one listing per item and do not repost sold items as available.",
        "Respond to buyers politely, and mark an item reserved or sold when it is gone.",
        "Offers are between the buyer and the seller only; do not pressure or harass.",
        "Report anything suspicious instead of replying to it.",
    ]

    static let reporting = [
        "Use Report on the listing; choose the closest reason and add a short note.",
        "Reports go to moderators only. The seller is never told who reported them.",
        "Moderators may dismiss a report, remove the listing, or suspend the seller.",
        "You can report a listing once; repeated reports on the same listing are ignored.",
    ]

    static let moderatorActions = [
        "Dismiss a report that does not break the rules.",
        "Remove a listing that does, which hides it from every buyer and keeps it in the owner's history.",
        "Suspend a seller for repeated or serious violations; the suspension blocks their account until it is reversed.",
        "Every action is written to an audit log with the moderator, the target and the reason.",
    ]

    static var page: RulesPage {
        RulesPage(
            lastUpdated: lastUpdated,
            paymentDisclaimer: paymentDisclaimer,
            meetingSafety: meetingSafety,
            sections: [
                .init(title: "Prohibited items", items: prohibited),
                .init(title: "Buying and selling conduct", items: conduct),
                .init(title: "Reporting a listing", items: reporting),
                .init(title: "What moderators can do", items: moderatorActions),
            ]
        )
    }
}
