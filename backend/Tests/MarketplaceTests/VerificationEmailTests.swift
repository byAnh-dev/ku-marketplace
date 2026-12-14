/*
 * VerificationEmailTests.swift | KU Marketplace | EECS 581
 * Purpose: Verify verification email formatting and delivery settings.
 * Inputs: Isolated test accounts and database fixtures.
 * Outputs: Pass or failure details for each test case.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Swift Testing and VaporTesting.
 */

@testable import Marketplace
import Foundation
import Testing

@Test func verificationEmailIncludesBothFormats() throws {
    let link = "https://example.org/api/v1/auth/verify?token=abc&test=1"
    let mail = VerificationEmail(from: "sender@example.org", recipient: "student@example.org", link: link)
    let payload = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(mail)) as? [String: Any])
    #expect(payload["from"] as? String == "sender@example.org")
    #expect(payload["to"] as? [String] == ["student@example.org"])
    let html = try #require(payload["html"] as? String)
    let text = try #require(payload["text"] as? String)
    #expect(text.contains(link))
    let escaped = "https://example.org/api/v1/auth/verify?token=abc&amp;test=1"
    #expect(html.components(separatedBy: "href=\"\(escaped)\"").count == 3)
    #expect(html.contains(">\(escaped)</a>"))
    #expect(!html.contains(link))
    let expiry = "\(Int(VerificationTokens.lifetime / 60)) minutes"
    #expect(text.contains(expiry))
    #expect(html.contains(expiry))
}
