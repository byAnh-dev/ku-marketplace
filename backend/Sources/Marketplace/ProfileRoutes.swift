/*
 * ProfileRoutes.swift | KU Marketplace | EECS 581
 * Purpose: Validate and save profile changes as one account update.
 * Inputs: Verified session and multipart form.
 * Outputs: Updated owner profile or validation error.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Fluent
import Foundation
import MultipartKit
import Vapor

private struct ProfileUpdate: Sendable {
    let name: String
    let gender: String?
    let classYear: String?
    let major: String?
    let school: String?
    let expectedGraduationYear: String?
    let defaultPickup: String?
    let avatarPreset: String?
    let avatar: File?
    let removeAvatar: Bool

    init(_ req: Request) throws {
        let invalidForm = Abort(.badRequest, reason: "Send a display name and at most one profile photo.")
        guard let type = req.headers.contentType, type.type == "multipart", type.subType == "form-data",
              let boundary = type.parameters["boundary"], (1...70).contains(boundary.utf8.count),
              let data = req.body.data else { throw invalidForm }
        let end = "\r\n--\(boundary)--"
        let bytes = data.readableBytesView
        guard bytes.suffix(end.utf8.count).elementsEqual(end.utf8)
                || bytes.suffix(end.utf8.count + 2).elementsEqual((end + "\r\n").utf8) else { throw invalidForm }

        // MultipartKit's Codable decoder overwrites repeated scalar keys. Check each
        // part before accepting a photo so a second avatar cannot silently win.
        let parser = MultipartParser(boundary: boundary)
        var fields: [String: ByteBuffer] = [:]
        var part = MultipartPart(body: ByteBuffer())
        var invalid = false
        parser.onHeader = { part.headers.replaceOrAdd(name: $0, value: $1) }
        parser.onBody = { chunk in part.body.writeBuffer(&chunk) }
        parser.onPartComplete = {
            defer { part = MultipartPart(body: ByteBuffer()) }
            guard let key = part.name,
                  ["displayName", "avatar", "removeAvatar", "gender", "classYear", "major",
                   "school", "expectedGraduationYear", "defaultPickup", "avatarPreset"].contains(key),
                  fields[key] == nil else {
                invalid = true
                return
            }
            fields[key] = part.body
        }
        do { try parser.execute(data) } catch { throw invalidForm }
        guard !invalid, part.headers.isEmpty, part.body.readableBytes == 0,
              let rawName = fields["displayName"],
              let text = String(bytes: rawName.readableBytesView, encoding: .utf8) else { throw invalidForm }
        name = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (2...80).contains(name.count) else {
            throw Abort(.badRequest, reason: "Enter a display name between 2 and 80 characters.")
        }
        // A missing part preserves an older client's saved value. Empty text clears it.
        func detail(_ key: String, limit: Int) throws -> String? {
            guard let bytes = fields[key] else { return nil }
            guard bytes.readableBytes <= 1024,
                  let text = String(bytes: bytes.readableBytesView, encoding: .utf8) else { throw invalidForm }
            let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard value.count <= limit, value.rangeOfCharacter(from: .controlCharacters) == nil else {
                throw Abort(.badRequest, reason: "Use one line of up to \(limit) characters for \(key).")
            }
            return value
        }
        gender = try detail("gender", limit: 64)
        major = try detail("major", limit: 100)
        school = try detail("school", limit: 100)
        expectedGraduationYear = try detail("expectedGraduationYear", limit: 4)
        if let year = expectedGraduationYear, !year.isEmpty {
            let currentYear = Calendar(identifier: .gregorian).component(.year, from: Date())
            guard year.utf8.count == 4, let value = Int(year), value >= currentYear else {
                throw Abort(.badRequest, reason: "Enter this year or a future year using four digits.")
            }
        }
        classYear = try detail("classYear", limit: 32)
        if let classYear, !["", "Freshman", "Sophomore", "Junior", "Senior", "Graduate", "Professional", "Other"].contains(classYear) {
            throw Abort(.badRequest, reason: "Choose a class year from the list.")
        }

        // R36 uses the publishing allowlist. Omitting the field preserves a
        // preference saved from another device. No listing is edited here.
        if let raw = try detail("defaultPickup", limit: 80) {
            guard let pickup = PickupLocations.canonical(raw) else {
                throw Abort(.badRequest, reason: "Choose an approved campus pickup location.")
            }
            defaultPickup = pickup
        } else {
            defaultPickup = nil
        }

        // R38 stores only recognized local icons. A request must choose exactly
        // one operation when changing a portrait, even on older clients.
        avatarPreset = try detail("avatarPreset", limit: 24)
        if let preset = avatarPreset {
            guard ["sunflower", "owl", "basketball", "books"].contains(preset),
                  fields["avatar"] == nil, fields["removeAvatar"] == nil else {
                throw Abort(.badRequest, reason: "Choose one built-in avatar or a photo.")
            }
        }
        // Only the decoded image bytes determine the stored file type and path.
        avatar = fields["avatar"].map { File(data: $0, filename: "avatar") }
        if let removal = fields["removeAvatar"] {
            guard removal.readableBytesView.elementsEqual("true".utf8), avatar == nil else {
                throw Abort(.badRequest, reason: "To remove your photo, send removeAvatar=true without a new photo.")
            }
            removeAvatar = true
        } else {
            removeAvatar = false
        }
    }
}

// The session chooses the account. Decode uploads before the database write,
// then clean up either the failed upload or the superseded portrait.
func registerProfileRoutes(_ app: Application) {
    let storage = PhotoStorage(publicDirectory: app.directory.publicDirectory)
    app.on(.POST, "api", "v1", "auth", "profile", body: .collect(maxSize: "6mb")) { req async throws -> PublicUser in
        let (account, _) = try await currentSession(req)
        let id = try account.requireID()
        let update = try ProfileUpdate(req)
        // PhotoStorage assigns a random generation per upload. Keep account IDs private.
        let key = "avatars"
        let uploaded: [String]
        do {
            uploaded = try await storage.prepareForPublish(update.avatar.map { [$0] } ?? [], listingID: key, on: req)
        } catch let error as ListingFieldErrors {
            throw Abort(.unprocessableEntity, reason: error.fields["photos"] ?? "Choose a valid profile photo.")
        }

        let saved: (profile: PublicUser, oldAvatar: String?)
        do {
            saved = try await req.db.transaction { db in
                // Acquire SQLite's write lock before reading the current avatar.
                // A concurrent edit may have replaced it while this upload ran.
                try await ListingRecord.query(on: db)
                    .filter(\.$ownerID == id.uuidString)
                    .set(\.$sellerDisplayName, to: update.name).update()
                guard let user = try await Account.find(id, on: db), user.verified else {
                    throw Abort(.unauthorized, reason: "Authentication required.")
                }
                guard user.suspendedAt == nil else { throw Abort(.forbidden, reason: "This account is suspended.") }
                let oldAvatar = user.avatarURL
                user.displayName = update.name
                if let pickup = update.defaultPickup { user.defaultPickup = pickup }
                if let preset = update.avatarPreset { user.avatarURL = "preset:" + preset }
                if let gender = update.gender { user.gender = gender.isEmpty ? nil : gender }
                if let year = update.classYear { user.classYear = year.isEmpty ? nil : year }
                if let major = update.major { user.major = major.isEmpty ? nil : major }
                if let school = update.school { user.school = school.isEmpty ? nil : school }
                if let year = update.expectedGraduationYear { user.expectedGraduationYear = year.isEmpty ? nil : year }
                user.needsProfileSetup = false
                if update.removeAvatar { user.avatarURL = nil }
                if let url = uploaded.first { user.avatarURL = url }
                try await user.update(on: db)
                return (try await publicProfile(user, on: db), oldAvatar)
            }
        } catch {
            await storage.discard(uploaded, listingID: key, on: req)
            throw error
        }
        if let previous = saved.oldAvatar, !previous.hasPrefix("preset:"), previous != saved.profile.avatarURL {
            await storage.discard([previous], listingID: key, on: req)
        }
        return saved.profile
    }
}
