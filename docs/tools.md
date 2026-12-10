# The 51 tools, as declared

Generated from the registry (`sangati docs`), so it cannot drift from the code.

`plan` is the status the plan gave the tool on 10 December 2026: usable today, close, or ours to build.
`built` is what this repo actually does: **real** (runs against a real store), **partial** (runs, with a named gap),
**upstream** (proxies Google's own MCP server), **stub** (declared, refuses to run, says what blocks it).

## Business and entrepreneurship · sangati-business · 12 tools

A shop's dues, stock and customers, on a real store.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_customer_history` | ours | partial | sangati.business.store: biz_customers (SQLite, data/sangati.db) | One customer's invoices, payments and messages we have sent. The WhatsApp thread with them is NOT included: a shop WhatsApp account has no export, so that half of the history is missing. |
| D | `draft_followup_message` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) | Composes a message to one customer from the shop's own facts and stores it as a draft. With an invoice_id it writes a dues reminder in the customer's language; without one it writes a plain follow-up. Drafting sends nothing. |
| A | `log_new_enquiry` | ours | real | sangati.business.store: biz_enquiries (SQLite, data/sangati.db) | Writes a walk-in or phone enquiry into the shop's book, with a drafted reply. Acts on the shop's records, so it stops for one yes first. |
| R | `read_unpaid_invoices` | close | real | sangati.business.store: biz_invoices + biz_payments + biz_customers (SQLite, data/sangati.db) | Every invoice with money still due, oldest first, with the days past due and the customer to call. Reads the shop's own store, not a vendor system. |
| D | `draft_invoice` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) | Composes an invoice from the lines you give it and stores it as a draft in the shop's book. It does not create anything in a billing system. |
| A | `create_invoice_in_billing` | ours | stub | none yet. planned: the shop's billing system (Tally local interface, or Vyapar / Marg if access is granted) | **not built.** No billing vendor API. Tally exposes a local interface; Vyapar and Marg have no verified public API for a shop this size. |
| R | `check_stock_level` | close | real | sangati.business.store: biz_stock + biz_suppliers (SQLite, data/sangati.db) | Current quantity, the reorder point and whether the line is below it. Reads the shop's own stock table; live stock from a billing vendor is not wired. |
| D | `draft_purchase_order` | ours | partial | sangati.business.store: biz_stock + biz_suppliers (SQLite, data/sangati.db) | Builds a purchase order text for the lines that are below their reorder point, grouped by supplier, using the cost the shop typed in. There is no supplier system to send it to. |
| R | `compare_supplier_rates` | ours | partial | sangati.business.store: biz_supplier_rates (SQLite, typed in by the shop; not a live vendor feed) | Compares the rates the shop has typed in for a SKU, cheapest first. It does NOT read suppliers' photos or paper lists, so a supplier with no typed rate is simply absent. |
| D | `draft_broadcast` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) | Writes one personalised draft per customer for an audience, and stores each. Sending them is a separate act, one yes per message unless a standing rule names them. |
| A | `send_whatsapp_message` | usable | real | sangati.business.store: biz_outbox (SQLite, data/sangati.db) | Sends exactly one stored draft to exactly one number. It stops and asks for one yes bound to those words and that number, and will not send if either changed after the yes. |
| R | `read_delivery_results` | usable | partial | sangati.business.store: biz_outbox (SQLite, data/sangati.db) | Reads what we sent and its recorded status. Real delivery receipts and customer replies come from the WhatsApp webhook, which is not wired here. |

built: 7 real, 4 partial, 0 upstream, 1 stub.

## Financial management · sangati-finance · 4 tools

Four tools about position. None of them moves money, and none is built yet.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·D | `track_expenses_and_subscriptions` | close | stub | none yet. planned: the shop's bank statement (CSV or PDF import) until an Account Aggregator feed exists | **not built.** Live bank data needs India's Account Aggregator framework. A third party can only pull bank data as a regulated entity or through an AA partner. A CSV import is buildable today but has not been built. |
| D·A | `manage_bills_and_payments` | ours | stub | none yet. planned: the bill itself (email or photo) plus a payment-link provider | **not built.** Not built. Note the ceiling even when it is: no tool moves money. The honest version produces a payment link and a person pays. |
| R | `compare_service_providers` | ours | stub | none yet. planned: provider tariff pages, read and normalised by us (not built) | **not built.** No clean price source. Tariffs are published as PDFs, postcodes decide the price, and there is no API to compare them. |
| R | `understand_cash_flow_and_budgets` | ours | stub | none yet. planned: imported statements plus the shop's own invoices | **not built.** Sits on the two tools above, so it is only as good as they are. Neither is built. |

