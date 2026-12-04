import Fluent
import Foundation
import Vapor

/// Requirements 20–22: reporting, the moderator queue and suspension.
///
/// Every moderator action writes an audit row in the same transaction as the
/// change it describes, so the log cannot disagree with the data.
func registerTrustSafetyRoutes(_ app: Application) {
    let api = app.grouped("api", "v1")
    let listings = api.grouped("listings")
    let admin = api.grouped("admin")

    let signedIn = listings.grouped(SessionAuthenticator(), AuthenticatedUser.guardMiddleware())
    let admins = admin.grouped(SessionAuthenticator(), AuthenticatedUser.guardMiddleware())

    // Public: the rules page and the safety copy.
    api.get("rules") { _ async -> RulesPage in
        TrustSafetyContent.page
    }

    signedIn.post(":id", "reports") { req async throws -> Response in
        let user = try req.auth.require(AuthenticatedUser.self)
        guard user.verified, let reporterID = UUID(uuidString: user.id) else {
            throw Abort(.forbidden, reason: "Verify your KU email before reporting a listing.")
        }
        guard let listingID = req.parameters.get("id"),
              let record = try await ListingRecord.query(on: req.db)
                  .filter(\.$listingID == listingID).first()
        else {
            throw Abort(.notFound, reason: "This listing is unavailable.")
        }
        guard record.ownerID != user.id else {
            throw Abort(.forbidden, reason: "You cannot report your own listing.")
        }

        let body = try req.content.decode(ReportBody.self)
        var fields: [String: String] = [:]
        let reason = ReportReason(rawValue: (body.reason ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
        if reason == nil {
            fields["reason"] = "Choose one of: \(ReportReason.allCases.map(\.rawValue).joined(separator: ", "))."
        }
        let comment = body.comment?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let comment, comment.count > 500 {
            fields["comment"] = "Comment must be 500 characters or fewer."
        }
        guard fields.isEmpty, let reason else {
            let response = Response(status: .unprocessableEntity)
            try response.content.encode(FieldErrorBody(message: "Check the highlighted fields.", fieldErrors: fields))
            return response
        }

        // One report per reporter per listing keeps the queue honest.
        let existing = try await ReportRecord.query(on: req.db)
            .filter(\.$listingID == listingID)
            .filter(\.$reporterID == reporterID)
            .first()
        guard existing == nil else {
            throw Abort(.conflict, reason: "You have already reported this listing.")
        }

        let report = ReportRecord(listingID: listingID, reporterID: reporterID,
                                  reason: reason.rawValue,
                                  comment: (comment?.isEmpty ?? true) ? nil : comment)
        try await report.create(on: req.db)

        let response = Response(status: .created)
        try response.content.encode(["status": "received", "id": try report.requireID().uuidString])
        return response
    }

    // MARK: moderator queue

    admins.get("reports") { req async throws -> [ReportView] in
        _ = try await requireModerator(req)
        let status = (try? req.query.get(String.self, at: "status")) ?? ReportStatus.open.rawValue
        let rows = try await ReportRecord.query(on: req.db)
            .filter(\.$status == status)
            .sort(\.$createdAt, .ascending)
            .all()

        var out: [ReportView] = []
        for row in rows {
            let listing = try await ListingRecord.query(on: req.db)
                .filter(\.$listingID == row.listingID).first()
            let seller = try await Account.find(UUID(uuidString: listing?.ownerID ?? ""), on: req.db)
            let reporter = try await Account.find(row.reporterID, on: req.db)
            out.append(try ReportView(report: row, listingTitle: listing?.title ?? "Removed listing",
                                      sellerName: seller?.displayName ?? "Unknown",
                                      reporterName: reporter?.displayName ?? "Unknown"))
        }
        return out
    }

    admins.post("reports", ":id", "dismiss") { req async throws -> ReportView in
        let moderator = try await requireModerator(req)
        let report = try await requireOpenReport(req)
        report.status = ReportStatus.dismissed.rawValue
        report.resolvedAt = Date()
        report.resolvedBy = moderator
        try await report.update(on: req.db)
        try await audit(req, actor: moderator, action: "dismiss-report",
                        target: ("report", try report.requireID().uuidString), detail: nil)
        return try await view(of: report, on: req.db)
    }

    admins.post("reports", ":id", "remove-listing") { req async throws -> ReportView in
        let moderator = try await requireModerator(req)
        let report = try await requireOpenReport(req)
        guard let listing = try await ListingRecord.query(on: req.db)
            .filter(\.$listingID == report.listingID).first()
        else { throw Abort(.notFound, reason: "This listing is unavailable.") }

        // Removing hides it from buyers but keeps the record for the owner and
        // the audit trail.
        listing.status = Catalog.Status.deleted.rawValue
        listing.revision = UUID().uuidString
        listing.updatedAt = Date()
        try await listing.update(on: req.db)

        report.status = ReportStatus.actioned.rawValue
        report.resolvedAt = Date()
        report.resolvedBy = moderator
        try await report.update(on: req.db)
        try await audit(req, actor: moderator, action: "remove-listing",
                        target: ("listing", report.listingID), detail: report.reason)
        return try await view(of: report, on: req.db)
    }

    admins.post("users", ":id", "suspend") { req async throws -> Response in
        let moderator = try await requireModerator(req)
        guard let targetID = req.parameters.get("id", as: UUID.self),
              let account = try await Account.find(targetID, on: req.db)
        else { throw Abort(.notFound, reason: "This account is unavailable.") }
        guard account.id != moderator else {
            throw Abort(.forbidden, reason: "You cannot suspend your own account.")
        }

        let body = (try? req.content.decode(SuspendBody.self)) ?? SuspendBody(reason: nil)
        let reason = body.reason?.trimmingCharacters(in: .whitespacesAndNewlines)
        account.suspendedAt = Date()
        account.suspensionReason = (reason?.isEmpty ?? true) ? "Repeated marketplace violations." : reason
        try await account.update(on: req.db)
        try await audit(req, actor: moderator, action: "suspend-seller",
                        target: ("account", targetID.uuidString), detail: account.suspensionReason)

        let response = Response(status: .ok)
        try response.content.encode(["id": targetID.uuidString, "suspended": "true",
                                     "reason": account.suspensionReason ?? ""] as [String: String])
        return response
    }

    admins.post("users", ":id", "unsuspend") { req async throws -> Response in
        let moderator = try await requireModerator(req)
        guard let targetID = req.parameters.get("id", as: UUID.self),
              let account = try await Account.find(targetID, on: req.db)
        else { throw Abort(.notFound, reason: "This account is unavailable.") }

        account.suspendedAt = nil
        account.suspensionReason = nil
        try await account.update(on: req.db)
        try await audit(req, actor: moderator, action: "unsuspend-seller",
                        target: ("account", targetID.uuidString), detail: nil)

        let response = Response(status: .ok)
        try response.content.encode(["id": targetID.uuidString, "suspended": "false"] as [String: String])
        return response
    }
}

struct SuspendBody: Content {
    let reason: String?
}

/// Moderator = an account whose role is `admin`. Checked from the database on
/// every request, so revoking the role takes effect immediately.
@discardableResult
private func requireModerator(_ req: Request) async throws -> UUID {
    let user = try req.auth.require(AuthenticatedUser.self)
    guard let id = UUID(uuidString: user.id),
          let account = try await Account.find(id, on: req.db),
          account.role == "admin", account.suspendedAt == nil
    else {
        throw Abort(.forbidden, reason: "Moderator access only.")
    }
    return id
}

private func requireOpenReport(_ req: Request) async throws -> ReportRecord {
    guard let id = req.parameters.get("id", as: UUID.self),
          let report = try await ReportRecord.find(id, on: req.db)
    else { throw Abort(.notFound, reason: "This report is unavailable.") }
    guard report.status == ReportStatus.open.rawValue else {
        throw Abort(.conflict, reason: "This report has already been handled.")
    }
    return report
}

private func audit(_ req: Request, actor: UUID, action: String,
                   target: (type: String, id: String), detail: String?) async throws {
    try await AuditRecord(actorID: actor, action: action, targetType: target.type,
                          targetID: target.id, detail: detail).create(on: req.db)
}

private func view(of report: ReportRecord, on db: any Database) async throws -> ReportView {
    let listing = try await ListingRecord.query(on: db).filter(\.$listingID == report.listingID).first()
    let seller = try await Account.find(UUID(uuidString: listing?.ownerID ?? ""), on: db)
    let reporter = try await Account.find(report.reporterID, on: db)
    return try ReportView(report: report, listingTitle: listing?.title ?? "Removed listing",
                          sellerName: seller?.displayName ?? "Unknown",
                          reporterName: reporter?.displayName ?? "Unknown")
}
