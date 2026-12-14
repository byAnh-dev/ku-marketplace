# KU Marketplace · Final sprint release

December 13, 2026 · Branch `sprint-4` · Tested source `02cf6bc` · Tag `sprint-4-final`

## Planned and delivered work

The team delivered **51 of 51 points (100%)** across **15 stories** in the revised Sprint 4 plan. The original proposal covered R35–R38 for 11 points. During release review the team approved the 40 additional points for R39–R49. These estimates were recorded after implementation. Earlier sprint work is listed separately and receives no additional credit.

| Team-approved scope | Stories | Planned | Delivered |
| --- | ---: | ---: | ---: |
| Profile and account settings (R35–R38) | 4 | 11 | 11 |
| Student profiles, discovery and transactions (R39–R48) | 10 | 37 | 37 |
| Browse by campus pickup (R49) | 1 | 3 | 3 |
| **Revised Sprint 4 total** | **15** | **51** | **51** |

The estimates use the team's Agile reference stories. Two points cover a bounded change in an existing screen. Three cover persisting and validating a preference or adapting a query and its UI. Five cover a new workflow spanning several users or components. Each row includes its implementation, tests and documentation.

## Original proposal · 11 points

| ID | Story | Points | Acceptance check | Test evidence |
| --- | --- | ---: | --- | --- |
| R35 | Edit display name | 3 | Change a name once and see it on existing listings, new listings, chats and prior offers. Invalid edits leave the saved name intact. | [ProfileTests.swift](backend/Tests/MarketplaceTests/ProfileTests.swift) · [profile.test.cjs](frontend/tests/profile.test.cjs) |
| R36 | Default pickup | 2 | Save Watson Library, override one draft with Kansas Union and confirm the next draft still starts at Watson Library. | [ProfileTests.swift](backend/Tests/MarketplaceTests/ProfileTests.swift) · [profile.test.cjs](frontend/tests/profile.test.cjs) · [profile.spec.cjs](frontend/tests/browser/profile.spec.cjs) |
| R37 | Blocked accounts | 3 | Review outgoing blocks. Cancel or retry an unblock. A mutual block still prevents messages until both students remove it. | [ProfileTests.swift](backend/Tests/MarketplaceTests/ProfileTests.swift) · [profile.test.cjs](frontend/tests/profile.test.cjs) |
| R38 | Built-in avatars | 3 | Preview a preset, sign back in and see the same icon on listings and in chat. Reset to initials and rename the account. | [ProfileTests.swift](backend/Tests/MarketplaceTests/ProfileTests.swift) · [conversation-avatar.test.cjs](frontend/tests/conversation-avatar.test.cjs) · [profile.test.cjs](frontend/tests/profile.test.cjs) |

## Student profiles, discovery and transactions · 37 points

| ID | Story | Points | Acceptance check | Test evidence |
| --- | --- | ---: | --- | --- |
| R39 | Student onboarding | 3 | Complete or skip first-login setup. Keep major, class year and gender private while allowing students to publish or clear school and graduation year. | [profile.test.cjs](frontend/tests/profile.test.cjs) · [sellerIdentity.test.cjs](frontend/tests/sellerIdentity.test.cjs) · [SellerIdentityTests.swift](backend/Tests/MarketplaceTests/SellerIdentityTests.swift) |
| R40 | Profile photo uploads | 3 | Choose a personal photo, handle HEIC conversion, enforce the 5 MiB limit and preserve the previous portrait after a failed replacement. | [avatar-picker.test.cjs](frontend/tests/avatar-picker.test.cjs) · [ProfileTests.swift](backend/Tests/MarketplaceTests/ProfileTests.swift) |
| R41 | Seller response history | 3 | Show when the seller joined, the share of buyer inquiries answered and average first-reply time. Exclude seller-started threads and private details. | [SellerIdentityTests.swift](backend/Tests/MarketplaceTests/SellerIdentityTests.swift) · [sellerIdentity.test.cjs](frontend/tests/sellerIdentity.test.cjs) |
| R42 | Discounts and feature tags | 3 | Save a valid original price and up to six distinct tags. Show the discount and allow either field to be cleared without losing other edits. | [ListingExtrasTests.swift](backend/Tests/MarketplaceTests/ListingExtrasTests.swift) · [listing-extras-editor.test.cjs](frontend/tests/listing-extras-editor.test.cjs) · [listing-sharing.test.cjs](frontend/tests/listing-sharing.test.cjs) |
| R43 | Live Today | 3 | Find active listings posted on the current Lawrence calendar day. Respect daylight saving changes and filter before paging results. | [ListingExtrasTests.swift](backend/Tests/MarketplaceTests/ListingExtrasTests.swift) · [browse.test.cjs](frontend/tests/browse.test.cjs) |
| R44 | For You suggestions | 2 | Prioritize categories of saved items on the current results page. Preserve explicit sorting and leave keyword searches alone. | [browse.test.cjs](frontend/tests/browse.test.cjs) |
| R45 | Listing links and QR codes | 5 | Share a link or QR code. Reopen the exact item from the rendered code using the image picker. Reject links to unrelated sites. | [listing-sharing.test.cjs](frontend/tests/listing-sharing.test.cjs) · [discovery.spec.cjs](frontend/tests/browser/discovery.spec.cjs) |
| R46 | Counteroffers in chat | 5 | Reply with a new price in the same private thread. Retire the old proposal, let the other party accept and close competing offers. | [ui.test.cjs](frontend/tests/ui.test.cjs) · [OfferTests.swift](backend/Tests/MarketplaceTests/OfferTests.swift) · [offer-chat-smoke.mjs](tests/offer-chat-smoke.mjs) |
| R47 | Two-party pickup confirmation | 5 | Let each participant confirm an accepted deal once. Show who is waiting and prevent a relisted item from reactivating an old pickup. | [MeetupTests.swift](backend/Tests/MarketplaceTests/MeetupTests.swift) · [meetup.test.cjs](frontend/tests/meetup.test.cjs) |
| R48 | Verified buyer reviews | 5 | After both confirmations, allow one buyer rating and an optional comment. Display seller totals and recent reviews without exposing participant IDs. | [MeetupTests.swift](backend/Tests/MarketplaceTests/MeetupTests.swift) · [meetup.test.cjs](frontend/tests/meetup.test.cjs) |

