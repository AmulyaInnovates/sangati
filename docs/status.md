# What is real, and what needs his credentials

Written 11 December 2026, for the 23 December demo. Every line here is checked
against the code and the tests, not against the plan.

`npm test` runs five suites: 96 checks, all green. They are: the framework and the
gate (20), every tool against its own store (31), the billing pages (16), the
automation runner (11), and the HTTP transport with its login layer (18).

## The business vertical: complete

| what | state | how it works | needs credentials |
|---|---|---|---|
| The shop's book | real | SQLite at `data/sangati.db`: customers, invoices, invoice lines, payments, stock, suppliers, supplier rates, purchase orders, enquiries, drafts, outbox | no |
| 12 business tools | real, 0 stubs | read unpaid invoices, read a customer's history, check stock, compare supplier rates, read delivery results, draft a follow-up, draft an invoice, draft a purchase order, draft a broadcast, create an invoice in billing, log an enquiry, send a WhatsApp message | no, except the last one (below) |
| The billing tool | real | `sangati web` on 127.0.0.1: dashboard, invoices (list, detail, new), customers (list, detail), stock, suppliers and rates, messages, automation. Same store the tools use, so a page and a tool cannot disagree | no |
| The approval gate | real | an act stops with `APPROVAL_REQUIRED`, bound to the exact words and recipient; the owner approves by `sangati approve <id>` or in the tool; the approval expires and cannot be replayed | no |
| The audit log | real | every call, every refusal, every rule run: caller, scope, decision, code, in SQLite and in `logs/audit.jsonl` | no |
| The automation runner | real | `sangati runner`: ticks every 30s, runs the AUTO rules whose cron matches, dry run by default, per-rule on/off, one run per 45 minutes, every tick and run on the record | no |
| The business rules | 2 on a clock, 1 on an event | dues older than 15 days become one draft reminder per customer (daily 8am); stock below the reorder point becomes a drafted purchase order (Monday 9am); a new enquiry is logged with a reply drafted (fires on the enquiry, so the runner cannot start it) | no |
| Sending a message | real, as far as it can be | a draft the rules wrote sits on the Messages page with an Approve-and-send button; the tap goes through the same gate an agent meets and lands in the outbox | only the last hop (below) |
| Sending the message | **needs credentials** | the outbox transport writes a real, audited record and posts nothing; `SANGATI_TRANSPORT=whatsapp_cloud` switches to Meta's endpoint and is written but has never run against a live account | WhatsApp Cloud API token and phone number id |

The only piece of the business domain that is not live is the last one. That is
his to give, not mine to fake.

## The other five verticals: parked, as instructed

Their tools exist and run against their own stores (finance, time, health, people,
everyday), and the registry reports 51 tools with 46 real, 5 partial and 0 stubs.
Five are partial, and each says in its own result what it lacks:

- `read_bill`: reads a text bill; a photographed bill needs OCR.
- `compare_service_providers`: compares what is in the local store; a live quote needs the provider.
- `draft_birthday_message` and `draft_message_to_one_person`: the words are real, the phone book entry is thin.
- `read_delivery_results`: reads the outbox; a real delivery receipt needs the Cloud API.

They are not finished to the business bar. They start tomorrow.

## What needs his credentials, in one list

| capability | what is written | what is missing |
|---|---|---|
| Live WhatsApp send | `src/shared/transports.mjs` posts to `graph.facebook.com/v21.0/<phone id>/messages` | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and a verified sender |
| Google Calendar and Tasks | the time vertical's tools are written against Google's own MCP server | a Google account, OAuth client, and the scopes |
| Gmail and Drive | the everyday vertical reads local files; Gmail and Drive tools are declared | Google OAuth |
| Resend (email) | the message drafts are real; the send path is the outbox | a Resend key and a verified domain |
| Photo bills (OCR) | `read_bill` handles text | an OCR provider key |

## Running it

```bash
npm test                      # 96 checks
sangati web                   # the billing tool, 127.0.0.1:7788
sangati runner                # the clock, dry run
sangati runner --live         # the clock, rules act
sangati runner --once --at 08:00   # one tick with the clock set, for a demo
sangati http                  # the same six servers over HTTP, with tokens
sangati token create --label laptop --scopes business:R,business:D
```

`--at` moves only the runner's idea of the clock, and it says so on every line it
writes. The real clock is on the same line, so nobody can mistake the two.
