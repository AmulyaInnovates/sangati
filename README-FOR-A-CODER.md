# Sangati, for the coder who is picking it up

Written on 16 December 2026, from the code as it stands. Read this before the
`README.md` at the root: that file was written when the tree had six areas and
100 tools, and it has not kept up. This one is current.

## What it is

An MCP server tree for one household's or one shop's own records. Seven areas,
each its own MCP server, sharing one book:

| area | what it holds |
|---|---|
| business | invoices, customers, stock, suppliers, documents |
| finance | bills, subscriptions, loans, claims, cards, the cash read |
| time | calendar, tasks, the week, the day brief, blocks |
| health | medicines, appointments, readings, claims, documents |
| people | contacts, threads, promises, what is owed to whom |
| everyday | bills at home, renewals, warranties, notices, parcels, notes, small file jobs |
| education | exams, papers, revision, marks |

**76 tools, 340 actions.** Every action is marked R (read), D (draft) or A (act).
An A action stops for one yes bound to the exact change, and every call lands in
an audit log. The counts are not hand-written: `src/shared/catalogue.mjs` holds
them and a test fails if the page, the changelog or the browse panel disagree
with it.

The whole point of the build is one rule: **nothing may invent data**. An action
that has nothing to work on refuses, in words that name what it needs and where
that comes from. A refusal is the product working. If you change something here
and a test that expected a refusal starts passing because a row was added to make
it pass, you have broken the thing, not fixed it.

## Running it locally

Node 22.13 or newer (`node:sqlite` is used, so there is no native build step).

```bash
npm install
node bin/sangati.mjs seed        # fills data/sangati.db with the demo shop
npm test                         # the whole suite, 72 files, about 60 seconds
node bin/sangati.mjs registry    # every tool, its scope and its source
node bin/sangati.mjs docs        # regenerates docs/tools.md and docs/rules.md
```

Nothing above needs a key, a network connection, or a paid service. With no
`.env` at all the tree runs on one SQLite file at `data/sangati.db`, writes
messages to `outbox/` instead of sending them, and grants dev-open scopes.

Two entry points to poke at it:

```bash
npm run demo                     # the whole business loop against the real server
node bin/sangati.mjs --help      # every owner action and every read of the record
```

The HTTP and MCP surfaces:

```bash
npm run serve:business           # one stdio MCP server (business, finance, ... all exist)
node src/http/server.mjs         # the same servers over HTTP with per-client tokens
```

The deployed site in this repo is a static front end in `public/` plus the
serverless functions in `api/`, on Vercel (`vercel.json`). `scripts/deploy.sh`
and `scripts/deploy-wait.sh` are ours and are wired to our Vercel project; read
them, but expect to replace the project name and the token with your own.

## The tests

```bash
npm test
```

That is the whole contract. 72 suites, run in order, and `npm test` stops at the
first failure. Each suite is one surface: `smoke` (the framework), `tools`,
`gate`, `schema-calls`, `refusals`, `money-math`, `undo`, one per area, plus the
deeper ones (`finance-deep`, `everyday-deep`, ...) and the platform ones
(`account-isolation`, `key-binding`, `session-verifier`, `at-rest`,
`revocation-runtime`).

Two habits worth keeping:

- run the suite before every deploy, and read the exit code rather than the last
  line of output;
- when a suite fails on a count rather than on behaviour, fix the count in the
  same commit. The counts live in `src/shared/catalogue.mjs`, `public/index.html`,
  `public/browse.json` and `CHANGELOG.md`, and a test compares all four.

## Environment variables, by name only

None of these is in this zip, and none is needed for `npm test`. Set the ones you
need; every one of them is read in `src/`, `api/` or `bin/`, so `grep` will show
you what each changes.

Where things live:
`SANGATI_DB`, `SANGATI_OUTBOX`, `SANGATI_LOG_DIR`, `SANGATI_DOC_DIR`,
`SANGATI_HEALTH_DIR`, `SANGATI_TZ`, `SANGATI_CALLER`, `SANGATI_PUBLIC_URL`,
`SANGATI_MCP_RESOURCE`, `SANGATI_OAUTH_SELF`, `SANGATI_SESSION_TTL_MIN`.

