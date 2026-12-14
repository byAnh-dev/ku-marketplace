/*
 * ListingDraft.swift | KU Marketplace | EECS 581
 * Purpose: Validate publish and edit requests before persistence.
 * Inputs: Submitted listing fields and existing values.
 * Outputs: Normalized draft or field errors.
 * First tracked: 2026-11-08 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and Fluent.
 */

import Foundation
import Vapor

/// Publish payload. Every field is optional here so a missing value becomes a
/// field error (`422`) instead of a decode failure (`400`). Seller identity and
/// the listing id are never accepted from the client.
struct CreateListingBody: Content {
    let title: String?
    let description: String?
    let priceCents: Int?
    let category: String?
    let condition: String?
    let pickupArea: String?
    var originalPriceCents: Int? = nil
    var featureTags: [String]? = nil
    var clearsOriginalPrice = false

    private enum CodingKeys: String, CodingKey {
        case title, description, priceCents, category, condition, pickupArea, originalPriceCents, featureTags
    }
}

extension CreateListingBody {
    // Older clients omit both keys. Only an explicit null or empty tag list removes a value.
    init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        title = try fields.decodeIfPresent(String.self, forKey: .title)
        description = try fields.decodeIfPresent(String.self, forKey: .description)
        priceCents = try fields.decodeIfPresent(Int.self, forKey: .priceCents)
        category = try fields.decodeIfPresent(String.self, forKey: .category)
        condition = try fields.decodeIfPresent(String.self, forKey: .condition)
        pickupArea = try fields.decodeIfPresent(String.self, forKey: .pickupArea)
        originalPriceCents = try fields.decodeIfPresent(Int.self, forKey: .originalPriceCents)
        clearsOriginalPrice = fields.contains(.originalPriceCents) && originalPriceCents == nil
        featureTags = try fields.decodeIfPresent([String].self, forKey: .featureTags)
        if fields.contains(.featureTags), featureTags == nil { featureTags = [] }
    }
}

/// Field-level failures, rendered by the route as `422` with a field map so the
/// form can highlight inputs instead of showing one generic message.
struct ListingFieldErrors: Error {
    let fields: [String: String]
}

struct FieldErrorBody: Content {
    let message: String
    let fieldErrors: [String: String]
}

/// A publish payload that passed validation, with text trimmed and the
/// condition normalized to its canonical label.
struct ListingDraft {
    let title, description, category, condition, pickupArea: String
    let priceCents: Int
    let originalPriceCents: Int?
    let clearsOriginalPrice: Bool
    let featureTags: [String]?

    /// Lowest and highest accepted price, in cents ($0.01 to $100,000.00).
    static let priceRange = 1...10_000_000
    static let conditions = ["New", "Like new", "Good", "Fair", "Poor"]

    init(_ body: CreateListingBody) throws(ListingFieldErrors) {
        var fields: [String: String] = [:]
        let trimmed = { (value: String?) in value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }

        let title = trimmed(body.title)
        if title.isEmpty { fields["title"] = "Title is required." }
        else if title.count > 120 { fields["title"] = "Title must be 120 characters or fewer." }

        let description = trimmed(body.description)
        if description.isEmpty { fields["description"] = "Description is required." }
        else if description.count > 2000 { fields["description"] = "Description must be 2000 characters or fewer." }

        let category = trimmed(body.category)
        if category.isEmpty { fields["category"] = "Category is required." }
        else if category.count > 50 { fields["category"] = "Category must be 50 characters or fewer." }

        let condition = Self.conditions.first { $0.lowercased() == trimmed(body.condition).lowercased() }
        if condition == nil {
            fields["condition"] = "Condition must be one of: \(Self.conditions.joined(separator: ", "))."
        }

        let priceCents = body.priceCents
        if priceCents == nil { fields["priceCents"] = "Price is required." }
        else if !Self.priceRange.contains(priceCents ?? 0) {
            fields["priceCents"] = "Price must be between $0.01 and $100,000.00."
        }

        if let original = body.originalPriceCents {
            if !Self.priceRange.contains(original) {
                fields["originalPriceCents"] = "Original price must be between $0.01 and $100,000.00."
            } else if let priceCents, original < priceCents {
                fields["originalPriceCents"] = "Original price must be at least the asking price."
            }
        }

        var tags: [String] = []
        var seen: Set<String> = []
        for value in body.featureTags ?? [] {
            let tag = trimmed(value)
            guard !tag.isEmpty else { continue }
            guard tag.count <= 32, !tag.contains(where: \.isNewline) else {
                fields["featureTags"] = "Use one line and up to 32 characters per tag."
                break
            }
            if seen.insert(tag.lowercased()).inserted { tags.append(tag) }
            if tags.count > 6 {
                fields["featureTags"] = "Use up to 6 feature tags."
                break
            }
        }

        let pickupArea = PickupLocations.canonical(trimmed(body.pickupArea))
        if pickupArea == nil {
            fields["pickupArea"] = "Pickup must be one of the approved public locations."
        }

        guard fields.isEmpty, let condition, let priceCents, let pickupArea else {
            throw ListingFieldErrors(fields: fields)
        }

        self.title = title
        self.description = description
        self.category = category
        self.condition = condition
        self.priceCents = priceCents
        self.originalPriceCents = body.originalPriceCents
        self.clearsOriginalPrice = body.clearsOriginalPrice
        self.featureTags = body.featureTags == nil ? nil : tags
        self.pickupArea = pickupArea
    }
}
