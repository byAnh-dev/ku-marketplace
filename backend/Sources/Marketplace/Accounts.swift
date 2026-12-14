/*
 * Accounts.swift | KU Marketplace | EECS 581
 * Purpose: Model accounts and credentials, separating private fields from listing data.
 * Inputs: Account rows and verification state.
 * Outputs: Owner profiles and session responses.
 * First tracked: 2026-11-08 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Fluent
import Vapor

final class Account: Model, @unchecked Sendable {
    // Keep the existing table name so renaming the Swift model preserves data.
    static let schema = "marketplace_users"
    @ID(key: .id) var id: UUID?
    @Field(key: "display_name") var displayName: String
    @OptionalField(key: "default_pickup") var defaultPickup: String?
    @OptionalField(key: "avatar_url") var avatarURL: String?
    @OptionalField(key: "needs_profile_setup") var needsProfileSetup: Bool?
    @OptionalField(key: "gender") var gender: String?
    @OptionalField(key: "class_year") var classYear: String?
    @OptionalField(key: "major") var major: String?
    @OptionalField(key: "public_school") var school: String?
    @OptionalField(key: "public_graduation_year") var expectedGraduationYear: String?
    @Timestamp(key: "created_at", on: .create) var createdAt: Date?
    @Field(key: "email") var email: String
    @Field(key: "password_hash") var passwordHash: String
    @Field(key: "verified") var verified: Bool
    /// "admin" unlocks the moderator queue; nil means a normal student account.
    @OptionalField(key: "role") var role: String?
    @OptionalField(key: "suspended_at") var suspendedAt: Date?
    @OptionalField(key: "suspension_reason") var suspensionReason: String?

    init() {}
    init(displayName: String, email: String, passwordHash: String) {
        self.id = UUID()
        self.displayName = displayName
        self.email = email
        self.passwordHash = passwordHash
        self.verified = false
    }
}

final class AuthCredential: Model, @unchecked Sendable {
    static let schema = "auth_credentials"
    @ID(key: .id) var id: UUID?
    @Field(key: "user_id") var userID: UUID
    @Field(key: "token_hash") var tokenHash: String
    @Field(key: "kind") var kind: String
    @Field(key: "expires_at") var expiresAt: Date
    @Field(key: "used") var used: Bool

    init() {}
    init(userID: UUID, tokenHash: String, kind: String, expiresAt: Date) {
        self.id = UUID()
        self.userID = userID
        self.tokenHash = tokenHash
        self.kind = kind
        self.expiresAt = expiresAt
        self.used = false
    }
}

// Fluent records this migration's type name. Keep it stable for existing databases.
struct CreateMarketplaceUsers: AsyncMigration {
    func prepare(on db: any Database) async throws {
        try await db.schema(Account.schema)
            .id()
            .field("display_name", .string, .required)
            .field("email", .string, .required)
            .unique(on: "email")
            .field("password_hash", .string, .required)
            .field("verified", .bool, .required)
            .create()
        try await db.schema(AuthCredential.schema)
            .id()
            .field("user_id", .uuid, .required, .references(Account.schema, "id", onDelete: .cascade))
            .field("token_hash", .string, .required)
            .unique(on: "token_hash")
            .field("kind", .string, .required)
            .field("expires_at", .datetime, .required)
            .field("used", .bool, .required)
            .create()
    }
    func revert(on db: any Database) async throws {
        try await db.schema(AuthCredential.schema).delete()
        try await db.schema(Account.schema).delete()
    }
}

struct RegisterBody: Content {
    let displayName: String
    let email: String
    let password: String
    let passwordConfirmation: String
}
struct LoginBody: Content { let email: String; let password: String }
struct RegistrationResponse: Content { let message: String }
struct LoginResponse: Content { let token: String; let user: PublicUser }
struct PublicUser: Content {
    let id: UUID
    let displayName: String
    let avatarURL: String?
    let defaultPickup: String?
    let needsProfileSetup: Bool
    // Returned only to the account owner. Listing responses use their own projection.
    let gender: String?
    let classYear: String?
    let major: String?
    let school: String?
    let expectedGraduationYear: String?
    let email: String
    let verified: Bool
    let googleLinked: Bool
    init(_ user: Account, googleLinked: Bool) throws {
        self.id = try user.requireID()
        self.displayName = user.displayName
        self.defaultPickup = user.defaultPickup
        self.avatarURL = user.avatarURL
        self.needsProfileSetup = user.needsProfileSetup ?? false
        self.gender = user.gender
        self.classYear = user.classYear
        self.major = user.major
        self.school = user.school
        self.expectedGraduationYear = user.expectedGraduationYear
        self.email = user.email
        self.verified = user.verified
        self.googleLinked = googleLinked
    }
}
