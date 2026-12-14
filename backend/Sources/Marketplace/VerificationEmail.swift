/*
 * VerificationEmail.swift | KU Marketplace | EECS 581
 * Purpose: Prepare verification messages and select the delivery method.
 * Inputs: Recipient, verification token and delivery settings.
 * Outputs: Email request or development preview.
 * First tracked: 2026-11-22 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Vapor and the configured email provider.
 */

import Vapor

/// Resend accepts both formats in one request. Keep the one-time URL unchanged in plain text.
struct VerificationEmail: Content {
    let from: String
    let to: [String]
    let subject: String
    let text: String
    let html: String

    init(from: String, recipient: String, link: String) {
        self.from = from
        to = [recipient]
        subject = "Verify your KU Marketplace email"
        let minutes = Int(VerificationTokens.lifetime / 60)
        text = """
        Welcome to KU Marketplace!

        Open this one-time link within \(minutes) minutes to verify your KU email:
        \(link)

        Then return to the app to log in. If you didn't create this account, you can ignore this email.
        """
        let url = link.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        html = """
        <!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>\(subject)</title>
        </head>
        <body style="margin:0;padding:0;background:#f1f5fb;">
          <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">Your one-time link expires in \(minutes) minutes.</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f1f5fb">
            <tr><td align="center" style="padding:32px 12px;">
              <!--[if mso]><table role="presentation" width="536"><tr><td><![endif]-->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff"
                     style="max-width:536px;table-layout:fixed;border:1px solid #dfe6f0;border-radius:18px;">
                <tr><td style="padding:24px 26px;border-bottom:1px solid #e2e6ec;font:700 20px Arial,sans-serif;color:#17202c;">
                  <span style="color:#0051ba;">KU</span> Marketplace
                </td></tr>
                <tr><td style="padding:30px 26px 26px;font:16px/25px Arial,sans-serif;color:#39475b;">
                  <h1 style="margin:0 0 12px;font:700 28px/34px Arial,sans-serif;color:#17202c;">Welcome, Jayhawk!</h1>
                  <p style="margin:0 0 24px;">Verify your KU email to start buying and selling with other students on campus.</p>
                  <table role="presentation" cellpadding="0" cellspacing="0">
                    <tr><td bgcolor="#0051ba" style="border-radius:10px;mso-padding-alt:14px 24px;">
                      <a href="\(url)" style="display:inline-block;padding:14px 24px;font:700 16px/22px Arial,sans-serif;color:#ffffff;text-decoration:none;">Verify my email</a>
                    </td></tr>
                  </table>
                  <p style="margin:20px 0 0;font-size:15px;line-height:23px;">This link works once and expires in <strong>\(minutes) minutes</strong>. After verifying, return to the app to log in.</p>
                  <p style="margin:24px 0 6px;font-size:14px;line-height:21px;">If the button doesn't work, copy this link into your browser.</p>
                  <a href="\(url)" style="font:14px/21px Arial,sans-serif;color:#0051ba;word-break:break-all;overflow-wrap:anywhere;">\(url)</a>
                </td></tr>
                <tr><td style="padding:18px 26px;border-top:1px solid #e2e6ec;font:14px/21px Arial,sans-serif;color:#556276;">
                  If you didn't create this account, you can ignore this email.
                </td></tr>
              </table>
              <!--[if mso]></td></tr></table><![endif]-->
            </td></tr>
          </table>
        </body>
        </html>
        """
    }
}

/// The external delivery boundary can be replaced in tests; tokens and SQLite stay real.
struct VerificationEmailSender: Sendable {
    let send: @Sendable (Request, String, String) async throws -> Void

    init(_ send: @escaping @Sendable (Request, String, String) async throws -> Void) {
        self.send = send
    }

    static let live = VerificationEmailSender { req, email, token in
        let base = Environment.get("PUBLIC_API_URL") ?? "http://localhost:8080"
        guard var components = URLComponents(string: base + "/api/v1/auth/verify") else {
            throw Abort(.internalServerError)
        }
        components.queryItems = [URLQueryItem(name: "token", value: token)]
        guard let link = components.url?.absoluteString else { throw Abort(.internalServerError) }
        if Environment.get("DEV_EMAIL_VERIFICATION") == "true" {
            // Only the isolated signup demo mounts this directory, outside the API's public files.
            if Environment.get("DEV_EMAIL_PREVIEW") == "true" {
                let mail = VerificationEmail(from: "demo@example.invalid", recipient: email, link: link)
                try Data(mail.html.utf8).write(to: URL(fileURLWithPath: "/demo-mail/index.html"), options: .atomic)
                return
            }
            req.logger.warning("DEVELOPMENT verification link for \(email): \(link)")
            return
        }
        guard let key = Environment.get("RESEND_API_KEY"),
              let sender = Environment.get("VERIFICATION_FROM_EMAIL"),
              !key.isEmpty, !sender.isEmpty else {
            throw Abort(.serviceUnavailable, reason: "Email verification is not configured.")
        }
        do {
            let response = try await req.client.post(URI(string: "https://api.resend.com/emails")) { outgoing in
                outgoing.timeout = .seconds(10)
                outgoing.headers.bearerAuthorization = BearerAuthorization(token: key)
                outgoing.headers.contentType = .json
                try outgoing.content.encode(VerificationEmail(from: sender, recipient: email, link: link))
            }
            guard response.status == .ok || response.status == .created || response.status == .accepted else {
                req.logger.error("Verification email provider rejected request (HTTP \(response.status.code))")
                throw Abort(.serviceUnavailable)
            }
        } catch {
            throw Abort(.serviceUnavailable, reason: "Verification email could not be delivered. Please try again later.")
        }
    }
}

extension Application {
    private struct VerificationEmailKey: StorageKey { typealias Value = VerificationEmailSender }

    var verificationEmailSender: VerificationEmailSender {
        get { storage[VerificationEmailKey.self] ?? .live }
        set { storage[VerificationEmailKey.self] = newValue }
    }

    var canSendVerificationEmail: Bool {
        storage[VerificationEmailKey.self] != nil || Environment.get("DEV_EMAIL_VERIFICATION") == "true" ||
            (!(Environment.get("RESEND_API_KEY") ?? "").isEmpty && !(Environment.get("VERIFICATION_FROM_EMAIL") ?? "").isEmpty)
    }
}
