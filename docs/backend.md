# The backend, settled

This is the shape of Sangati's backend as it stands on 11 December 2026: what the
pieces are, how a request moves through them, the contract every tool keeps, and
the two recipes (add a tool, add a domain). It is written from the code, and every
count in it comes from the tree, not from the plan.

Numbers, so the rest can be read in context: **6 servers, 100 tools, 23 rules,
12 test suites with 248 checks**. One SQLite file. No required paid dependency.

## 1. Structure

### 1.1 The tree

```
src/
  servers/        one file per vertical, three lines each, plus factory.mjs
  verticals/      one folder per vertical: tools.mjs, store.mjs, seed.mjs, messages.mjs
  shared/         the framework: registry, scopes, approval, audit, envelope, db,
                  rules, leaves, transports, common-tools, sealed, files, paylink,
                  tokens, upstream, verticals
  connectors/     the import door: importer.mjs, csv, xlsx, sheets, tally-xml
  http/           the same six servers over HTTP with bearer tokens
  web/            the owner's console: auth, server, views, domain-views
  runner.mjs      the clock that fires scheduled rules
bin/sangati.mjs   the CLI: every owner action and every read of the record
test/             12 suites, one per surface, plus smoke.mjs for the framework
docs/             status.md (what is real), tools.md and rules.md (generated),
                  connectors.md, and this file
demo/             the demo scripts and their recorded output
data/             the SQLite file, filed documents, health files
outbox/           every message that was not sent, as the exact request
logs/             audit.jsonl, a mirror of the audit table
```

The rule behind the tree: **one vertical is one folder, and a vertical owns its
tables**. Nothing in `verticals/finance/` writes a `ppl_` or `hlt_` table. Reads
across domains happen (section 4), writes do not.

### 1.2 The six servers

Each server is the same three lines:

```js
import { serve } from './factory.mjs';
await serve('business', { caller: process.env.SANGATI_CALLER || 'mcp-client' });
```

`factory.mjs` does the rest: it looks the vertical up in `shared/verticals.mjs`,
resolves the scopes for this connection, registers the vertical's tools and the
three gate tools, and connects stdio. stdout is the MCP transport, so nothing in
the tree prints to it; diagnostics go to stderr.

| server | mcp name | tools | tables |
|---|---|---|---|
| business | `sangati-business` | 26 | `biz_*`, plus `biz_form_fills`, `biz_registrations` |
| finance | `sangati-finance` | 10 | `fin_*`, reads `biz_invoices`, `biz_payments` |
| time | `sangati-time` | 12 | `tim_*` |
| health | `sangati-health` | 15 | `hlt_*`, files in `data/health/` |
| people | `sangati-people` | 16 | `ppl_*` |
| everyday | `sangati-everyday` | 21 | `evd_*`, files in `data/documents/` |

Every server also exposes three gate tools, which are the owner's side of the
approval and are not counted above: `gate_pending_approvals`, `gate_decide`,
`gate_standing_rules`.

### 1.3 The shared layer