## Browse by campus pickup · 3 points

| ID | Story | Points | Acceptance check | Test evidence |
| --- | --- | ---: | --- | --- |
| R49 | Browse by pickup location | 3 | Filter by a published campus location before pagination. Remove only the pickup filter while retaining keyword, price order and condition. | [ListingExtrasTests.swift](backend/Tests/MarketplaceTests/ListingExtrasTests.swift) · [browse.test.cjs](frontend/tests/browse.test.cjs) · [discovery.spec.cjs](frontend/tests/browser/discovery.spec.cjs) |

## What changed across sprints

Relative to GitHub `main` at `d2ff8a5` (Sprint 2), the tested revision changes 150 files. Relative to `sprint-3` at `7eeabc7`, it changes 129 files. Those comparisons overlap. Both baselines predate the integrated favorites branch and some local work. File and commit counts do not determine story points.

- **Earlier requirements.** R10 unread counts, R17 mobile layout, R24 seller pickup selection, R25 favorites and R27–R29 basic offers and reservations stay in their original sprints. The notification panel, visual redesign and integration fixes receive no additional points.
- **Distinct extensions.** R40 adds upload and image processing beyond R38 presets. R46 adds counteroffers beyond accepting or declining. R47 records a completed pickup, while R48 publishes optional feedback. R49 filters the buyer’s feed independently of R36, the seller’s private draft default.
- **Timing.** Counteroffers appear in `217a5ca` and `1d3e09c`. The local integration in `dd538d6` contains the other nine additional stories. The profile work continued in `5de4724`, and `387acf0` adds the pickup filter. This records when work appeared in the release history. Commit `69e3a5b` addresses R29 and R34 without adding points.
- **Excluded claims.** R30 email preferences and R33 deployed load testing have no completion credit here. The in-app inbox and local regression suite do not establish either result.

## Earlier sprint work in this build

The Sprint 3 requirements stack lists **52 planned points**. This inventory describes the release evidence and remaining gaps. It does not assign a delivered total for Sprint 3.

