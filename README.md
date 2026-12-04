# KU Marketplace

An iOS-first marketplace for University of Kansas students. This Team 19 starter has a Swift/Vapor HTTP API in `backend/` and an Expo/React Native TypeScript app in `frontend/`. Public browsing runs without credentials or cloud services. The catalog starts with two active sample items and one sold item.

## Sprint 3 · Requirement 25 · Save favorite listings

**3 story points · Priority 24.** Sign in and choose **Save** on another seller’s listing card or detail screen. Open **Saved listings** from your dashboard to return to the item. Sold, reserved and deleted items stay in this list with their status. Choose **Unsave** to remove an item.

Favorites belong to the signed-in account and persist across devices. To verify, save an item, sign out and sign back in. The item should appear once in **Saved listings**. Unsaving it should remove it and restore the **Save** action on its active listing card.

## Sprint 3 · Requirement 17 · Mobile-responsive layout

**8 story points · Priority 22.** As a student, I want to browse and manage marketplace items from my phone. This browser requirement depends on Requirement 16 and the Sprint 1 and Sprint 2 screens.

| Surface | Acceptance criteria |
| --- | --- |
| Marketplace and item details | Browse from 360 CSS pixels wide without horizontal scrolling. Search, filters, sort order, prices and full item details stay reachable. Listing photos fit their container and preserve their aspect ratio. |
| Dashboard, My Listings and listing forms | Signed-in students can reach Messages and My Listings from Dashboard. Navigation, prices, validation messages and actions fit narrow screens. Body text is readable at normal zoom. Buttons, links and form controls have at least 44 × 44 CSS pixels of touch area with space between them. |
| Messaging | Students can read a thread and reach both the message field and Send while the software keyboard is open. |

**Run the browser app.** From `frontend/`, run `npm ci` and `npm run build:web`. From the repository root, run `docker compose --profile web up --build` and open `http://localhost:8081`. The web server serves the exported app and forwards API and photo requests on the same origin. Set a base64-encoded 32-byte `PRIVATE_MESSAGE_KEY_BASE64` for messaging, as described in the backend README. The browser stores the session token for the current tab. Use the HTTPS site for phone testing, or forward the local port over USB on Android.

**Verify.** Use a disposable verified buyer and another test seller's active listing in Good condition with a unique title and at least one photo. From `frontend/`, install the test browsers with `npx playwright install chrome webkit`. Set `E2E_EMAIL`, `E2E_PASSWORD` and `E2E_LISTING` (the seller listing title), then run `npm run test:web`. `E2E_BASE_URL` defaults to `http://localhost:8081`. The suite uses the running API, publishes and cleans up a test listing in each case, and sends a real message to the test seller.

The browser suite exercises Chrome and WebKit at 360 and 375 px. It checks touch-target bounds, public and owner details, filtering, listing creation and editing navigation, and messaging with a reduced viewport. For Android Chrome, open the test site on a 375 CSS px test device, set `E2E_ANDROID_CDP` to its forwarded Chrome debugging endpoint and `E2E_BASE_URL` to the site, then run `npm run test:web -- --project="Android Chrome"`. On iPhone Safari, repeat browse → filter → details → Dashboard → My listings → Create listing → Message seller, open the real keyboard, and check that the composer and Send remain visible. Native app builds are outside Requirement 17.

**Verification record.** The workflow passed against the Swift API in Chrome and WebKit device emulation at 360 and 375 CSS px. Android Chrome 103 on a Pixel emulator also passed at 375 CSS px with the Android keyboard open. That device used a compatible Playwright 1.48 runner. An on-device iPhone Safari run is pending.

## Run locally