| file | what it owns |
|---|---|
| `registry.mjs` | the only place a tool is declared and the only place a call is dispatched: switch, scope, schema, gate, handler, envelope, audit, triggered rules |
| `scopes.mjs` | R / D / A, the grant list, and the dev-open default (`<vertical>:R,D,A` plus `gate:read`, never `gate:owner`) |
| `approval.mjs` | the gate: the binding hash, the approval row, its expiry, single use, the decision, standing rules |
| `envelope.mjs` | the result shape: `status`, `ok`, `source`, `timestamp`, `data` / `error` / `approval` |
| `audit.mjs` | one row per call in `audit_log` and one line in `logs/audit.jsonl`, plus the per-tool switches |
| `db.mjs` | the SQLite file, the schema, `ensureSeeded`, and `dbLabel` (the file name every source line names) |
| `rules.mjs` | the 23 rules, the cron matcher, the per-rule gap, the trigger lookup, `runRule`, `fireTriggered` |
| `leaves.mjs` | the seven external leaves and the refusal each one gives without a key |
| `transports.mjs` | delivery: the outbox (default) or WhatsApp Cloud API; Resend or the outbox for email |
| `common-tools.mjs` | the tools every vertical can take: `draft_email`, `send_email`, `fill_form`, `register_person` |
| `tokens.mjs` | the HTTP surface's bearer tokens: create, hash, list, revoke, and the scope set each token carries |
| `upstream.mjs` | the optional proxy to Google's own MCP servers (Calendar, Tasks), and the refusal when it is not configured |
| `verticals.mjs` | the tree as a value: the six verticals, their tools, `totalTools()`, and the build-state count the CLI prints |
| `files.mjs`, `sealed.mjs`, `paylink.mjs`, `csv.mjs`, `format.mjs`, `time.mjs` | the small, single-purpose helpers |

### 1.4 Where the data lives

One file: `data/sangati.db` unless `SANGATI_DB` says otherwise. Tables are
prefixed by owner:

```
biz_  fin_  tim_  hlt_  ppl_  evd_     the six verticals
gate_approvals  gate_standing_rules     the gate
audit_log  tool_switches  rule_runs  runner_log   the record
conn_sources  conn_runs                 the connectors
auth_users  api_tokens  web_sessions    the console and the HTTP tokens
settings                                the shop's own identity
```

Files outside the database, each with a stated home:

| what | where | default |
|---|---|---|
| filed health reports | `SANGATI_HEALTH_DIR` | `data/health/`, sealed when `SANGATI_HEALTH_KEY` is set |
| filed documents (everyday) | `data/documents/` | copied in and hashed |
| unsent messages | `SANGATI_OUTBOX` | `outbox/`, one JSON file per message, holding the exact request |
| the audit mirror | `SANGATI_LOG_DIR` | `logs/audit.jsonl` |

### 1.5 Config

Everything is optional. With no environment at all the tree runs on the default
database, the outbox and dev-open scopes. `.env.example` is the complete list,
grouped; the ones that change behaviour:

| variable | default | what it changes |
|---|---|---|
| `SANGATI_SCOPES` | unset: dev-open | the grants this connection holds; `gate:owner` is never granted here |
| `SANGATI_DB` | `data/sangati.db` | the one file everything lives in |
| `SANGATI_APPROVAL_TTL_MIN` | 10 | how long one approval lives |
| `SANGATI_TRANSPORT` | `outbox` | `whatsapp_cloud` posts to Meta and needs the two WhatsApp variables |
| `RESEND_API_KEY` | unset: outbox | email goes to Resend instead of the outbox |
| `GOOGLE_ACCESS_TOKEN`, `SANGATI_GOOGLE_ACCESS_TOKEN` | unset | Google leaves refuse with `NOT_CONFIGURED` naming the variable |
| `SANGATI_HEALTH_KEY` | unset | seals every health file; unset means each tool says the file is not encrypted |
| `SANGATI_HEALTH_DIR` | `data/health` | where those files are kept |
| `SANGATI_TZ` | `Asia/Kolkata` | the zone on every timestamp |
| `SANGATI_WEB_PASSWORD`, `SANGATI_WEB_PORT` | first run creates the login, `7788` | the owner's console |
| `SANGATI_HTTP_PORT` | `7790` | the same servers over HTTP |

Naming, for anyone adding to it: `SANGATI_` is ours, everything else is the
vendor's own variable name so it is obvious what it belongs to.

## 2. The path a request takes

One function decides everything: `dispatch()` in `shared/registry.mjs`. An MCP
call over stdio, an HTTP call over `/mcp/<vertical>`, a rule on the runner and a
test all arrive here with the same arguments, so no path can skip a check.