built: 0 real, 0 partial, 0 upstream, 4 stub.

## Time and productivity · sangati-time · 7 tools

Wraps Google's own Calendar and Tasks MCP servers; adds slot-finding and the approval gate.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_calendar` | usable | upstream | Google Calendar MCP server (https://calendarmcp.googleapis.com/mcp/v1) | Reads events from Google Calendar through Google's own MCP server. Nothing is rebuilt here; the events are Google's. |
| D | `find_free_slots` | close | partial | Google Calendar MCP server (https://calendarmcp.googleapis.com/mcp/v1) | Reads the day from Google Calendar and computes the gaps inside working hours that fit the meeting. Reading is Google's; choosing the slot is the judgment we add. |
| A | `create_or_move_event` | usable | upstream | Google Calendar MCP server (https://calendarmcp.googleapis.com/mcp/v1) | Creates an event in Google Calendar, or moves an existing one. It stops for one yes bound to this exact change: this title, this time, this calendar. |
| R | `read_task_list` | usable | upstream | Google Tasks MCP server (https://tasksmcp.googleapis.com/mcp/v1) | Reads open tasks from Google Tasks through Google's own MCP server. |
| A | `create_task` | usable | upstream | Google Tasks MCP server (https://tasksmcp.googleapis.com/mcp/v1) | Creates one task in Google Tasks. It stops for one yes bound to this exact title and due date. |
| D | `plan_focus_block` | ours | stub | none yet. planned: Google Calendar (busy blocks) plus Google Tasks (what is due), then our own ranking | **not built.** Deciding what deserves the time is the judgment we have not built. The slot maths exist in find_free_slots; the ranking does not. |
| R | `read_what_slipped` | ours | stub | none yet. planned: our own task and calendar history (not built) | **not built.** Needs a week of our own task history to compare planned against done. Google Tasks keeps no plan-versus-done record. |

built: 0 real, 1 partial, 4 upstream, 2 stub.

## Health and wellbeing · sangati-health · 11 tools

Eleven tools, all waiting on our own encrypted store. Nothing here touches a hospital system.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_upcoming_appointments` | close | stub | none yet. planned: Google Calendar and Gmail through their MCP servers | **not built.** Reads Calendar and Gmail, so it needs both upstreams wired with the owner's own OAuth. Not a hospital system, and it will never see one. |
| D | `draft_booking_enquiry` | ours | stub | none yet. planned: clinic contact details the owner has used before | **not built.** Needs a clinic directory and the owner's own words for a clinic. Neither exists yet. |
| A | `book_appointment` | ours | stub | none yet. planned: none: the booking happens on a phone call or the clinic's own portal | **not built.** Clinics take phone calls and portals, not APIs. The honest build stops at a draft plus a call, which is what the plan says. |
| R | `read_stored_record` | ours | stub | none yet. planned: our own encrypted record store (not built) | **not built.** The encrypted store does not exist yet. ABHA is gated and a clinic's register is paper. |
| D | `summarise_last_visit` | ours | stub | none yet. planned: our own encrypted record store (not built) | **not built.** Needs the store above. A summary of a visit that is not stored is a guess. |
| A | `file_new_report` | ours | stub | none yet. planned: our own encrypted record store (not built) | **not built.** The encrypted store does not exist yet, and a health record should not be written anywhere unencrypted, including a demo database. |
| R | `read_medicine_list` | ours | stub | none yet. planned: our own encrypted record store (not built) | **not built.** Needs the store above. |
| D | `build_medicine_schedule` | close | stub | none yet. planned: the medicine list, then Google Calendar and Tasks | **not built.** Needs the medicine list above. The reminders themselves would ride on Calendar and Tasks. |
| A | `set_medicine_reminders` | usable | stub | none yet. planned: Google Calendar and Tasks MCP servers | **not built.** The plumbing exists in the time vertical, but it is only wired once the Google token is set. This tool calls it and stops for a yes. |
| R | `read_next_followup` | close | stub | none yet. planned: our own encrypted record store (not built) | **not built.** Needs the store above. |
| D | `draft_visit_questions` | ours | stub | none yet. planned: our own encrypted record store (not built) | **not built.** Needs the store above: the questions come from what changed since last time. |

built: 0 real, 0 partial, 0 upstream, 11 stub.

## People and relationships · sangati-people · 8 tools

Eight tools. Contacts come from Google; the judgment about who matters is ours and is not built.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_contacts` | usable | stub | none yet. planned: Google People API MCP server (https://people.googleapis.com) | **not built.** Google's People API is not wired in this build. The pattern is the same proxy the time vertical uses; it needs the owner's OAuth token and the People scopes. |
| R | `read_birthdays_and_dates` | usable | stub | none yet. planned: Google People API MCP server | **not built.** Same People API wiring as read_contacts. |
| D | `draft_birthday_message` | ours | stub | none yet. planned: Google People API plus the owner's own message history | **not built.** Needs the owner's own sent messages to learn their voice. Without that it writes a card, not a message from him. |
| R | `read_who_you_owe_a_reply` | ours | stub | none yet. planned: Gmail MCP server and the phone message history | **not built.** Needs Gmail and WhatsApp read access plus a rule for what counts as a thread that needs an answer. Neither is wired. |
| R | `read_relationship_drift` | ours | stub | none yet. planned: the owner's own "who matters" list plus Gmail and message history | **not built.** Nothing off the shelf does this. It needs a list of who matters (the owner's judgment) and contact history from mail and messages. |
| D | `draft_message_to_one_person` | ours | stub | none yet. planned: the owner's own sent messages | **not built.** The drafting half works (see the business vertical), but the voice needs the owner's own messages as the reference. |
| A | `send_message` | ours | stub | none yet. planned: the same transport as business, pointed at the owner's own number | **not built.** The send path exists in the business vertical (outbox transport, one yes bound to the words). It is not wired to a personal WhatsApp account, which has no official send API for a person. |
| A | `log_a_promise` | ours | stub | none yet. planned: our own relationship store (not built) | **not built.** Needs the relationship store, which is the same missing piece as read_relationship_drift. |

built: 0 real, 0 partial, 0 upstream, 8 stub.

## Everyday operations · sangati-everyday · 9 tools

Nine tools. Documents are close, vendors and prices are not in any API.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_bill` | ours | stub | none yet. planned: Gmail MCP server, and an OCR pass for photos | **not built.** Gmail is not wired in this build, and reading a photographed bill needs an OCR step that has not been built or checked against real bills. |
| D | `draft_bill_reminder` | ours | stub | none yet. planned: the bill from read_bill | **not built.** Sits on read_bill. |
| A | `pay_bill` | ours | stub | none yet. planned: a payment-link provider (not chosen) | **not built.** No tool moves money. The honest ceiling is a payment link, and that link provider is not chosen yet. |
| R | `read_what_expires_next` | ours | stub | none yet. planned: our own document store (not built) | **not built.** Needs the expiry dates to be recorded somewhere first. That is file_document below. |
| R | `find_document` | close | stub | none yet. planned: Google Drive MCP server, and a local file index | **not built.** Drive and the filesystem are solvable, but Drive is not connected in this build and the local index has not been built. |
| A | `file_document` | ours | stub | none yet. planned: our own document store (not built) | **not built.** Needs the document store, which is the same missing piece as read_what_expires_next. |
| R | `find_vendor` | ours | stub | none yet. planned: the owner's own past vendors, then public listings (unverified) | **not built.** No clean price or availability source exists for local trades. A phone book is not a database. |
| D | `draft_request_with_photos` | ours | stub | none yet. planned: the vendor from find_vendor, plus WhatsApp media upload | **not built.** Sits on find_vendor. Sending photos over WhatsApp Cloud API needs media upload, which the business transport does not do yet. |
| A | `book_visit` | ours | stub | none yet. planned: none: the visit is agreed on a call or a message | **not built.** Vendors are booked by a phone call or a WhatsApp message. The honest build drafts the message; it does not book. |

built: 0 real, 0 partial, 0 upstream, 9 stub.
