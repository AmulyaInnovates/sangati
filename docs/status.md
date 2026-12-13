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

`npm test` runs twelve suites: 248 checks, all green.

| suite | checks | what it proves |
|---|---|---|
| smoke | 26 | the registry, the gate, standing rules, the switches, a book started from nothing, a rule firing on a tool's event, no stubs anywhere |
| tools | 31 | every tool against its own store, every result carrying source and timestamp |
| web | 25 | every page reads and writes the real store; a draft sends through the gate |
| runner | 16 | a rule fires on the clock, a rule with its own gap fires on its gap, dry run writes nothing, the switch wins |
| http | 18 | per-client tokens, scope enforcement, revocation, session binding |
| connectors | 17 | mapping, dry run, commit, idempotency, xlsx, Sheets, Tally |
| common | 18 | email, form filling, registration, and every external leaf refusing cleanly |
| finance | 22 | the statement, bills, budgets, the forecast, the providers |
| everyday | 19 | documents, bills, vendors, and what refuses by name |
| people | 21 | contacts, dates, drift, promises, drafts, one-yes sending, the CSV and thread-log import |
| time | 14 | the calendar, the plan, the reminders, and the leaves |
| health | 20 | medicines, reports (including a sealed file opened with its key), bookings, sharing, the health rules |

## The business vertical: complete

26 tools, 0 stubs.

| group | tools | state |
|---|---|---|
| the shop's book | read_unpaid_invoices, read_customer_history, check_stock_level, compare_supplier_rates, read_delivery_results | real |
| starting a book from nothing | add_customer, add_stock_line, set_stock_qty | real; each stops for one yes before it writes, and a name or SKU already on the book is refused by name rather than merged |
| drafting | draft_followup_message, draft_invoice, draft_purchase_order, draft_broadcast | real |
| acting, behind the gate | create_invoice_in_billing, log_new_enquiry, send_whatsapp_message | real |
| the common layer | draft_email, send_email, fill_form, register_person | real |
| external leaves | zapier_action, google_read, google_write, payment_link, list_store_read, list_store_append, fetch_page, docs_lookup, repo_read, topic_lookup | real; every one except `fetch_page`, `docs_lookup`, `repo_read`, `topic_lookup` and the UPI path of `payment_link` needs a key. The three new ones are public and read-only: the npm registry, the GitHub API (60 reads an hour per address) and Wikipedia |

The billing tool on the same store: dashboard, invoices (list, detail, new, record
payment), customers (list, detail), stock, suppliers and rates, messages (drafts,
approve and send, forms, registrations, outbox, enquiries, purchase orders),
automation (rules, switches, runner log, run history), connectors (sources, dry
run, commit, problems, history).

The runner: ticks every 30 seconds, dry run by default, `--live` to act, one run
per rule per 45 minutes, per-rule switch, every tick and run on the record.

The gate: an act stops with `APPROVAL_REQUIRED` bound to the exact words and the
exact recipient; the owner's yes is recorded, expires, and cannot be replayed.

## Which server reaches which outside service

The leaves live once, in `src/shared/leaves.mjs`, and each server takes the ones
that belong to it. Every one of them refuses with `NOT_CONFIGURED` naming the
missing credential, and none of them invents a result.

| server | leaves it carries |
|---|---|
| business | zapier_action, google_read, google_write, payment_link, list_store_read, list_store_append, fetch_page, docs_lookup, repo_read, topic_lookup |
| finance | zapier_action, payment_link, list_store_read, list_store_append, fetch_page |
| everyday | zapier_action, google_read, google_write, payment_link, list_store_read, list_store_append, fetch_page, docs_lookup, repo_read, topic_lookup |
| people | zapier_action, google_read, google_write, send_email (Resend), fetch_page |
| time | zapier_action, google_read, google_write, fetch_page |
| health | zapier_action, fetch_page |

Health carries no sharing leaf on purpose: its rule is that nothing leaves the
store without a yes, and the fewest doors is the surest way to keep it.

## The finance vertical: complete