```
client (MCP stdio | HTTP bearer | rule | test)
  -> dispatch({ vertical, tool, args, grants, caller })
     1. switch      audit.isEnabled(vertical, tool)        off -> TOOL_DISABLED, nothing runs
     2. scope       grants must hold every scope the tool declares
                                                          short -> SCOPE_DENIED
     3. stub guard  built === 'stub'                      -> NOT_IMPLEMENTED, before any approval
     4. schema      zod parse of the arguments            bad -> BAD_ARGUMENTS
     5. gate        only for a tool with A in its scope and requiresApproval(args) !== false
                    approvalSpec(args) -> { action, recipient, channel, words, payload }
                    binding = sha256(canonical({vertical, tool, action, recipient, channel, words, payload}))
                    a matching standing rule -> run as AUTO
                    no approval_token       -> create the approval row -> APPROVAL_REQUIRED
                    approval_token given    -> checkForUse(token, binding)
     6. handler     the only code that touches a store
     7. envelope    ok({ data, source, timestamp }) or failure({ code, message })
     8. audit       exactly one row: allowed | executed | auto_standing_rule | denied | error | ...
     9. triggered   fireTriggered({vertical, tool, data}) runs any rule whose firesOn names this tool
  -> JSON envelope to the client
```

The gate is the only place an act can happen, and it is in the dispatch path, not
in the tool. A tool that declares `A` and forgets `approvalSpec` gets
`NO_APPROVAL_SPEC` and refuses to run: forgetting is safe, not silent.

### 2.1 The yes

An approval is a row in `gate_approvals`: the action, the recipient, the channel,
the exact words, the payload, the binding hash, `created_at`, `expires_at` and a
status. It is single use, it expires (10 minutes by default), and it is bound to
the words it was created with.

- **The owner says yes** in one of two places, and which one is decided by what
  the action does, not by where it was raised:

  | tier | what it is | where the yes comes from |
  | --- | --- | --- |
  | 1 | a write into the owner's own book: a document filed, a customer added, a bill recorded, a syllabus kept, a local task or block | `gate_decide` over MCP (`gate:chat`), or the console |
  | 2 | anything that leaves the account, reaches a person, writes through a connected account, or moves money: sending WhatsApp or email, Google or Zapier or a list write, a payment link, a payment request, a clinic booking | the signed-in account page only, where a Clerk session proves a person was there |

  The list of tier 1 actions is `src/shared/chat-tier.mjs`, one entry per action
  with the reason beside it, and it is an allow list: anything not on it needs the
  page. It is keyed on the tool and the action, never on the channel, because the
  same send arrives as `whatsapp` on one approval and `shop-book` on another, and
  never on configuration, because `time calendar move` and `tasks add` write to
  Google when a token is set and are local when it is not.
- **A refusal says where to go**: `PAGE_REQUIRED` names the approval id and the
  page, so an agent can tell the person what to tap. The approval is still
  waiting, and nothing ran.
- **The agent says yes to itself**: only for tier 1. Over MCP a connection holds
  `gate:chat` and `gate:read`, never `gate:owner`, so tier 2 cannot be decided by
  the key the agent already holds.
- **The words changed after the yes**: `APPROVAL_MISMATCH`, nothing runs.
- **The token was used already**: `APPROVAL_ALREADY_USED`.
- **The token expired**: `APPROVAL_EXPIRED`.
- **The owner said no**: `APPROVAL_DENIED`.
- **The owner got tired of saying yes**: a standing rule names one action, one
  recipient (or any), a limit and an expiry, and only then does that act run
  without a tap. Revoking it is one call.

Every one of those outcomes writes an audit row with the approval id and the
binding hash, so the record shows what was asked, what was decided, and what ran.

## 3. The rules

23 rules, exactly as the plan lists them: 16 on a clock, 2 on an event, 5 ASK.
An ASK rule never runs itself; it exists to name the thing that always stops for a
yes.

