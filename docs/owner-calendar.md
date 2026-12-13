# Connect a Google Calendar from the account page

Status: staged only. The Sangati Google Cloud project is in Testing. The Calendar API and a separate web client with a local-only callback are set up. The approved Google identity is on the test-only allowlist. No calendar was connected and no buyer connection button is live. The existing global Google token and the Clerk login are not a buyer's Calendar connection.

The staged lifecycle stores attempts and grants encrypted in the owner's book. It rejects an expired attempt or a different book, owner or browser, and consumes a valid attempt once. Local disconnect prevents further use of a saved grant. Provider revocation is tested with a simulated response only. A loopback-only browser callback and owner page are wired and passed a simulated provider check. Google consent, a real provider callback, calendar selection and calendar actions remain unverified; no real Calendar data is used.

## What the owner sees

- **Connect Google Calendar** opens Google's consent screen only after the licence proves the signed-in person owns the book. Nothing syncs on connect.
- Show the chosen Google account and calendar before use. Start with a dedicated Sangati calendar if the owner wants a separate one. If they want their primary calendar, ask for its access separately and say what Google's consent grants.
- Local events, family dates and promises stay local. A separate Google write says which Google account, which calendar, what event and what changes. It requires a single account-page approval and must not invite attendees, delete events, or sync existing records in the first release.
- Disconnect stops further use, clears saved credentials, and attempts to revoke the Google grant. Keep existing events in Google and say so.

## Deployment prerequisites

1. Enable Google Calendar API in the product's Google Cloud project. Set up the OAuth consent screen and any required Google review or test-user limits.
2. Create a web application OAuth client. Register the product's exact HTTPS callback, proposed as `https://sangati.alpha-forge.dev/api/google-calendar/callback`. This route is not live today.
3. Keep the client secret in deployment secrets. Require account-scoped encryption for refresh tokens and test in an isolated deployment with synthetic books before enabling for buyers. Do not reuse any global developer token or the sign-in provider's credentials.

## Implementation checks before release

- An owner-only start endpoint binds a short-lived, single-use state and PKCE verifier to the verified account and browser. The callback verifies that binding before exchanging the code. Token storage and caches are scoped to the book and link generation. No credentials in logs or tool results.
- Request only the needed scopes: `calendar.app.created` limits event access to calendars the app creates. Existing calendars need a separately disclosed read or write grant. Google scope capability is wider than Sangati's first-release write permissions in some cases; state both.
- Return from Google with a confirmed calendar identity. Never silently fall back to global credentials when an account is disconnected. Previously approved writes expire or stop on a link change, disconnect, or recipient change. Use provider idempotency and verify a write before reporting success.
- Test connect, partial consent, expired or reused state, refresh error, revocation and retry on a synthetic book. Test cross-book permission isolation through fixtures. Require owner approval before any real Calendar access or write. Add the page control only when it starts a working flow.

Sources: [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server), [Google Calendar scopes](https://developers.google.com/workspace/calendar/api/auth), [Google Create events](https://developers.google.com/workspace/calendar/api/guides/create-events).