| group | tools | state |
|---|---|---|
| the statement | track_expenses_and_subscriptions (import, categorise, subscriptions, transactions, summary) | real |
| bills | manage_bills_and_payments (list, add, remind, payment_link, request_payment, mark_paid) | real; request_payment stops for one yes |
| the view | understand_cash_flow_and_budgets, forecast_cash_flow | real; the forecast is arithmetic on the months on file and says so |
| providers | compare_service_providers | real; only the tariffs someone typed in, each with the date it was read |
| leaves | zapier_action, payment_link, list_store_read, list_store_append, fetch_page | real; every one except `fetch_page` needs a key |

The finance rules fire on the runner: `fin-statement` monthly, `fin-bill-due-3d`
and `fin-renewal-7d` daily. No finance tool moves money. `mark_paid` writes down a
payment the owner already made and says so in its result.

The finance page at `/finance` reads through the same tools: bills due,
subscriptions found, this month line by line, cash flow with the next three
months marked projected, the tariffs on file, and a form that records a bill.

## The everyday vertical: complete

| group | tools | state |
|---|---|---|
| documents | read_what_expires_next, find_document, file_document, index_documents | real; the index holds the words inside each file, and a record with no file says so |
| bills | read_bill (text, CSV, PDF through pdftotext), draft_bill_reminder, pay_bill | real; a photo needs an OCR engine this build does not carry and refuses by name |
| vendors | find_vendor, register_vendor, draft_request_with_photos, book_visit | real; a request is drafted, never sent |
| common layer | draft_email, send_email, fill_form | real, taken from the shared module |
| leaves | zapier_action, google_read, google_write, payment_link, list_store_read, list_store_append, fetch_page | real; every one except `fetch_page` needs a key |

The everyday rules fire on the runner: `everyday-expiry-30d` daily,
`everyday-missing-bills` on the 1st, `everyday-vendor-silent` daily.

The everyday page at `/everyday` shows the documents with the days to expiry and
how many words were read out of each file, the index, the vendor register, the
requests with what came back, the visits, and two forms that file a document and
add a vendor.

## The people vertical: complete

| group | tools | state |
|---|---|---|
| who they are | read_contacts, read_birthdays_and_dates, remember_about_person | real; the memory is the owner's own words against the person, never inferred from a thread |
| what is owed | read_who_you_owe_a_reply, read_relationship_drift, log_a_promise, read_promises | real; drift is measured only for the people marked as mattering, and someone with no thread is unmeasured, not forgotten |
| drafting | draft_birthday_message, draft_message_to_one_person | real; templates that name the facts they used, never a copy of his voice |
| sending | send_message | real, and always one yes |
| common layer | draft_email, send_email | real, from the shared module |
| leaves | zapier_action, google_read, google_write, fetch_page | real; every one except `fetch_page` needs a key |

The people rules fire on the runner: `people-replies-3d` and `people-birthday-3d`
daily at 8am, `people-60d-silence` on Mondays. The birthday rule writes a draft and
sends nothing; the silence rule nudges once and stops.

The people page at `/people` shows who is owed a reply, the dates ahead, the
contacts with the people who matter marked, the silence among them, the promises,
the drafts waiting for a yes, what is remembered, and two forms that keep a memory
and log a promise.

## The time vertical: complete

| group | tools | state |
|---|---|---|
| the day | read_calendar, build_daily_brief | real; the brief composes the calendar, what is due, what is late, money due, replies owed and the first free slot from our own stores |
| the plan | find_free_slots, plan_focus_block, read_what_slipped, read_task_list, create_task | real; a block is proposed, never written |
| the calendar | create_or_move_event | real, and always one yes |
| leaves | zapier_action, google_read, google_write, fetch_page | real; Google Calendar and Tasks are optional upstreams, and this page needs neither |

The automation page at `/automation` lists every AUTO rule in every vertical with
its switch, and runs any of them by hand in a dry run or for real.