The book, when it is not a local file:
`DATABASE_URL` (or `POSTGRES_URL`, or `SANGATI_DB_URL`). The book is a SQLite
file that is snapshotted to Postgres after a write and put back before a read;
see `src/shared/book-store.mjs` for why, and for the one-row-per-account table.
`SANGATI_MASTER_KEY` seals those snapshots at rest; without it, `withBook` refuses
rather than writing something it cannot read back.

Keys and licences:
`SANGATI_LICENCE` (the key a client presents), `SANGATI_LICENCE_KEY` (the path to
the issuer's private key, used to sign; never ship it), `SANGATI_SCOPES`.

The owner's console:
`SANGATI_WEB_PASSWORD`, `SANGATI_WEB_PORT`, `SANGATI_WEB_HOST`.

Third parties, each one needed only by the actions that reach that service:
`CLERK_ISSUER`, `GOOGLE_ACCESS_TOKEN`, `ZAPIER_MCP_TOKEN`, `ZAPIER_MCP_URL`,
`NOTION_TOKEN`, `NOTION_DATABASE_ID`, `AIRTABLE_TOKEN`, `AIRTABLE_BASE_ID`,
`AIRTABLE_TABLE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RESEND_API_KEY`,
`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `SANGATI_INDIAMART_ACCOUNT`,
`SANGATI_INDIAMART_PULL_KEY`, `SANGATI_HEALTH_KEY`, `SANGATI_TRANSPORT`.

Two files are deliberately not in this zip because they hold live keys:

- `public/demo-keys.json` holds the signed preview keys the site hands out on the
  demo purchase, and `public/revoked-demo-key.json` holds one that was published
  as a test of the revocation list. Neither is needed to run anything: sign your
  own with `node tools/sign-demo-keys.mjs`, which writes `public/demo-keys.json`
  from the issuer key at `SANGATI_LICENCE_KEY` (or
  `/downloads/sangati-keys/licence-private.pem` by default, which you will not
  have: point the variable at your own). A handful of tests read that file; they
  are the ones that will tell you if it is missing.

`.env.neon`, `.env.local`, `.vercel-deploy-token` and every `.env*` file are not
in the zip either. `.env.example` is, and it documents every variable the local
run cares about.

## What is not finished

`docs/known-gaps.md` is the honest list and it is in this zip. The short version:

- **Payments are closed.** Every payment action produces a link or a draft; no
  action in this build moves money. That is deliberate and should stay that way
  until somebody decides otherwise on purpose.
- **Three actions are unproven**: the three that need a real page tap
  (`gate op decide` from the owner's page). Nobody has watched them succeed
  end to end.
- **21 actions need a credential nobody has given the build**: a Google token
  (8), a Zapier MCP connection (6), a Notion or Airtable token (6), an email
  account (1). Each one refuses by naming the variable it wants.
- **6 actions are off on the hosted build**: `fetch_page` and anything else that
  reads an address the caller names. The refusal is `ARBITRARY_FETCH_DISABLED`.
  It is a deliberate limit of a hosted build that cannot hold an arbitrary
  connection; a self-hosted run can change it, and the code says where.
- **The shared preview book refuses anything that leaves it** (`PREVIEW_LOCAL_ONLY`):
  it sends, publishes, connects or spends nothing. That is the licence's rule,
  enforced in `src/shared/public-preview.mjs`, and it follows the effect of an
  action rather than a list of tool names.
- The `README.md` at the root is out of date on counts and on the number of
  areas. `docs/backend.md` and `docs/status.md` are closer, and
  `docs/adding-a-tool.md` is the six traps that cost the most time when adding
  one.

`run-once-table.md` in this zip is the record of one night: every one of the 340
actions called once against the deployed server, what came back, and the result.
Read it before you trust a claim about what works.
