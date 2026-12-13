# Sangati MCP

Six MCP servers, one per vertical, on one SQLite file: **100 tools**, each marked R (read),
D (draft) or A (act, needs one yes), plus **23 automation rules** and the six honesty rules
that keep the tree honest. Everything declared is real: nothing is stubbed, and a tool that
cannot reach its source says which key it wants.

The backend is settled and documented in [`docs/backend.md`](docs/backend.md): the structure,
the path a request takes, the tool contract, and the two recipes (add a tool, add a domain).
What needs a credential is in [`docs/status.md`](docs/status.md), written from the code.

```
npm install
node bin/sangati.mjs seed   # the demo shop, in data/sangati.db
npm test                    # 12 suites, 248 checks
npm run demo                # the whole business loop against the real server
```

Node 22.13 or newer (for `node:sqlite`, so there is no native build step and no database to
install). One dependency: the official MCP SDK. No paid service is required for any of it.

## What is in here

```
src/servers/         six stdio servers, three lines each, plus factory.mjs
src/verticals/       one folder per vertical: tools.mjs, store.mjs, seed.mjs, messages.mjs
src/shared/          the framework: registry, scopes, approval, audit, envelope, db, rules,
                     leaves, transports, common-tools, sealed, files, paylink
src/connectors/      the import door: csv, xlsx, Google Sheets, Tally XML
src/http/            the same six servers over HTTP, with per-client bearer tokens
src/web/             the owner's console: login, pages, forms
src/runner.mjs       the clock that fires the scheduled rules
bin/sangati.mjs      the CLI: every owner action and every read of the record
test/                twelve suites, one per surface, plus smoke.mjs for the framework
docs/                backend.md, status.md, tools.md and rules.md (generated), connectors.md
demo/                the demo scripts and their recorded output
```

| vertical | server | tools | what it is for |
|---|---|---|---|
| business | `sangati-business` | 26 | the shop's book: dues, invoices, stock, enquiries, drafts, one-yes sending |
| finance | `sangati-finance` | 10 | the statement, bills, budgets, the cash-flow forecast, provider tariffs |
| time | `sangati-time` | 12 | the calendar, the day's brief, free slots, focus blocks, tasks |
| health | `sangati-health` | 15 | medicines and reminders, appointments, filed reports, lab values |
| people | `sangati-people` | 16 | contacts, dates, replies owed, drift, promises, drafts |
| everyday | `sangati-everyday` | 21 | documents and expiry, bills, vendors and visits |

Each server also carries the three gate tools (`gate_pending_approvals`, `gate_decide`,
`gate_standing_rules`), which are the owner's side of the approval and are not counted above.

## Run it

```bash
npm install
node bin/sangati.mjs seed                      # the demo shop in data/sangati.db
node bin/sangati.mjs registry                  # every tool, with its scope and build state
node bin/sangati.mjs registry --vertical business --schemas
node bin/sangati.mjs rules list                # the 23 rules and their switches
node bin/sangati.mjs audit --last 12           # what ran, what was refused, what asked
npm run demo                                   # the business loop, five parts
npm test                                       # 12 suites, 248 checks
```

## Run a server

```bash
node src/servers/business.mjs                     # stdio, scopes from the environment
SANGATI_SCOPES="business:R" node src/servers/business.mjs     # reads only
npm run web                                       # the owner's console on 127.0.0.1:7788
node bin/sangati.mjs http                         # the same servers on 127.0.0.1:7790
node bin/sangati.mjs runner --live                # the clock, for the scheduled rules
```

## Connect a client

The hosted connection is the easiest setup. The local npm listing is not published.
To run a local copy you have already received, use Node.js 22.13 or later, run
`npm install` in that copy, and point your MCP client at its `bin/sangati.mjs`
with `serve` and the area name as arguments. You can also build a tarball of
that copy with `npm pack` and install that local file inside its own project.
Neither route downloads a Sangati package from the public npm registry.

The local copy uses a separate database; it does not sync your hosted book.
Use an absolute path to a writable local database and keep private keys in
local configuration only. A source checkout without a key can run the included
synthetic example book. That is not a connected live account.