1. Install Docker Desktop with Linux containers (or Docker Engine with Compose) and Node.js 24 with npm. Start the Docker engine.
2. From the repo root, run `docker compose up --build`. The first Swift build downloads and compiles dependencies. Open <http://localhost:8080/health> and expect `{"status":"ok"}`. With a Swift 6.3 toolchain on macOS or Linux, install libvips (`brew install vips` or `apt install libvips-dev libheif-plugin-libde265` on Ubuntu 24.04) and run `swift run Marketplace serve --hostname 0.0.0.0` from `backend/`.
3. In a second terminal, run `cd frontend`, then `npm ci`. For an iOS simulator on the API machine, leave the API URL unset. For the standard Android emulator the default is `http://10.0.2.2:8080`.
4. On a **physical phone**, create `frontend/.env.local` with the line `EXPO_PUBLIC_API_URL=http://<computer-LAN-IP>:8080`. Use your computer's LAN IP address. Connect both devices to the same trusted network and check that the phone can open the health URL. Restart Metro after changing the URL. Never put secrets in an `EXPO_PUBLIC_*` variable.
5. Run `npm start` and scan the QR code with an Expo Go client compatible with SDK 58. On a Mac with Xcode and an installed iOS simulator, press **i**; for a local native build use `npx expo run:ios`. On Windows use a physical device or Android emulator. To stop the API, run `docker compose down`.

## Google sign-in on iOS and Android

New students can choose **Sign in with Google** with a KU-managed Google account and a verified `@ku.edu` address. Students who already have a marketplace account sign in with their password first, then choose **Link Google account** and confirm the address. This also works with a personal Google account after KU email verification. Linking keeps the student's listings, messages and account ID.