**Clock rules** run on the runner (`src/runner.mjs`): it ticks every 30 seconds,
matches each rule's five-field cron expression in `SANGATI_TZ`, and runs the ones
that are due.

- **Dry run by default.** A tick records that the rule was due and would have run,
  and writes nothing else. `--live` is the switch to real.
- **The owner's switch wins.** A rule switched off is never run, whatever the
  clock says.
- **One run per gap.** A rule that already ran inside its gap is skipped. The
  default gap is 45 minutes; a rule can name its own with `minGapMinutes` (the
  leave-by rule says 15). The gap is checked twice: in memory for ticks inside one
  process, and against the last `rule_runs` row for a restart.
- **Every tick that acts leaves two records:** a `rule_runs` row (what the rule
  did) and a `runner_log` line (that the runner saw it and why it acted).

**Event rules** carry `firesOn: { vertical, tool }` instead of a schedule. The
registry fires them after a successful call to that tool, with the tool's own
result as the event data, and puts the outcome in the envelope as
`triggered_rules`. Two rules work this way:

| rule | fires on | what it does |
|---|---|---|
| `biz-new-enquiry` | `log_new_enquiry` | drafts the reply into the messages page as a draft, so sending it is a separate yes |
| `health-lab-report` | `file_new_report` | reads the numbers off the report just filed and flags what is out of range |
| (a rule may not fire another rule) | | `fireTriggered` refuses to nest, so a rule that calls a tool cannot loop |

`time-leave-by` is a clock rule with a 15-minute gap: every quarter hour it looks
for a meeting with a place on it in the next two hours and says when to leave.

What a rule may do: read and write through a vertical's store, write drafts, and
write `rule_runs` and audit rows. It cannot send, and it cannot ask for a yes on
its own behalf. A rule that wants something sent writes a draft and leaves it at
the gate.

## 4. How data crosses domains

There is one database file, so a read across domains is a SQL join, not a network
call. The rule that keeps it honest: **a vertical writes only its own tables, and
a read across domains names the tables it read in its source line.**

| reader | reads | why |
|---|---|---|
| finance, `understand_cash_flow_and_budgets`, `forecast_cash_flow` | `biz_invoices`, `biz_payments` | money in is the shop's own invoices; the source line says so |
| finance, `payment_link`, `manage_bills_and_payments` | `settings` (shop name, UPI id) via `shop()` | the message and the link carry the shop's identity |
| people, `draft_birthday_message`, `draft_message_to_one_person` | `settings` via `shop()` | the draft is signed with the shop's name |
| time, `build_daily_brief` | `tim_*`, plus business dues, finance bills, people replies | the brief composes what the owner needs to know today, and each part names its own source |
| rules `biz-new-enquiry`, `biz-dues-15d` | `biz_enquiries`, `biz_drafts` | the rule reacts to the shop's own rows |
| `syncNote()` on every business read | `conn_sources`, `conn_runs` | where the book came from and when it last moved |

What does not happen: no vertical writes another's tables, no tool reads the
audit log to answer a question about the owner's life, and no leaf is called from
inside a store. If a domain needs another domain's facts, it reads the tables and
says which ones.

## 5. The connector flow

A shop's book already lives somewhere. `src/connectors/importer.mjs` is the one
door it comes through, and it reduces every source to five entities:

```
customers  name, phone, language, kind, notes
invoices   number, customer, issued_on, due_on, amount, paid, description
payments   invoice_number, paid_on, amount, mode
stock      sku, name, unit, qty, reorder_point, cost, supplier
suppliers  name, phone, notes
```

The flow, in the order it happens:

1. **Read** the rows: `csv` (with column guessing by header name), `xlsx`, Google
   Sheets (`sangati sync --sheet`, needs `GOOGLE_SHEETS_ACCESS_TOKEN`), or Tally's
   day book XML (refuses unless Tally is on the machine).