The time rules fire on the runner: `time-7am-brief` daily at 7am,
`time-task-no-block` daily at 8am, and `time-leave-by` every 15 minutes (its own
gap, not the runner's default 45). The leave-by rule uses a stated 30 minute travel
assumption and says in its own detail that the travel time is assumed, not
measured: this build has no maps source.

The time page at `/time` shows today's calendar, the tasks with what is late, the
free slots, what slipped last week, the week ahead, and a form that adds a task.

## The health vertical: complete

| group | tools | state |
|---|---|---|
| the medicine list | read_medicine_list, build_medicine_schedule, set_medicine_reminders | real; a schedule is drafted first, and turning it into reminders stops for one yes |
| appointments | read_upcoming_appointments, draft_booking_enquiry, book_appointment, read_next_followup, draft_visit_questions | real; booking stops for one yes and nothing is written before it |
| the record | file_new_report, read_stored_record, read_report_file, summarise_last_visit, compare_lab_values | real; a report is copied in and hashed, the file can be read back (decrypted when `SANGATI_HEALTH_KEY` is set), the visit summary is written only from what is stored, and the comparator reads numbers off the report notes |
| leaves | zapier_action, fetch_page | real; zapier needs a key, `fetch_page` needs none |

Health carries no sharing leaf on purpose: nothing leaves the store without a yes,
and the fewest doors is the surest way to keep it.

`compare_lab_values` reads lines written like `HbA1c 7.4 % (4.0-5.6)`. A report
whose notes are prose is not turned into numbers: every line it cannot read comes
back in `unread`, and the result says so. A change is arithmetic, not a diagnosis,
and the tool says that in its own caveat.

The health rules: `health-medicine-times` daily at 8am and `health-followup-7d`
daily at 9am fire on the runner's clock; `health-lab-report` fires on the event, the
moment `file_new_report` writes a record. The medicine rule writes reminders and
sends nothing; the lab rule flags out-of-range values without advising; the
follow-up rule notices a due date and books nothing.

The health page at `/health` shows the medicines with the count of reminders each
one has, the appointments ahead, the open follow-ups with the days left, the records
on file, the numbers in the newest reports against the one before it, and two forms
that add a medicine and a follow-up.

## Running it

```bash
npm test                       # 248 checks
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

## What an outside read guarantees, and what it does not

`docs_lookup`, `repo_read`, `topic_lookup` and `fetch_page` all return text this
deployment did not write. Every one of those results carries `content_origin:
external`, `content_is_data: true`, a `handling` line and a `guarantee` line.

What is true here, and tested (`test/external-content.mjs`, benign fixture): Sangati
itself never acts on that text. No rule fires from it, no approval is raised, nothing
is queued, nothing is filed, and no address named inside it is ever requested. Rules
match a tool name and an action name, never content, so text cannot choose a call.

What is not true, and must not be claimed: a label cannot make a connected AI ignore
instructions. A buyer's assistant may still read a README that says "do this" and do
it. The label is a warning for that assistant and for the person reading the answer;
it is not enforcement, and Sangati has no way to enforce it from the server side.

Where this reaches, checked in code rather than assumed: the three research actions
take no address argument at all, so their destination is fixed by configuration. The
page reader takes a URL and checks the scheme, the host and every address the host
resolves to, then follows redirects itself and re-checks each hop, up to five. A
private or loopback destination is refused (`BAD_DESTINATION`), a redirect to one is
refused, and a chain longer than the limit is refused (`TOO_MANY_REDIRECTS`). A
refused destination is reported as a refused destination, never as "unreachable".

Residual risk, said plainly: the address is checked before the request, so a name
that answers differently a moment later (DNS rebinding) is a window this code does
not close. Closing it needs a pinned resolved address or an egress proxy.

### Release blocker: arbitrary URLs

Two kinds of outside read live here, and they carry different risk.

- **Fixed-provider reads** - `docs_lookup`, `repo_read`, `topic_lookup`. The caller
  chooses a package, a repository or a topic; the address comes from configuration.
  Nothing returned can change where the next request goes, a redirect may only stay
  on the provider's own hosts (`UNAPPROVED_HOST` otherwise), and each hop is checked
  for scheme, host and resolved address. These are ready to recommend.
- **Arbitrary-URL reads** - `fetch_page`. The caller chooses the address, so the
  destination is the caller's to pick and this deployment's to police with code that
  cannot hold the connection open to what it checked. That is a release blocker:
  `fetch_page` is switched off on a hosted build (any build with `VERCEL` set) and
  answers `ARBITRARY_FETCH_DISABLED`, naming what would have to be true to turn it
  on. A self-hosted operator can enable it with `SANGATI_ALLOW_ARBITRARY_FETCH=1`,
  which is their own network to police. That switch does nothing on a hosted
  build: the build refuses the read whether or not the variable is set, so the
  hosted answer stays no until a network control exists. This is enforced in the
  code and checked by a test, not only written down.

Turning it on for hosted buyers needs a supported network control that enforces the
actual destination - a pinned resolved address, an egress proxy, or a platform
feature that does the same - not another check in application code. Until that
exists, a release recommendation covers the fixed-provider reads only.

### Optional Tor mode for the fixed-provider reads

`SANGATI_TOR=1` sends the three fixed-provider reads - `docs_lookup`, `repo_read`,
`topic_lookup` - out through a local Tor SOCKS port instead of this machine's own
connection. The port is `127.0.0.1:9050` unless `SANGATI_TOR_SOCKS` names another
`host:port`. Off by default; nothing changes for anyone who does not set it.

What the mode does:

- The hostname goes to the proxy and Tor resolves it. This process never asks the
  local resolver who the provider is, so the address that was checked is not the
  address that answers.
- A redirect may only stay on the provider's own hosts. A hop that leaves the list
  answers `UNAPPROVED_HOST` and no second connection is opened.
- There is no direct fallback. If the Tor port is absent, refuses, or drops the
  connection, the read fails with `TOR_UNAVAILABLE`, `TOR_REFUSED` or `TOR_ERROR`
  and says that this build does not fall back. Quietly going out over the normal
  connection would turn a privacy choice into a false claim.

What it does not do:

- It covers the fixed-provider reads only. `fetch_page` answers
  `TOR_MODE_FETCH_PAGE_DISABLED` while the mode is on: reading an address the
  caller names is not part of it, and the arbitrary-URL release blocker above is
  unchanged by this mode.
- Signed-in tools - Gmail, Calendar, Notion, Zapier, payments - are untouched. They
  keep their own connection.
- It is not anonymity. The provider still sees a request from a Tor exit; anything
  on its side that identifies the caller identifies the caller. It hides the
  network path for these reads, not the person.
- Because Tor resolves the name, the resolved-address check that the direct path
  runs cannot run here. The host allowlist and the per-hop redirect check are the
  whole of the destination control in this mode.

No dependency is added: Tor speaks SOCKS5 as RFC 1928 defines it, and this build
implements the one command it needs, CONNECT with a domain name, then reads one
HTTP/1.1 response. Tor's own specification records the extensions it adds and does
not add BIND, UDP ASSOCIATE or GSSAPI, none of which is used here. The Tor code is
this repository's own; nothing was copied from Tor, and nothing carries a new
licence obligation. Tor Browser's safety guidance and the Tor manual's `SocksPort`
options are the reference for running the daemon this mode talks to.

How it was tested, in two steps. `test/tor-mode.mjs` stands up a local SOCKS5
server that speaks the same protocol and relays to a local fixture, then drives the
three reads through it: the hostname is sent to the proxy rather than resolved
here, a document that spans several packets arrives whole, a redirect that leaves
the provider's hosts is refused without opening a second connection, and a port
that is not there fails instead of falling back. That part is a simulation of
Tor's side of the protocol and runs in the suite.

The second step was a real daemon. Tor 0.4.9.11 was run locally on
127.0.0.1:9050 and `scripts/tor-real-check.mjs` was pointed at it. All three reads
came back over a Tor exit: the package metadata for `zod` (version 4.6.7), the
GitHub record for `colinhacks/zod`, and the Wikipedia entry for Tor. The exit that
answered reported `IsTor: true` (192.42.116.14 on that run) against this machine's
own egress address (54.188.94.60), so the bytes did leave by Tor and not by the
direct route. With the mode on, `fetch_page` was refused with
`TOR_MODE_FETCH_PAGE_DISABLED`; with the port set to a closed one, `docs_lookup`
failed with `TOR_UNAVAILABLE` and nothing went out directly.

That real run also earned its keep: it found that the first version of the reader
handed back a body as soon as the headers arrived, so a document that arrived in
more than one packet came back truncated and failed to parse. The reader now waits
for the content-length to be met, the last chunk to arrive, or the connection to
close, and a fixture document of 200,000 bytes checks it.

Still open before anyone relies on this: the mode has only been run on this
machine's network, one exit, one daemon version; a hosted deployment that wants it
would need its own check, and the hosted build would need a Tor daemon it manages,
which is not part of this build.
