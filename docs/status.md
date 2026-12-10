# What is real, and what needs his credentials

Written 11 December 2026 for the 23 December demo. Every line is checked against
the code and the tests, not against the plan.

## The rule that shapes all of this: no required paid dependency

Nothing the platform needs is paid. The store is SQLite in one file, the servers
are Node and the MCP SDK, the gate, the audit log, the runner, the importer, the
billing tool and the form and registration tools all run with no key at all.

Every external service is optional. With no credential it refuses with
`NOT_CONFIGURED`, names the exact variable it wants, and the rest of the tree keeps
working:

| what | without a key | with a key |
|---|---|---|
| WhatsApp send | the outbox holds the exact Cloud API request; nothing leaves the machine | `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` posts to Meta |
| Email send | the outbox holds the exact Resend request | `RESEND_API_KEY` posts to Resend |
| Payment link | the shop's own UPI intent link, which a person taps | `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` creates a Razorpay link (never a charge) |
| Google reads and writes | `NOT_CONFIGURED`, naming `GOOGLE_ACCESS_TOKEN` | reads Gmail, Sheets, Drive, Calendar, Tasks, Docs; writes after a yes |
| Zapier actions | `NOT_CONFIGURED`, naming `ZAPIER_MCP_URL` | runs the connected app action |
| Notion / Airtable | `NOT_CONFIGURED`, naming both configurations | reads and appends one row after a yes |
| Google Sheets connector | `NOT_CONFIGURED`, naming `GOOGLE_SHEETS_ACCESS_TOKEN` | syncs a sheet through the importer contract |
| Tally XML | refuses: needs a machine with Tally installed | same parser, pointed at the shop's Tally |

A paid tier is switched on when a customer is already paying, never before. That
is why the outbox is a first-class transport and not a fallback: the demo, the
tests and the audit trail are the same either way.

## Tests

`npm test` runs seven suites: 131 checks, all green.

| suite | checks | what it proves |
|---|---|---|
| smoke | 20 | the registry, the gate, standing rules, the switches, no stubs anywhere |
| tools | 31 | every tool against its own store, every result carrying source and timestamp |
| web | 16 | every billing page reads and writes the real store; a draft sends through the gate |
| runner | 11 | a rule fires on the clock, dry run writes nothing, the switch wins |
| http | 18 | per-client tokens, scope enforcement, revocation, session binding |
| connectors | 17 | mapping, dry run, commit, idempotency, xlsx, Sheets, Tally |
| common | 18 | email, form filling, registration, and every external leaf refusing cleanly |

## The business vertical: complete

23 tools, 0 stubs.

| group | tools | state |
|---|---|---|
| the shop's book | read_unpaid_invoices, read_customer_history, check_stock_level, compare_supplier_rates, read_delivery_results | real |
| drafting | draft_followup_message, draft_invoice, draft_purchase_order, draft_broadcast | real |
| acting, behind the gate | create_invoice_in_billing, log_new_enquiry, send_whatsapp_message | real |
| the common layer | draft_email, send_email, fill_form, register_person | real |
| external leaves | zapier_action, google_read, google_write, payment_link, list_store_read, list_store_append, fetch_page | real; every one except `fetch_page` and the UPI path of `payment_link` needs a key |

The billing tool on the same store: dashboard, invoices (list, detail, new, record
payment), customers (list, detail), stock, suppliers and rates, messages (drafts,
approve and send, forms, registrations, outbox, enquiries, purchase orders),
automation (rules, switches, runner log, run history), connectors (sources, dry
run, commit, problems, history).

The runner: ticks every 30 seconds, dry run by default, `--live` to act, one run
per rule per 45 minutes, per-rule switch, every tick and run on the record.

The gate: an act stops with `APPROVAL_REQUIRED` bound to the exact words and the
exact recipient; the owner's yes is recorded, expires, and cannot be replayed.

## The other five verticals: parked, as instructed

Their tools run against their own stores. The registry reports 62 tools in the
tree: 57 real, 5 partial, 0 stubs. The partials name their gap in their own
result: a photographed bill needs OCR, a live provider quote needs the provider,
two message drafts need a fuller phone book, a delivery receipt needs the Cloud
API. They are not finished to the business bar; they start next.

## Running it

```bash
npm test                       # 131 checks
bash demo/run-demo.sh          # the whole business vertical from a clean database, one command
sangati web                    # the billing tool on 127.0.0.1:7788
sangati runner [--live]        # the clock for the AUTO rules
sangati import vyapar [--commit]
sangati connectors
sangati http                   # the same servers over HTTP, with tokens and scopes
```

`demo/run-demo.sh` throws away its own database and outbox first, then imports a
Vyapar export, runs the dues rule, sends one WhatsApp and one email through the
gate into the outbox, fills a form, registers a person with their consent, and
builds a payment link. It needs no credential.