2. **Map** each row onto the entity's fields with a mapping file
   (`demo/maps/vyapar.json` by default, or `--map`), money parsed to paise, dates to
   `YYYY-MM-DD`.
3. **Diff** against the store: create, update, unchanged, plus a list of problems,
   each with the row number and the column that could not be read. A missing
   required column is a problem, never a guess.
4. **Dry run by default.** The diff is computed and shown; the shop's tables are
   not touched. The run itself is recorded.
5. **Commit** (`--commit`) writes inside one transaction, keyed for idempotency
   (invoices on number plus customer, customers on name, stock on SKU), so a second
   sync of the same file creates nothing.
6. **Record** the run in `conn_runs` and the source in `conn_sources`. Every
   business read afterwards carries `sync`: where the book came from and when it
   last moved.

The people vertical has the same idea with its own two files, and no importer in
between: `sangati import contacts --file <csv>` and `sangati import threads --file
<csv>` write `ppl_people`, `ppl_dates` and `ppl_threads`, and the people tools read
them back.

## 6. The tool contract

Every tool is a plain object with these fields. The registry enforces the ones
that matter, so a tool cannot forget them.

| field | required | what it is |
|---|---|---|
| `name` | yes | snake_case, verb first: `read_`, `draft_`, `add_`, `send_` |
| `title` | yes | one line, for the client's tool list |
| `scope` | yes | `R`, `D`, `A`, or a combination like `R·D` |
| `status` | yes | the plan's mark: `usable`, `close`, `ours` (kept, not enforced) |
| `built` | yes | `real` for everything in this tree; `stub` is the honest escape hatch |
| `description` | yes | what it reads or does, and what it does not reach |
| `source` | yes | the line every result repeats: where the answer came from |
| `input` | yes | a zod shape; the same schema parses MCP calls and direct calls |
| `handler` | yes | `(args, ctx) => { data, source?, extra? }`, the only code that touches a store |
| `approvalSpec` | for every `A` | `(args) => { action, recipient, channel, words, payload }` |
| `requiresApproval` | no | `(args) => bool`, for an `A` tool with a read-only op |
| `summary` | no | one line for the audit row |

### 6.1 The envelope

```json
{
  "tool": "add_customer",
  "vertical": "business",
  "scope": "A",
  "status": "ok",
  "ok": true,
  "source": "sangati.business.store: biz_customers (SQLite, data/sangati.db)",
  "timestamp": "2026-12-11T08:31:00+05:30",
  "data": { },
  "built": "real",
  "plan_status": "ours",
  "sync": { },
  "triggered_rules": [ ]
}
```

`status` is one of `ok`, `approval_required`, `denied`, `stub`, `error`. An act
that stopped at the gate returns `approval_required` with an `approval` block (id,
words, recipient, expiry, binding) and an `error.code` of `APPROVAL_REQUIRED`: the
client reads one shape whatever happened.

### 6.2 The source line

One format, always:

```
sangati.<module>: <the tables or files it read> (SQLite, <the file it opened>)
sangati.<module>: <what it read> (<the upstream it asked>)
```

`dbLabel` comes from the database module, so the line names the file that was
actually opened, never a hardcoded default. A tool that reads across domains names
every table it read. A result that cannot name a source does not ship.

### 6.3 Error codes

