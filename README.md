# Sangati MCP

Six MCP servers, one per vertical, built from the 10 December plan: 51 tools, each marked
R (read), D (draft) or A (act, needs a yes), plus 23 automation rules and the six honesty
rules that keep the tree honest.

One repo, a shared package, and one vertical that actually runs on a real store.

**What works end to end today:** the business vertical. A shop's dues in SQLite, three tools
on top of them (read the unpaid invoices, draft a reminder, send it after one yes), a Hindi
reminder in the demo, and an audit line for every call. The time vertical wraps Google's own
Calendar and Tasks servers instead of rebuilding them, written but not exercised without an
OAuth token. The other four verticals are declared, honest stubs: they refuse to run and say
what is blocking them.

```
npm install
npm run demo        # the whole loop, five parts, against the real server
npm test            # 18 checks on the honesty rules
```

Node 22.5 or newer (for `node:sqlite`, so there is no native build step and no database to
install). Nothing else is needed for the demo.

---

## What is in here

```
src/shared/          the framework, once
  registry.mjs       the only place a tool is declared and dispatched
  scopes.mjs         R / D / A, grant parsing, enforcement
  approval.mjs       the gate: bound, single-use, expiring; standing rules
  audit.mjs          one row per call, plus per-tool switches
  envelope.mjs       every result carries source + timestamp + status
  rules.mjs          the 23 automation rules and a small cron matcher
  db.mjs             SQLite, schema, paths anchored to the repo
  transports.mjs     outbox (default) or WhatsApp Cloud API
  upstream.mjs       proxy to Google's remote MCP servers
  verticals.mjs      the six, in the plan's order

src/verticals/       the tools themselves, one file per vertical
src/servers/         six thin stdio servers, one file each
bin/sangati.mjs      the command line: seed, registry, rules, audit, approve, switches, docs
demo/                the demo, its transcript, and the screenshots
test/smoke.mjs       18 checks that the rules hold
docs/tools.md        all 51 tools, generated from the registry
docs/rules.md        all 23 rules, generated from the registry
```

## Run it

```bash
npm install                 # one dependency: @modelcontextprotocol/sdk
node bin/sangati.mjs seed   # writes data/sangati.db with the demo shop
node bin/sangati.mjs registry          # all 51 tools, scope and build state
node bin/sangati.mjs registry --vertical business --schemas
node demo/demo-business.mjs            # the loop, parts 1 to 5
node test/smoke.mjs                    # 18 checks
```

The demo reseeds the shop and clears the gate and audit tables each time, so it is repeatable.

## Run a server

Each server speaks MCP over stdio. One file, one vertical:

```bash
node src/servers/business.mjs
node src/servers/finance.mjs
node src/servers/time.mjs
node src/servers/health.mjs
node src/servers/people.mjs
node src/servers/everyday.mjs
# or
node bin/sangati.mjs serve business
```

Nothing prints to stdout except the MCP protocol. Diagnostics go to stderr.

## Connect a client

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

Every call writes exactly one row, whatever happened: read, draft, denied, stub,
approval requested, executed, auto, switched off, rule run. Rows go to SQLite and are mirrored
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

## The business vertical

A real store, not a mock. `data/sangati.db`:

```
biz_customers   6 rows     name, phone, language (hi/en), notes
biz_invoices    8 rows     number, dates, amount in paise, paid in paise, status
biz_payments    3 rows     what was actually received
biz_stock       8 rows     qty, reorder point, cost, supplier
biz_suppliers   3 rows
biz_drafts      drafts we composed, with the exact body
biz_outbox      what we sent, with the exact Cloud API payload
```

Seeded shop: Sharma General Store, Sector 15 Market, Faridabad. Six customers, 8 invoices
(7 unpaid, 2 part paid), 3 stock lines below their reorder point. All of it fictional. The
phone numbers are in the `+91 90000 000xx` block and belong to nobody.

The loop the plan asks for, in three tools:

| step | tool | scope | what it does |
|---|---|---|---|
| 1 | `read_unpaid_invoices` | R | every invoice with money still due, oldest first, with days past due and the customer |
| 2 | `draft_followup_message` | D | composes the reminder from the shop's own facts, in the customer's language, and stores it. Sends nothing |
| 3 | `send_whatsapp_message` | A | sends exactly that draft to exactly that number, after one bound yes |

