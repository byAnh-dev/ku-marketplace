import Vapor

struct GoogleClaims: Decodable, Sendable {
    let iss: String
    let aud: String
    let exp: Double
    let sub: String
    let email: String
    let email_verified: Bool
    let hd: String?
    let name: String?
}

struct GoogleCodeExchange: Sendable {
    let exchange: @Sendable (Request, String) async throws -> GoogleClaims

    private struct TokenResponse: Decodable { let id_token: String }
    private struct TokenError: Decodable { let error: String }

    static let live = Self { req, code in
        guard let id = Environment.get("GOOGLE_WEB_CLIENT_ID"), !id.isEmpty,
              let secret = Environment.get("GOOGLE_WEB_CLIENT_SECRET"), !secret.isEmpty else {
            throw Abort(.serviceUnavailable, reason: "Google sign-in is not configured.")
        }
        let response: ClientResponse
        do {
            response = try await req.client.post("https://oauth2.googleapis.com/token") { outgoing in
                outgoing.timeout = .seconds(10)
                try outgoing.content.encode(["code": code, "client_id": id, "client_secret": secret,
                    "grant_type": "authorization_code", "redirect_uri": ""], as: .urlEncodedForm)
            }
        } catch {
            throw Abort(.serviceUnavailable, reason: "Could not reach Google. Please try again.")
        }
        if response.status == .badRequest,
           (try? response.content.decode(TokenError.self))?.error == "invalid_grant" {
            throw Abort(.unauthorized, reason: "Google sign-in expired. Please choose your Google account again.")
        }
        guard response.status == .ok,
              let token = try? response.content.decode(TokenResponse.self).id_token else {
            throw Abort(.badGateway, reason: "Google could not complete sign-in. Please try again.")
        }
        return try claimsFromTokenEndpoint(token, clientID: id)
    }

    // OIDC Core 3.1.3.7 permits TLS issuer authentication for ID tokens obtained
    // directly from the token endpoint. The mobile client can submit only a code.
    static func claimsFromTokenEndpoint(_ token: String, clientID: String) throws -> GoogleClaims {
        let parts = token.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, parts.allSatisfy({ !$0.isEmpty }) else { throw Abort(.unauthorized) }
        var payload = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        payload += String(repeating: "=", count: (4 - payload.utf8.count % 4) % 4)
        guard let data = Data(base64Encoded: payload),
              let claims = try? JSONDecoder().decode(GoogleClaims.self, from: data),
              ["https://accounts.google.com", "accounts.google.com"].contains(claims.iss),
              claims.aud == clientID, claims.exp > Date().timeIntervalSince1970,
              !claims.sub.isEmpty, claims.sub.utf8.count <= 255 else { throw Abort(.unauthorized) }
        return claims
    }
}

extension Application {
    private struct GoogleExchangeKey: StorageKey { typealias Value = GoogleCodeExchange }

    var googleCodeExchange: GoogleCodeExchange {
        get { storage[GoogleExchangeKey.self] ?? .live }
        set { storage[GoogleExchangeKey.self] = newValue }
    }
}
