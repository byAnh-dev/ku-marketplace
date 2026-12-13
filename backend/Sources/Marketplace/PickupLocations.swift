/// Requirement 24: pickup points are chosen from an approved list, never typed
/// as free text, so a listing cannot publish a home address or room number.
enum PickupLocations {
    static let arranged = "To be arranged"

    /// Public, well-known KU meeting points. Order is the order the apps show.
    static let approved = [
        arranged,
        "Watson Library",
        "Anschutz Library",
        "Kansas Union",
        "Wescoe Beach",
        "Daisy Hill",
        "Budig Hall",
        "Strong Hall",
        "Stauffer-Flint Hall",
        "Ambler Student Recreation Center",
    ]

    /// Case-insensitive lookup that returns the canonical label, or nil when the
    /// value is not on the list. Blank is treated as "To be arranged" so older
    /// listings and clients that omit the field stay valid.
    static func canonical(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return arranged }
        return approved.first { $0.lowercased() == trimmed.lowercased() }
    }
}