| Earlier scope | Evidence in the combined build | Limits or changes |
| --- | --- | --- |
| R17 · Mobile layout | [Profile](frontend/tests/browser/profile.spec.cjs) and [discovery](frontend/tests/browser/discovery.spec.cjs) flows at two widths | Emulation covers selected flows. Physical Safari remains unverified. |
| R20–22 · Reporting, moderation and rules | [API checks](backend/Tests/MarketplaceTests/TrustSafetyTests.swift) and [rules screen](frontend/src/RulesScreen.tsx) | Reporting and moderator endpoints exist. A complete administrator screen was not verified. |
| R24, R29 · Pickup and reservations | [Status tests](backend/Tests/MarketplaceTests/PickupAndStatusTests.swift) and [seller actions](frontend/src/OwnedListingCard.tsx) | Added a confirmation step before Reserve. Cancel sends no request and confirmation uses the current listing revision. |
| R25, R26 · Favorites and dashboard | [Saved listings](frontend/src/SavedListings.tsx) and [Seller Studio](frontend/src/MyListings.tsx) | Favorites are integrated. Saved items and seller inventory remain separate views, so the single-page dashboard requirement remains open. |
| R27, R28 · Offers and decisions | [Offer tests](backend/Tests/MarketplaceTests/OfferTests.swift) and [running API scenario](tests/offer-chat-smoke.mjs) | The implementation allows 500 characters per note, as documented in [PR #25](https://github.com/byAnh-dev/ku-marketplace/pull/25). The written Sprint 3 requirements specify 300. |
| R30, R33 · Email alerts and load testing | In-app alerts and local checks only | No evidence here of configurable email alerts or the required five-minute, 50-user deployed test. |
| R34 · Payment disclaimer | [Offer form](frontend/src/OfferSheet.tsx), [details](frontend/src/ListingDetail.tsx) and [rules](backend/Sources/Marketplace/TrustSafety.swift) | Clarified that students pay outside the app. The marketplace neither holds money nor guarantees items. |

## Code documentation

The release review checked the headers of all 86 Swift, TypeScript and JavaScript source and test files added or modified since `sprint-3`. Each identifies its purpose, inputs, outputs and dependencies. The documentation commit `02cf6bc` adds comments and spacing in 58 files without changing executable code.

- [Offer routes](backend/Sources/Marketplace/OfferRoutes.swift) explain how counteroffers switch roles and how the server closes competing bids. [Offer migration](backend/Sources/Marketplace/OfferMessaging.swift) covers the SQLite indexes, triggers and conversion of legacy rows.
- [Pickup and review queries](backend/Sources/Marketplace/Meetups.swift) explain how confirmations survive retries and why an unrated pickup counts toward completed deals.
- [Seller forms](frontend/src/MyListings.tsx) distinguish omitted fields from cleared values. [Listing details](frontend/src/ListingDetail.tsx) explain how the app finds a buyer’s existing conversation.

## Reproduce the checks

Run commands from the repository root unless indicated. See the [setup guide](README.md#run-locally) and [API configuration](backend/README.md) for prerequisites.

| Check | Command | Local result |
| --- | --- | --- |
| Swift API and storage | `docker build --target test ./backend` | 99 tests passed in 23 suites using Swift 6.3.3 in Docker with cached dependencies. |
| Running API | `node tests/api-smoke.mjs` and `node tests/auth-smoke.mjs` | Both passed against a fresh, seeded local API. Set `API_URL` if the API uses a different port. |
| Frontend, from `frontend/` | `npm ci`, `npm run typecheck`, `npm test` | TypeScript passed and 114 tests passed, including the local HTTP timeout test. |
| Exports, from `frontend/` | `npm run build:web` and `npx expo export --platform ios --output-dir dist-ios` | Both bundles exported. |
| Chrome, from `frontend/` after the web export | `npm run test:web -- discovery.spec.cjs profile.spec.cjs --project=Chrome-360 --project=Chrome-375` | Four checks passed across both widths using local fixtures. The QR check captures the displayed code and decodes it through the file picker. The profile test reduces viewport height to 340 px to simulate the keyboard. |

The three-account [offer and chat scenario](tests/offer-chat-smoke.mjs) also passed against a disposable API. It checks privacy, unread receipts, competing offers, counteroffers, stale decisions, withdrawal and sold history. Use a temporary Docker API with development email verification enabled and a test message key. Set `API_URL` to its loopback address and `SMOKE_CONTAINER` to its container name before running `node tests/offer-chat-smoke.mjs`. This creates test accounts and listings.

Swift, TypeScript, frontend, browser and export checks passed on `02cf6bc`. The three API smoke scenarios passed on `69e3a5b` before the comment-only changes. The browser tests use the exported app. The Swift tests use real database transactions and separate authenticated sessions. Physical phone keyboard behavior, an installed iOS build and public hosting were outside this local verification run.

## Two-account walkthrough

1. Sign in as a seller. Publish a lamp for pickup at Kansas Union. From another account, make an offer and open the conversation.
2. In the seller’s **Profile → Edit Profile**, try a blank name and check the validation message. Cancel. Reopen the editor, set a valid name, select **Owl**, choose **Watson Library** and save.
3. Refresh the buyer’s listing details and conversation. Check the new name and owl. The offer should show the updated seller name. The existing lamp should still show Kansas Union.
4. Sign the seller back in. In **Seller Studio**, start a listing, change Watson Library to Kansas Union and publish. Start another draft and check that it still defaults to Watson Library.
5. Have both accounts block each other in Messages. From one **Profile → Blocked accounts** list, confirm an unblock. Messaging should remain disabled until the other student also unblocks.
6. In **Edit Profile**, choose **Use initials**, change the name and save. Confirm the updated initials on the buyer’s screen. Sign out and switch accounts to check that the second profile retains its own preferences.
