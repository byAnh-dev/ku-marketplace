import Fluent
import Vapor

final class GoogleIdentity: Model, @unchecked Sendable {
    static let schema = "google_identities"
    @ID(custom: "subject", generatedBy: .user) var id: String?
    @Field(key: "account_id") var accountID: UUID

    init() {}
    init(subject: String, accountID: UUID) {
        self.id = subject
        self.accountID = accountID
    }
}

struct CreateGoogleIdentities: AsyncMigration {
    func prepare(on db: any Database) async throws {
        try await db.schema(GoogleIdentity.schema)
            .field("subject", .string, .identifier(auto: false))
            .field("account_id", .uuid, .required, .references(Account.schema, "id", onDelete: .cascade))
            .unique(on: "account_id").create()
    }
    func revert(on db: any Database) async throws { try await db.schema(GoogleIdentity.schema).delete() }
}

private func googleClaims(_ req: Request) async throws -> GoogleClaims {
    struct Body: Content { let code: String }
    let code = try req.content.decode(Body.self).code
    guard !code.isEmpty, code.utf8.count <= 4096 else {
        throw Abort(.badRequest, reason: "Missing or invalid Google authorization code.")
    }
    let claims = try await req.application.googleCodeExchange.exchange(req, code)
    guard claims.email_verified else { throw Abort(.forbidden, reason: "Use a Google account with a verified email.") }
    return claims
}

private let linkConflict = "A Google account is already linked. Use the original sign-in method."

func registerGoogleAuthRoutes(_ app: Application) {
    let google = app.grouped("api", "v1", "auth", "google")
    google.post { req async throws -> LoginResponse in
        let claims = try await googleClaims(req)
        do {
            return try await req.db.transaction { db in
                if let identity = try await GoogleIdentity.find(claims.sub, on: db) {
                    guard let user = try await Account.find(identity.accountID, on: db), user.verified else {
                        throw Abort(.forbidden, reason: "Verify your KU marketplace account before signing in.")
                    }
                    return try await issueSession(for: user, on: db)
                }
                let email = normalizedEmail(claims.email)
                guard claims.hd?.lowercased() == "ku.edu", validKUEmail(email) else {
                    throw Abort(.forbidden, reason: "First sign in with a verified KU marketplace account, then choose Link Google account.")
                }
                guard try await Account.query(on: db).filter(\.$email == email).first() == nil else {
                    throw Abort(.conflict, reason: "Sign in to your existing marketplace account and choose Link Google account.")
                }
                let name = claims.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let user = Account(displayName: name.count >= 2 ? String(name.prefix(80)) : String(email.prefix(while: { $0 != "@" })),
                                   email: email, passwordHash: "")
                user.verified = true
                try await user.create(on: db)
                try await GoogleIdentity(subject: claims.sub, accountID: user.requireID()).create(on: db)
                return try await issueSession(for: user, on: db)
            }
        } catch let error as any DatabaseError where error.isConstraintFailure {
            throw Abort(.conflict, reason: "The account changed during sign-in. Please sign in again.")
        }
    }
    google.post("link") { req async throws -> PublicUser in
        let (user, _) = try await currentSession(req)
        let claims = try await googleClaims(req)
        let userID = try user.requireID()
        if let identity = try await GoogleIdentity.find(claims.sub, on: req.db) {
            guard identity.accountID == userID else { throw Abort(.conflict, reason: linkConflict) }
        } else {
            do {
                try await GoogleIdentity(subject: claims.sub, accountID: userID).create(on: req.db)
            } catch let error as any DatabaseError where error.isConstraintFailure {
                throw Abort(.conflict, reason: linkConflict)
            }
        }
        return try PublicUser(user, googleLinked: true)
    }
}
