# Moving sign-in from Clerk's development instance to a production one

What is true today, what a production instance needs, what it costs, and what
breaks if the dev instance is left in place. Nothing here has been done: the
production instance, the domain and the live keys are the owner's to create.

## What is true today

- The site signs people in with Clerk's **development** instance
  `amusing-wasp-2948.clerk.accounts.dev`. Clerk warns on every page load that
  development instances have strict usage limits and are not for production.
- The publishable key is written into two files: `public/index.html:536` and
  `public/account.html:557` (`pk_test_YW11c2luZy13YXNwLTI5NDguY2xlcmsuYWNjb3VudHMuZGV2JA`).
- The server checks session tokens with the instance's **public** keys only:
  `api/_clerk.mjs` fetches the JWKS and verifies the RS256 signature. It holds
  no secret key and never calls Clerk's backend API. The issuer and JWKS URL can
  be overridden with `CLERK_ISSUER` and `CLERK_JWKS_URL`; both default to the
  dev instance.
- Page-side decisions (`/api/v1/approvals` POST, and the account page) need the
  signed-in owner: the page sends the Clerk session token as `x-owner-session`
  and the server verifies it. Everything else works on the licence key alone.

## What a production instance needs

1. **A domain the owner controls, and DNS access to it.** Clerk requires a
   production domain; it lists the exact CNAME/TXT records to add on its
   Domains page. A subdomain is enough (`clerk.<his-domain>` or
   `accounts.<his-domain>`). If he controls `alpha-forge.dev`, a subdomain of
   that would do; otherwise it means buying a domain for Sangati.
2. **A production instance in his Clerk dashboard** (Development dropdown →
   Create production instance). Settings can be cloned from development, but
   users do not copy: the production instance starts empty, so he signs up once
   more, and any other dev users would have to as well.
3. **The publishable key `pk_live_…`** placed where `pk_test_…` sits now, in
   `public/index.html` and `public/account.html`. Static pages cannot read
   environment variables, so either the key is written into those two files or a
   small `/api/config` endpoint serves it at load.
4. **Two environment variables on Vercel:** `CLERK_ISSUER=https://clerk.<domain>`
   and `CLERK_JWKS_URL=https://clerk.<domain>/.well-known/jwks.json`, then a
   redeploy. The secret key (`sk_live_…`) is **not** needed: nothing in this
   codebase calls Clerk's backend API. It would only be needed the day we add
   user lookup, webhooks or metadata writes.
5. **Allowed origins and redirect URLs** in the Clerk dashboard for
   `https://sangati-mcp.vercel.app` (and any custom domain the site gets), so the
   session token is issued to a party the instance recognises.

## What it costs

- **Clerk: $0.** The Hobby plan is free, includes a custom domain and 50,000
  monthly retained users per app. The Pro plan ($20/month, billed annually) is
  only needed for custom session lifetime, MFA, removing Clerk's branding, or
  more than 50k users.
- **A domain, if he does not already own one.** Registrar's annual price for the
  name he picks (Cloudflare Registrar sells at registry cost with no markup).
  This is the only unavoidable new spend, and it is his choice of name and TLD.
- **His time: about half an hour** in the Clerk dashboard and his DNS panel.
  **Mine: about an hour** to switch the keys, set the variables, redeploy and
  test sign-in, the page decisions and the approval flow end to end.

## What breaks if the dev instance stays

- **A 100-user ceiling.** Development instances default to 100 users, so buyer
  101 cannot sign up.
- **Sign-in stops when the dev instance is limited.** That is the real failure
  path: without a session, the account page cannot decide anything, so an
  approval for sending a message or moving money can never be given on the page.
  Reads and in-chat approvals keep working on the licence key alone, so the
  product degrades to "documents and records keep working, sends and payments
  wait".
- **`accounts.dev` shows in the sign-in consent screens**, emails are prefixed
  with the environment name, the instance has a relaxed security posture, and
  search engines will not index the site.

## What I will not do without him

Create the production instance, choose or buy a domain, put live keys anywhere,
or point the deployment at an instance he has not created. All of it is his
account and his money.