1. In one Google Cloud project, configure the Google Auth Platform consent screen for email and basic profile. If the project is in testing, add your test users. Create a **Web application** OAuth client for the API. The native server-code exchange uses an empty redirect URI.
2. Create an **iOS** OAuth client with bundle ID `com.team19.kumarketplace` and/or an **Android** client with package name `com.team19.kumarketplace` and the SHA-1 fingerprint of the certificate signing that build. Register the release signing fingerprint for release builds. [Google Sign-In setup for Expo](https://react-native-google-signin.github.io/docs/setting-up/expo)
3. In the repository root's ignored `.env`, set `GOOGLE_WEB_CLIENT_ID` and `GOOGLE_WEB_CLIENT_SECRET` to the web client's values. Run `docker compose up --build -d`. For a standalone Vapor process, export the same variables in its environment.
4. In `frontend/.env.local`, set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` to the same web client ID. For iOS, also set `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` to the iOS client ID. Set `EXPO_PUBLIC_API_URL` to your HTTPS API for real accounts. Keep the client secret exclusively on the backend.
5. Run `npm ci` in `frontend/`, then `npx expo run:ios` on macOS or `npx expo run:android` with the Android toolchain. Rebuild the native app after changing the iOS client ID so its callback scheme is registered. Expo Go supports the existing password flow. The Google button appears in configured native builds.

The app sends Google's one-time authorization code to `POST /api/v1/auth/google`. Vapor exchanges it directly with Google and returns a regular seven-day marketplace session. `POST /api/v1/auth/google/link` takes the same code and a verified marketplace bearer session. The database binds the Google subject to one marketplace account. Google tokens are discarded after exchange. [Google's server-side sign-in flow](https://developers.google.com/identity/sign-in/ios/offline-access)

## Try the starter

Open the marketplace, search for **DORM** (a word in the lamp description), open the lamp and return to your results. Clear search to restore all active items. Listings with no photos have a placeholder. Details load from the server when opened.

Choose **Student login / register** to create an account with a KU email address.
Open the email verification link within 30 minutes, then return to the app and
log in. Registration does not sign you in automatically. Email delivery needs
the provider configuration in [backend/README.md](backend/README.md). For local
fictional accounts, enable `DEV_EMAIL_VERIFICATION=true` on the backend and use
the link from its logs.

If the verification email is missing or its link has expired, enter your KU
email on the login screen and choose **Resend verification email**. Wait 60
seconds between attempts, including after registration. A successful resend
replaces older links with a new 30-minute link for the same account. Failed
delivery keeps the previous link usable until it expires.

The app stores only the session token in Expo SecureStore and checks it with
`GET /api/v1/auth/me` when it starts. Expired or revoked sessions return to the
login option. Temporary connection failures keep the token and show **Retry
session**; public browsing remains available. **Log out** revokes the session
on the server before removing it from the device. If logout cannot reach the
server, reconnect and retry. An already expired or revoked token can be removed
locally without another successful revocation.

After login, open **My listings**, then **Create listing**. Enter the details and
choose up to five optional photos. Preview or remove photos and tap a photo to
make it the cover before selecting **Publish listing**. You can publish with no
photos. If a selected photo is rejected, the form keeps your draft for correction.
Later, **Add or replace photos** replaces an active item's entire photo set.
JPEG, PNG and HEIC are accepted, up to 8 MiB and 20 megapixels each. HEIC becomes
JPEG for display. Open a sold item from **My listings** to see its owner-only details.

Use **Edit** to update an active listing. If your copy is stale, **Reload listing**
to fetch the current revision. **Mark Sold** keeps the item in My listings, and
**Delete** removes it. Both actions ask for confirmation.

Run `npm test` in `frontend/` for the client protocol and rendered component
tests. These run the real React components and account client with substituted
native controls, device storage and HTTP responses. They do not replace testing
SecureStore and interaction on an iOS or Android device.

| Route | Result |
| --- | --- |
| `GET /health` | Service health |
| `GET /api/v1/listings?q=dorm&page=1&per=20` | Active listings; optional case-insensitive title/description search with database-side pagination. `X-Page`, `X-Page-Size`, and `X-Has-More` describe the returned page. |
| `GET /api/v1/listings/desk-lamp` | One public listing, including integer price in USD cents, seller display name, general pickup area and ordered photo URLs |
| `POST /api/v1/listings` | Creates an active listing for the signed-in verified seller; `401` without a valid verified session, `422` with per-field errors |
| `POST /api/v1/listings/:id/photos` | Replaces an active owned listing's photos; bearer session and multipart `photos[]` required |
| `GET /api/v1/listings/bike` | 404 for sold item; missing IDs also return 404 |

With the API running, run `node tests/api-smoke.mjs` from the root. For a full Sprint 2 pass over the client contract, run `API_URL=http://localhost:8080 SMOKE_TOKEN=<verified account token> node tests/sprint2-smoke.mjs`; it publishes, uploads a photo, browses with filters and sort across pages, edits under `If-Match`, marks sold and cleans up, and skips with a message when no token is supplied. It publishes twice, so a fresh account avoids the five-per-ten-minutes quota. Set `API_URL` if using a different host or port. In `frontend/`, run `npm run typecheck` and `npx expo export --platform ios` to check the TypeScript and bundle. GitHub Actions runs these checks and the API smoke test when the repository is pushed. A bundle export does not replace a simulator test.

## Sprint scope and next steps

The `sprint-1` backend connects SQLite-backed account sessions to publishing
and My Listings. See [the backend integration contract](backend/README.md)
for response shapes, email configuration and frontend handoff. Accounts,
sessions, listings and ordered photo links persist in SQLite.

The [Sprint 1 requirements](https://docs.google.com/document/d/1-CAXYMrqLGVpVqagoc3pTq0-hFtWgDgeiopG4IKuBoI/edit) list eight stories. The [initial architecture](https://docs.google.com/document/d/1yfwpq67uj-kCq9D3l9fatBFhQF8GssEcRgc2EJTU-5M/edit) describes a larger plan. This repository uses React Native in place of SwiftUI and follows the explicit sprint list for search (R7).

| Requirements | Starter coverage / next work |
| --- | --- |
| R1–2: Browse and details | API and app wired to sample data; active-only feed, unavailable detail, gallery/placeholder, loading, empty and retry states. |
| R7: Search | Implemented against the sample catalog; preserve the query when returning from details. |
| R3–4: Accounts and sessions | Registration, verification instructions, password login, session restoration and logout connected in the app. SQLite-backed sessions authorize protected listing routes. Native tokens use SecureStore; real email requires provider configuration. |
| R5, R8: Publish and My Listings | Authenticated creation and My Listings screens connected to backend validation and owner-only reads. Listings, ownership, status and ordered photo links persist across backend restarts. |
| R6: Photo upload | Owner-authorized upload, image decoding, ordering and replacement connected in the app. Files use a persistent local Docker volume; the first image is primary. |

SQLite stores accounts, sessions and listings. The backend includes a Resend email adapter;
configure it as described in the backend README, or use development-only logged
verification links with fictional accounts. Uploaded files persist in the
`marketplace-uploads` Docker volume; listing records and photo links persist in
the `marketplace-data` volume. Preserve both volumes when recreating containers.
The HTTPS host remains deployment work. Before GTA handoff, deploy an HTTPS API, test the iOS
simulator build against it, and record the Xcode, simulator and toolchain
versions. Messaging, offers, favorites and moderation are outside this starter.