The plan calls step 2 "Draft a follow-up message". Given an `invoice_id` it writes a dues
reminder; without one it writes a plain follow-up. That keeps the vertical at the plan's 12
tools instead of inventing a thirteenth.

Also real: `check_stock_level`, `draft_invoice`, `draft_broadcast`, `log_new_enquiry`.
Partial, with the gap named in the tool and in `docs/tools.md`: `read_customer_history` (no
WhatsApp export), `draft_purchase_order` and `compare_supplier_rates` (only what the shop
typed in), `read_delivery_results` (no delivery webhook).

Drafts are templates filled from the store, not model-written prose. That is on purpose: an
approval is bound to exact words, and words that are reproducible can be checked.

### Where a "send" actually goes

Default transport is the **outbox**. `send_whatsapp_message` writes the exact Cloud API payload
to `outbox/<timestamp>-<id>.json`, records the row in `biz_outbox`, and returns
`delivery_status: in_outbox`. Nothing leaves the machine. That is a real, audited delivery
record and a real approval, but it is not a WhatsApp message.

Set `SANGATI_TRANSPORT=whatsapp_cloud` plus `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` and
the same code posts to `graph.facebook.com/v21.0/{phone_id}/messages`. That path is written
against Meta's documented text-message body. **It has not been run against a live account in
this build**, because there are no credentials here.

## The time vertical

Five of its seven tools wrap Google's own remote MCP servers, which is what the plan says to do
instead of rebuilding Calendar and Tasks:

```
Calendar  https://calendarmcp.googleapis.com/mcp/v1
Tasks     https://tasksmcp.googleapis.com/mcp/v1
```

`src/shared/upstream.mjs` connects with the SDK's Streamable HTTP client and calls the
upstream tool, then puts the answer in our envelope with our source and our timestamp.
Upstream tool names come from Google's own reference: `list_events`, `create_event`,
`update_event`, `list_tasks`, `create_task`.

```bash
export SANGATI_GOOGLE_ACCESS_TOKEN="$(gcloud auth print-access-token)"
node bin/sangati.mjs upstream      # says whether each upstream is configured
node src/servers/time.mjs
```

Set `SANGATI_CALENDAR_CMD` or `SANGATI_TASKS_CMD` instead to spawn a local server over stdio.

**Honest limit:** the proxy is written and typechecked against the documented tool names, but
no call has been made with a live Google token in this build, and Google's servers use MCP form
elicitation for some actions, which this client does not implement. Treat the time vertical as
wired, not proven. `create_or_move_event` and `create_task` still stop for one yes before they
reach Google, because the gate is ours and sits in front of the upstream call.

## The 23 automation rules

18 may run themselves, 5 always ask. `docs/rules.md` lists all of them.

Three run for real, all in business:

```bash
node bin/sangati.mjs rules run biz-dues-15d      # one digest draft per customer, 0 sent
node bin/sangati.mjs rules run biz-stock-reorder # one PO draft per supplier with a short line
node bin/sangati.mjs rules run-due --force       # every AUTO rule that is due right now
```

The other 20 are declared with the reason they cannot run yet, and running one says
`not_built` rather than pretending. The five ASK rules return `ask_only`: they exist to name
the thing that always stops for a yes, and they never run themselves.

## The six honesty rules, and where each one lives

| # | rule | enforced in |
|---|---|---|
| 01 | every tool returns a source and a timestamp | `src/shared/envelope.mjs`, every result goes through it; a stub returns `source: "none yet (stub)"` rather than a fake one |
| 02 | every tool says R, D or A before the agent calls it | `src/shared/registry.mjs` builds the description and the annotations; `scopes.mjs` refuses the call |
| 03 | an act is one approval, bound to those words and that recipient, and it expires | `src/shared/approval.mjs`, checked in `registry.mjs` before the handler |
| 04 | a standing yes must name the action, the limit and the expiry, and can be revoked in one tap | `matchStandingRule` and `createStandingRule` in `approval.mjs`; `sangati standing-rule revoke` |
| 05 | every automated run is logged, with a switch per tool | `src/shared/audit.mjs`, `tool_switches` table, `sangati switch` and `sangati rules off` |
| 06 | no tool moves money | there is no payment tool. The finance and everyday verticals declare a payment link as the ceiling and none of them is built |

## What is real, what is partial, what is a stub