Any MCP client that can spawn a stdio server. For Claude Desktop, put this in
`claude_desktop_config.json` (absolute paths; the client's working directory is not yours):

```json
{
  "mcpServers": {
    "sangati-business": {
      "command": "node",
      "args": ["/absolute/path/to/sangati-mcp/src/servers/business.mjs"],
      "env": {
        "SANGATI_SCOPES": "business:R,business:D,business:A",
        "SANGATI_DB": "/absolute/path/to/sangati-mcp/data/sangati.db"
      }
    },
    "sangati-time": {
      "command": "node",
      "args": ["/absolute/path/to/sangati-mcp/src/servers/time.mjs"],
      "env": { "SANGATI_SCOPES": "time:R,time:D,time:A" }
    }
  }
}
```

On Windows, the PowerShell steps for both clients are in
[`docs/windows.md`](docs/windows.md).

Then the client sees the tools. Each tool's description starts with its scope, so the model
reads `[A act (needs a yes)] Send one message on WhatsApp` before it can call it.

The demo does exactly this with the official SDK client, in `demo/demo-business.mjs`.

## Scopes

A tool declares `R`, `D`, `A`, or a pair like `R·D` when it both reads and writes. A
connection carries a grant list:

```bash
SANGATI_SCOPES="business:R,business:D,business:A" node src/servers/business.mjs
SANGATI_SCOPES="business:R"                        node src/servers/business.mjs   # reads only
```

Enforcement is in the registry, before the handler, so no tool can forget to check. A call
without the scope returns `SCOPE_DENIED`, names the missing grant, and writes a `denied` row
to the audit log. Part 5 of the demo shows a read-only connection being refused.

If `SANGATI_SCOPES` is unset the server grants `<vertical>:R,D,A` and says so on stderr. That
is dev convenience, not a policy.

`gate:read` and `gate:owner` are the owner's side of the approval gate and are **never**
granted by default, so an agent connection cannot approve its own request.

## The approval gate

An act does not act. It stops and asks, and the ask is bound:

```
send_whatsapp_message { draft_id }
  -> APPROVAL_REQUIRED
     approval   apr_48276312
     action     send_whatsapp_message
     recipient  +919000000011
     channel    whatsapp
     expires    2026-12-10T23:35:05+05:30      (30 min, then it is dead)
     binding    sha256(vertical, tool, action, recipient, channel, words, payload)
     words      the exact body that will be sent
```

* **Bound.** The binding is a hash of those exact words, that exact recipient, that action.
  Change one word after the yes and the token stops matching: `APPROVAL_MISMATCH`, nothing
  sent. Part 4 of the demo does this on purpose.
* **Single use.** One approval, one act. A second call with the same token returns
  `APPROVAL_ALREADY_USED`.
* **Expires.** 30 minutes by default (`SANGATI_APPROVAL_TTL_MIN`). An expired approval is
  marked expired and refused.
* **Owner only.** The agent's connection cannot call `gate_decide` without `gate:owner`. The
  yes comes from the owner's side: `sangati approve <id>` on the command line, or the
  `gate_decide` tool from a console that holds `gate:owner`.

Owner side, from a terminal:

```bash
node bin/sangati.mjs pending                  # what is waiting, with the words and the number
node bin/sangati.mjs approve apr_48276312     # the tap
node bin/sangati.mjs deny apr_48276312 --note "he is coming in on Sunday"
```

### Standing rules

A standing yes can lift one act into auto, but only if it names the action, the recipient,
the limit and the expiry, and it can be revoked:

```bash
node bin/sangati.mjs standing-rule create \
  --vertical business --action send_whatsapp_message \
  --recipient +919000000015 --limit-paise 500000 \
  --expires-at 2027-01-31T23:59:59+05:30 \
  --note "Imran pays weekly, one nudge is fine"

node bin/sangati.mjs standing-rule list
node bin/sangati.mjs standing-rule revoke rule_1a2b3c4d
```

A matching rule is checked before the gate opens. When it covers a call, the act runs and the
audit row says `AUTO_STANDING_RULE` with the rule id, so the automatic action is as visible as
the manual one. A rule that has expired, or that names a different recipient, or that is over
its limit, does not match. Revoking one puts the gate straight back, which is one of the tests.

## The audit log

Every call writes exactly one row, whatever happened: read, draft, denied,
approval requested, executed, auto, switched off, rule run, error. Rows go to SQLite and are mirrored
as JSONL in `logs/audit.jsonl`.

```bash
node bin/sangati.mjs audit --last 12
```

```
2026-12-10 23:06:29 +05:30  business  send_whatsapp_message    A   APPROVAL_REQUIRED  approval=apr_f838cc8a
    APPROVAL_REQUIRED asked: send_whatsapp_message to +919000000011
2026-12-10 23:06:29 +05:30  business  gate_decide              A   EXECUTED           approval=apr_f838cc8a
    owner approved
2026-12-10 23:06:29 +05:30  business  send_whatsapp_message    A   EXECUTED           approval=apr_f838cc8a
    sent out_570bfd4e to +919000000011
```

Every tool also has a switch:

```bash
node bin/sangati.mjs switch business/send_whatsapp_message off
node bin/sangati.mjs rules off biz-dues-15d
```

A switched-off tool returns `TOOL_DISABLED` and writes a `switched_off` row. It never runs.

## The six honesty rules, and where each one lives

| # | rule | enforced in |
|---|---|---|
| 01 | every tool returns a source and a timestamp | `src/shared/envelope.mjs`: every result goes through it, and a result that cannot name a source does not ship |
| 02 | every tool says R, D or A before the agent calls it | `src/shared/registry.mjs` builds the description and the annotations; `scopes.mjs` refuses the call |
| 03 | an act is one approval, bound to those words and that recipient, and it expires | `src/shared/approval.mjs`, checked in `registry.mjs` before the handler runs |
| 04 | a standing yes must name the action, the limit and the expiry, and can be revoked in one tap | `matchStandingRule` and `createStandingRule` in `approval.mjs`; `sangati standing-rule revoke` |
| 05 | every automated run is logged, with a switch per tool | `src/shared/audit.mjs`, the `tool_switches` table, `sangati switch` and `sangati rules off` |
| 06 | no tool moves money | the ceiling is a payment link a person taps: a UPI intent link, or a Razorpay link that is created and never charged. No tool holds a card or debits an account |

## The rules

23 rules: 16 on a clock, 2 on an event, 5 that always ask. `docs/rules.md` lists all of them,
generated from the code.

```bash
node bin/sangati.mjs rules list
node bin/sangati.mjs rules run biz-dues-15d       # one digest draft per customer, nothing sent
node bin/sangati.mjs rules run-due --force        # every clock rule that is due right now
node bin/sangati.mjs runner                       # dry run: what is due, nothing written
node bin/sangati.mjs runner --live                # the same tick, for real
```

A clock rule fires on the runner: a 30 second tick, a five-field cron in the shop's own zone,
dry run by default, one run per rule per gap (45 minutes, or the rule's own `minGapMinutes`),
and the owner's switch over all of it. An event rule fires the moment the tool it names writes
something: `health-lab-report` reads the report the moment `file_new_report` files it, and
`biz-new-enquiry` drafts the reply the moment `log_new_enquiry` logs one. Every run and every
skip leaves a row: `rule_runs` for what a rule did, `runner_log` for why the runner acted.

## Tests

```bash
npm test          # 12 suites, 248 checks
node test/smoke.mjs
```

No mocks: every suite runs the real registry against a real SQLite file in a temp folder.

| suite | checks | what it proves |
|---|---|---|
| smoke | 26 | the registry, the gate, standing rules, the switches, a book started from nothing, a rule firing on a tool's event |
| tools | 31 | every tool against its own store, every result carrying source and timestamp |
| web | 25 | every page reads and writes the real store; a draft sends through the gate |
| runner | 16 | a rule fires on the clock, a rule with its own gap fires on its gap, dry run writes nothing, the switch wins |
| http | 18 | per-client tokens, scope enforcement, revocation, session binding |
| connectors | 17 | mapping, dry run, commit, idempotency, xlsx, Sheets, Tally |
| common | 18 | email, form filling, registration, every external leaf refusing cleanly |
| finance | 22 | the statement, bills, budgets, the forecast, the providers |
| everyday | 19 | documents, bills, vendors, and what refuses by name |
| people | 21 | contacts, dates, drift, promises, drafts, one-yes sending, the CSV and thread-log import |
| time | 14 | the calendar, the plan, the reminders, the leaves |
| health | 20 | medicines, reports (a sealed file opened with its key), bookings, sharing, the rules |

## The demo

`node demo/demo-business.mjs` runs against the real server over stdio, five parts:

1. connect, see the business tools (26 vertical, 3 gate), read the unpaid invoices
2. draft the Hindi reminder for the oldest one, then watch the gate stop the send
3. the agent tries to approve its own request and is refused; the owner approves from the CLI;
   the send goes through; the same token a second time is refused
4. the owner approves a second draft, someone edits the words, the send is caught by
   `APPROVAL_MISMATCH`; the audit log for all of it
5. the daily dues rule drafts reminders and sends none; a read-only connection is refused; a
   wrong argument is refused by name rather than answered with an invented invoice

`demo/walkthrough/` is the longer recording: a fresh book with no customers at all, and a first
session in which the owner adds a customer, adds a stock line and writes a first invoice
entirely through the agent. `bash demo/demo-cli.sh` produces the registry, rules and audit
views.

## What needs a key

Nothing is required. Every external service is optional, and without its credential it refuses
with `NOT_CONFIGURED`, names the variable it wants, and leaves the rest of the tree working:
WhatsApp delivery, Resend email, Razorpay links, Google reads and writes, Notion or Airtable
lists, Zapier actions, a Google Sheet sync. `docs/status.md` has the full table, and
`.env.example` has every variable in one place.

## What is honest but limited

1. **Nothing is sent to a real person by default.** The outbox is honest: it holds the exact
   request that would have been posted. The WhatsApp Cloud API path is written and has not
   been run against a live account.
2. **The time vertical has never run against Google.** The proxy to Google's own Calendar and
   Tasks MCP servers is written, and the vertical runs on its own store without it.
3. **Tally needs Tally on the machine.** The XML reader refuses by name anywhere else.
4. **A photo of a bill needs an OCR engine this build does not carry**, and says so.
5. **Drafts are templates.** No model writes the words yet. The gate works either way, because
   it binds whatever words are in the draft.
6. **The runner is a process, not a daemon.** `sangati runner --live` (or the automation page)
   is what makes the clock run; nothing schedules itself.
7. **Delivery receipts and replies are not read.** `read_delivery_results` reads our own
   outbox. The WhatsApp webhook is not wired, and the tool says so.

## Data

`data/sangati.db` is created on first run and gitignored, as are `outbox/` and `logs/`. All
seed data is fictional: a made-up shop, made-up customers, phone numbers in a block that
belongs to nobody. There is no real person's data anywhere in this repo.

No tool moves money. A payment link is the ceiling, and a person taps it.