| code | meaning |
|---|---|
| `APPROVAL_REQUIRED` | an act stopped before doing anything and asked for one yes |
| `APPROVAL_NOT_APPROVED` | the token exists but the owner has not said yes yet |
| `APPROVAL_ALREADY_USED` | one approval, one act |
| `APPROVAL_EXPIRED` | past its expiry; ask for a fresh one |
| `APPROVAL_MISMATCH` | the words, recipient, channel or amount changed after the yes |
| `APPROVAL_DENIED`, `APPROVAL_NOT_FOUND` | the owner said no; or no such approval |
| `SCOPE_DENIED` | this connection does not hold a scope the tool needs |
| `TOOL_DISABLED` | the owner switched this tool off |
| `BAD_ARGUMENTS` | the arguments do not match the tool's schema |
| `NO_APPROVAL_SPEC` | an `A` tool with no approval spec; it refuses rather than run |
| `NOT_CONFIGURED`, `TRANSPORT_NOT_CONFIGURED`, `SYNC_NOT_CONFIGURED`, `UPSTREAM_NOT_CONFIGURED` | an external leaf has no credential; the message names the variable |
| `NOT_IMPLEMENTED` | a stub, before any approval theatre (none in this tree) |
| `*_NOT_FOUND` | the thing it was asked about is not in the store: `CUSTOMER_NOT_FOUND`, `STOCK_NOT_FOUND`, `INVOICE_NOT_FOUND`, `RECORD_NOT_FOUND`, `PERSON_NOT_FOUND`, `BILL_NOT_FOUND`, `VENDOR_NOT_FOUND`, `SUPPLIER_NOT_FOUND`, `DRAFT_NOT_FOUND` |
| `*_EXISTS` | the write would duplicate a row: `CUSTOMER_EXISTS`, `STOCK_EXISTS` |
| `SEALED_NO_KEY` | the file is sealed and `SANGATI_HEALTH_KEY` is not set |
| `INTERNAL` | an unhandled error; the message is the error's own, and the audit row says so |

Every code is a plain string in `error.code`, next to a sentence a person can act
on. A tool that refuses says what it refused, why, and what would unblock it.

## 7. The other two surfaces

**The owner's console** (`src/web/`): a server-rendered tool at
`127.0.0.1:7788`, one page per vertical, a login that is the owner's own (first run
creates it and prints the password once). Where a form writes the owner's own book
it writes the store directly: the owner is the person typing, so there is no agent
to gate. Where a page can send or act outside, it goes through `dispatch` with an
owner grant list, so the same gate and the same audit row apply.

**HTTP** (`src/http/server.mjs`): the same six servers at `/mcp/<vertical>` over
MCP's Streamable HTTP transport. `POST /auth/token` trades the owner's username and
password for a per-client token that carries an explicit scope set; the token's
scopes become the connection's grants, so the same registry check guards this path
too. No token can hold `gate:owner`. `GET /healthz` reports the tree's shape.

**The CLI** (`bin/sangati.mjs`): the owner's side, and the way to read the record.
`sangati pending`, `approve`, `deny`, `rules`, `switch`, `standing-rule`, `audit`,
`registry`, `docs`, `import`, `connectors`, `sync`, `token`, `http`, `web`,
`serve`, `runner`, `stats`, `upstream`.

## 8. Adding a tool

1. **Decide the scope.** Reads `R`. Writes a draft or a proposal `D`. Changes the
   owner's records or the world `A`. If it can do both, say so: `R·D` with
   `requiresApproval(args)` naming the one op that acts.
2. **Write the handler** in the vertical's `tools.mjs`, on the store, never on the
   database directly from `tools.mjs`. Return `{ data }`; the envelope adds the
   source and the timestamp.
3. **Write the `approvalSpec`** for an `A` tool: the exact `words` the owner will
   see, the `recipient`, the `channel`, and a `payload` that carries everything the
   act depends on. The words are the approval; make them the ones a person would
   read.
4. **Name the source.** Use `store.SOURCE.<what>`; if it reads across domains, name
   every table.
5. **Add it to the vertical's tool array** and, if it is one of the plan's tools,
   keep the plan's `status`.
6. **Teach the tests.** `test/tools.mjs` runs every tool against its own store; add
   a check for the new behaviour where it belongs (the vertical's suite, or
   `smoke.mjs` for anything about the gate). Update the counts that are asserted:
   `smoke.mjs` (`want`, the total), `http.mjs` (`body.tools`), `tools.mjs` (the
   heading).