All 51 tools are declared with a name, a scope, an input schema and a source. `docs/tools.md`
has the full table, generated from the registry so it cannot drift.

| vertical | tools | real | partial | upstream | stub |
|---|---|---|---|---|---|
| Business and entrepreneurship | 12 | 7 | 4 | 0 | 1 |
| Financial management | 4 | 0 | 0 | 0 | 4 |
| Time and productivity | 7 | 0 | 1 | 4 | 2 |
| Health and wellbeing | 11 | 0 | 0 | 0 | 11 |
| People and relationships | 8 | 0 | 0 | 0 | 8 |
| Everyday operations | 9 | 0 | 0 | 0 | 9 |
| **total** | **51** | **7** | **5** | **4** | **35** |

The plan's own count, kept for comparison: 9 usable today, 8 close, 34 ours to build. The
numbers differ because the plan judged each tool against the outside world (does a vendor API
exist), and this build judged it against what is actually running here. Where the plan said
"ours to build" and a local store made it possible, it got built. Where the plan said "usable
today" and it needs the owner's OAuth, it is declared and stubbed.

A stub is not an empty promise. Called, it returns:

```json
{ "status": "stub", "ok": false,
  "error": { "code": "NOT_IMPLEMENTED",
             "blocked_on": "No billing vendor API. Tally exposes a local interface; Vyapar and Marg have no verified public API for a shop this size." },
  "source": "none yet (stub). Planned source: the shop's billing system (Tally local interface, or Vyapar / Marg if access is granted)" }
```

It never returns invented data, and it never opens an approval. Both are checked in the tests.

## The demo

`node demo/demo-business.mjs` runs against the real server over stdio. Five parts:

1. connect, see the 15 tools (12 vertical, 3 gate), read the 7 unpaid invoices
2. draft the Hindi reminder for the oldest one, then watch the gate stop the send
3. the agent tries to approve its own request and is refused; the owner approves from the CLI;
   the send goes through; the same token a second time is refused
4. the owner approves a second draft, someone edits the words, the send is caught by
   `APPROVAL_MISMATCH`; the audit log for all of it
5. the daily dues rule drafts four reminders and sends none; a read-only connection is refused;
   a stub says `NOT_IMPLEMENTED`

Screenshots of that run are in `demo/screenshots/`, with the approval moment in
`03-the-approval-moment.png` and the audit rows in `04-mismatch-and-audit.png`.
`bash demo/demo-cli.sh` produces the registry, rules and audit views in `06-command-line.png`.

## Tests

```bash
node test/smoke.mjs
```

18 checks against the real registry and the real store, no mocks: counts, that every tool
declares scope and source, that a stub declares what blocks it, that a read carries a source
and a timestamp, scope denial for D and A, that an act stops and asks, that sending before the
yes is refused, that the send records where it went, single use, mismatch, standing rule
lifting one act and revocation restoring the gate, the switch, and that a stub never opens an
approval.

## What is not done

In order of how much it would hurt:

1. **Nothing is sent to a real person.** The outbox is honest but it is not WhatsApp. The Cloud
   API path needs credentials and a live test.
2. **The time vertical has never run against Google.** Written, not proven. Form elicitation is
   not implemented.
3. **No OAuth on our own servers.** The plan says HTTP with OAuth so each user connects their
   own account. This build is stdio, one process per client, with scopes from an env var. The
   scope and approval model is real; the transport and the login are not.
4. **Four verticals are stubs.** Health is deliberate: a health record should not be written
   to an unencrypted demo database, so its store does not exist yet. Finance and everyday wait
   on bank and vendor sources that do not have APIs.
5. **Drafts are templates.** No model writes the words yet. The gate works either way, because
   it binds whatever words are in the draft.
6. **The scheduler is a cron matcher, not a daemon.** `sangati rules run-due` is meant to be
   called by cron or a timer; nothing runs in the background here.
7. **Delivery receipts and replies are not read.** `read_delivery_results` reads our own
   outbox. The WhatsApp webhook is not wired.

## Data

`data/sangati.db` is gitignored and created on first run. `outbox/` and `logs/` are gitignored
too. All seed data is fictional: a made-up shop, made-up customers, phone numbers in a block
that belongs to nobody. There is no real person's data anywhere in this repo.

No tool moves money. A payment link is the ceiling, and even that is not built.
