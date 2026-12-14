# KU Marketplace · Final sprint release

December 13, 2026 · Branch `sprint-4` · [Tested application revision](https://github.com/byAnh-dev/ku-marketplace/commit/07b2640f887defa55d5731161cbe25309fd404b8)

## Profile and account settings

The Sprint 4 proposal estimates four stories at 11 points. Each row counts once after its automated checks passed. The totals exclude Sprint 3 carryover, seller reviews, meetup confirmations, QR sharing and other work integrated on this branch.

| Story | Planned | Delivered | Evidence |
| --- | ---: | ---: | --- |
| R35 · Edit display name | 3 | 3 | [API tests](backend/Tests/MarketplaceTests/ProfileTests.swift) verify trimmed names on existing and new listings, a prior offer and a conversation. [Editor tests](frontend/tests/profile.test.cjs) cover cancellation and rejected saves. |
| R36 · Default pickup | 2 | 2 | [Profile tests](backend/Tests/MarketplaceTests/ProfileTests.swift) check sign-in persistence, privacy and unchanged listings. [Phone layout tests](frontend/tests/browser/profile.spec.cjs) select a different location for one draft. |
| R37 · Manage blocked accounts | 3 | 3 | [API tests](backend/Tests/MarketplaceTests/ProfileTests.swift) verify outgoing blocks, anonymous access rejection and independent mutual blocks. [UI tests](frontend/tests/profile.test.cjs) cover confirmation, cancellation, retry and the empty list. |
| R38 · Choose an avatar | 3 | 3 | [Profile tests](backend/Tests/MarketplaceTests/ProfileTests.swift) check the same preset on a listing and in chat after signing in again. [UI tests](frontend/tests/profile.test.cjs) check preview, initials and account switching. |
| **Total** | **11** | **11** | **Four stories verified locally** |

## Reproduce the checks

Run commands from the repository root unless indicated. See the [setup guide](README.md#run-locally) and [API configuration](backend/README.md) for prerequisites.

| Check | Command | Local result |
| --- | --- | --- |
| Swift API and storage | `docker build --target test ./backend` | 98 tests passed in 23 suites using Swift 6.3.3 in Docker with cached dependencies. |
| Running API | `node tests/api-smoke.mjs` and `node tests/auth-smoke.mjs` | Both passed against a fresh, seeded local API. Set `API_URL` if the API uses a different port. |
| Frontend, from `frontend/` | `npm ci`, `npm run typecheck`, `npm test` | TypeScript passed and 113 tests passed, including the local HTTP timeout test. |
| Exports, from `frontend/` | `npm run build:web` and `npx expo export --platform ios --output-dir dist-ios` | Both bundles exported. |
| Chrome, from `frontend/` after the web export | `npm run test:web -- profile.spec.cjs --project=Chrome-360 --project=Chrome-375` | Both widths passed with local API fixtures. The test reduces viewport height to 340 px to simulate the keyboard. |

The browser tests use the exported app. The Swift tests use real database transactions and separate authenticated sessions. Physical phone keyboard behavior, an installed iOS build and public hosting were outside this local verification run.

## Two-account walkthrough

1. Sign in as a seller. Publish a lamp for pickup at Kansas Union. From another account, make an offer and open the conversation.
2. In the seller’s **Profile → Edit Profile**, try a blank name and check the validation message. Cancel. Reopen the editor, set a valid name, select **Owl**, choose **Watson Library** and save.
3. Refresh the buyer’s listing details and conversation. Check the new name and owl. The offer should show the updated seller name. The existing lamp should still show Kansas Union.
4. Sign the seller back in. In **Seller Studio**, start a listing, change Watson Library to Kansas Union and publish. Start another draft and check that it still defaults to Watson Library.
5. Have both accounts block each other in Messages. From one **Profile → Blocked accounts** list, confirm an unblock. Messaging should remain disabled until the other student also unblocks.
6. In **Edit Profile**, choose **Use initials**, change the name and save. Confirm the updated initials on the buyer’s screen. Sign out and switch accounts to check that the second profile retains its own preferences.