7. **Regenerate the docs:** `sangati docs` rewrites `docs/tools.md` and
   `docs/rules.md`; add the tool to the right table in `docs/status.md`.
8. **Run `npm test`.** Twelve suites, all green, before the tool is done.

## 9. Adding a domain

1. **`src/verticals/<id>/store.mjs`**: the tables (prefixed), the reads, the
   writes, and `SOURCE` lines. This is the only file that knows SQL.
2. **`src/verticals/<id>/seed.mjs`**: the demo rows, so the demo and the tests have
   something real to read. Idempotent: seeding twice writes nothing twice.
3. **`src/verticals/<id>/tools.mjs`**: the tools, on the contract above.
4. **`src/shared/verticals.mjs`**: import the vertical and add it to `VERTICALS`;
   the order there is the order everywhere else.
5. **`src/servers/<id>.mjs`**: the three lines.
6. **`src/shared/db.mjs`**: the `CREATE TABLE` statements, in the same file as
   every other table, so one schema describes the whole tree.
7. **`src/shared/leaves.mjs`**: which external leaves this vertical carries, and
   `leavesFor(domain, names)` in `tools.mjs`. The fewest doors wins: health carries
   two and no sharing leaf on purpose.
8. **`src/shared/rules.mjs`**: the rules, with `kind: 'AUTO'` and either a
   `schedule` or a `firesOn`, or `kind: 'ASK'` with an `ask_note`.
9. **`package.json`**: a `serve:<id>` script.
10. **`test/<id>.mjs`**: its own suite, added to the `npm test` chain. **Docs**:
    the vertical's table in `docs/status.md`, the tree in this file, and
    `sangati docs` for the generated two.

The checks that hold the whole thing together, in `test/smoke.mjs` and repeated
per vertical: every tool declares a scope, a source and an input schema; every `A`
tool has an approval spec; nothing is a stub; every result carries a source and a
timestamp; a switched-off tool refuses; a rule fires on its clock or its event and
not otherwise.

## 10. The boundaries, stated plainly

- **Nothing is declared and unbuilt.** All 100 tools run against a real store; the
  framework still has a `stub` build state so a future tool can refuse honestly,
  and no tool is in it today (`sangati docs` prints the count per vertical).
- **No money moves.** The payment path builds a UPI intent link that a person taps,
  or a Razorpay link that a person taps. No tool charges, holds a card or debits an
  account.
- **Nothing is sent without one yes.** Sending goes through the gate, and a rule
  can only write a draft.
- **No leaf invents a result.** Without a credential, an external leaf refuses with
  `NOT_CONFIGURED` and names the variable it wants. `fetch_page` is the one leaf
  that needs no key.
- **No tool reads a clinic, a bank or a vendor system.** The stores are the shop's
  own, filled by the owner, a CSV, a sheet, Tally, or a leaf with a key.
- **The demo runs on this backend.** `demo/` drives the same servers, the same
  gate and the same store; there is no separate demo path.
- **What is honest but limited:** WhatsApp Cloud API delivery is written and has
  not been run against a live account; Google Sheets sync is written and has not
  been run against a live account; Tally needs Tally on the machine; a photo of a
  bill needs an OCR engine this build does not carry. Each of those says so in its
  own result.

## 11. Where to look

| question | file |
|---|---|
| why did this call stop and ask? | `shared/registry.mjs` (gate), `shared/approval.mjs` |
| what did the owner decide, and when? | `audit_log`, `logs/audit.jsonl`, `gate_approvals` |
| why did this rule not run? | `runner_log` (a line per skip), `rule_runs` |
| where did this number come from? | the result's `source` line, then that store's `SOURCE` |
| where did the book come from? | `sync` on any business result, then `conn_sources` |
| what does this tool do to the world? | its `scope`, its `approvalSpec`, its handler |
| what is real and what needs a key? | `docs/status.md`, then `sangati registry` |
