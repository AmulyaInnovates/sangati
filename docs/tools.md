# The 62 tools, as declared

Generated from the registry (`sangati docs`), so it cannot drift from the code.

`plan` is the status the plan gave the tool on 10 December 2026: usable today, close, or ours to build.
`built` is what this repo actually does: **real** (runs against a real store), **partial** (runs, with a named gap),
**upstream** (proxies Google's own MCP server), **stub** (declared, refuses to run, says what blocks it).

## Business and entrepreneurship · sangati-business · 23 tools

A shop's dues, stock and customers, on a real store.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_customer_history` | ours | real | sangati.business.store: biz_customers (SQLite, data/sangati.db) | One customer's invoices, payments, enquiries and every message we drafted or sent them, from the shop's own store. The WhatsApp thread with them is still not here: a shop WhatsApp account has no export, so replies are invisible to this tool. |
| D | `draft_followup_message` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) | Composes a message to one customer from the shop's own facts and stores it as a draft. With an invoice_id it writes a dues reminder in the customer's language; without one it writes a plain follow-up. Drafting sends nothing. |
| A | `log_new_enquiry` | ours | real | sangati.business.store: biz_enquiries (SQLite, data/sangati.db) | Writes a walk-in or phone enquiry into the shop's book, with a drafted reply. Acts on the shop's records, so it stops for one yes first. |
| R | `read_unpaid_invoices` | close | real | sangati.business.store: biz_invoices + biz_payments + biz_customers (SQLite, data/sangati.db) | Every invoice with money still due, oldest first, with the days past due and the customer to call. Reads the shop's own store, not a vendor system. |
| D | `draft_invoice` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) | Composes an invoice from the lines you give it and stores it as a draft in the shop's book. It does not create anything in a billing system. |
| A | `create_invoice_in_billing` | ours | real | sangati.business.store: biz_invoices + biz_payments + biz_customers (SQLite, data/sangati.db) | Turns an invoice draft, or a set of lines, into a real numbered invoice in the shop's own billing store, which is the same book the billing pages read and the same numbers the shop quotes. It stops for one yes before it writes. |
| R | `check_stock_level` | close | real | sangati.business.store: biz_stock + biz_suppliers (SQLite, data/sangati.db) | Current quantity, the reorder point and whether the line is below it. Reads the shop's own stock table; live stock from a billing vendor is not wired. |
| D | `draft_purchase_order` | ours | real | sangati.business.store: biz_stock + biz_suppliers (SQLite, data/sangati.db) | Builds a purchase order for the lines that are below their reorder point, grouped by supplier, using the cost the shop typed in, and records each one in the store so it can be found again. Sending it to a supplier is a message, and no supplier system is wired. |
| R | `compare_supplier_rates` | ours | real | sangati.business.store: biz_supplier_rates (SQLite, typed in by the shop; not a live vendor feed) | Compares the rates on file for a SKU, cheapest first, with the date each was quoted. A supplier whose rate nobody typed in is absent, not expensive. |
| D | `draft_broadcast` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) | Writes one personalised draft per customer for an audience, and stores each. Sending them is a separate act, one yes per message unless a standing rule names them. |
| A | `send_whatsapp_message` | usable | real | sangati.business.store: biz_outbox (SQLite, data/sangati.db) | Sends exactly one stored draft to exactly one number. It stops and asks for one yes bound to those words and that number, and will not send if either changed after the yes. |
| R | `read_delivery_results` | usable | real | sangati.business.store: biz_outbox (SQLite, data/sangati.db) | Reads every message we sent from our own outbox: who it went to, the transport, the exact body, and the recorded status. Delivery receipts and replies need the WhatsApp webhook, which is not wired, and the result says so. |
| D | `draft_email` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) | Composes an email to one address from the shop's own facts and stores it as a draft: a dues reminder from an invoice, or a plain note. Drafting sends nothing. The subject and the words are returned so the owner can read them before any send. |
| A | `send_email` | ours | real | sangati.business.store: biz_outbox (SQLite, data/sangati.db) | Sends exactly one stored email draft to exactly one address. It stops for one yes bound to those words and that address, and will not send if either changed after the yes. With RESEND_API_KEY set it posts to Resend; without it, it writes the exact request to the outbox and nothing leaves the machine. |
| D | `fill_form` | ours | real | sangati.common.forms: biz_form_fills (SQLite, data/sangati.db) | Takes a form definition and the answers on hand, fills every field it can, and returns the filled form with the exact text that would be submitted. A field with no answer is named as missing; an answer that does not fit its field is named as refused. Nothing is submitted and nothing is invented. |
| A | `register_person` | ours | real | sangati.common.registrations: biz_registrations (SQLite, data/sangati.db) | Adds one person to one event, course or list from a form's answers, recording the consent they gave and the exact words they consented to. It stops for one yes bound to that person, that event and that consent before it creates anything. |
| A | `zapier_action` | ours | real | zapier.com/mcp (their app actions, their credentials) · reached through the business server | Runs one action from a Zapier MCP server: Gmail, Slack, Sheets, HubSpot, anything the shop has connected there. The action is chosen at call time and the credentials stay on Zapier's side. It stops for one yes naming the action and its arguments. Needs ZAPIER_MCP_URL (and ZAPIER_MCP_TOKEN if the server asks for one). |
| R | `google_read` | ours | real | Google Workspace APIs (gmail, sheets, drive, calendar, tasks, docs) · reached through the business server | Reads from the shop's own Google account: search Gmail, read a Sheets range, search Drive, list Calendar events, list Tasks, read a Doc. Needs GOOGLE_ACCESS_TOKEN with the matching read scope; without it the tool refuses and names the token. |
| A | `google_write` | ours | real | Google Workspace APIs (gmail, sheets, drive, calendar, tasks, docs) · reached through the business server | Writes to the shop's own Google account: send one Gmail, append one row to a sheet, create one calendar event, create one task. It stops for one yes naming the exact words, row or event. Needs GOOGLE_ACCESS_TOKEN with the matching write scope. |
| D | `payment_link` | ours | real | api.razorpay.com payment links · reached through the business server | Builds a link the customer or the owner taps to pay one invoice or one bill, for the exact amount. With RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET it creates a real Razorpay payment link; without them it returns the shop's own UPI intent link. Either way it never charges anyone: a person taps and pays. |
| R | `list_store_read` | ours | real | api.notion.com / api.airtable.com · reached through the business server | Reads rows from one Notion database or one Airtable table. Needs NOTION_TOKEN with NOTION_DATABASE_ID, or AIRTABLE_TOKEN with AIRTABLE_BASE_ID and AIRTABLE_TABLE. |
| A | `list_store_append` | ours | real | api.notion.com / api.airtable.com · reached through the business server | Adds exactly one row to one Notion database or one Airtable table, after one yes naming the values. Needs the same tokens as list_store_read. |
| R | `fetch_page` | ours | real | the open web, fetched by this process · reached through the business server | Fetches one URL and returns its text: HTML is reduced to readable text, a PDF is passed through pdftotext when it is installed. It needs no credential, so it is the one external leaf that runs here today. What it cannot read, it says. |

built: 23 real, 0 partial, 0 upstream, 0 stub.

## Financial management · sangati-finance · 10 tools

Position, bills and subscriptions on our own store, plus the leaves finance needs. None of them moves money.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·D | `track_expenses_and_subscriptions` | close | real | sangati.finance.store: fin_transactions (SQLite, imported from a statement CSV the owner downloaded) | Imports a bank statement CSV the owner downloaded, categorises each line with fixed rules, and flags what looks like a subscription and what went up in price. Import writes to our own store; nothing is sent anywhere. |
| D·A | `manage_bills_and_payments` | ours | real | sangati.finance.store: fin_bills (SQLite, bills the owner recorded or uploaded) | Lists bills and what is due, drafts the reminder, and builds a UPI link for the exact amount. Requesting payment sends that reminder to the customer and stops for one yes, and mark_paid writes down a payment the owner already made. No tool here moves money: the link is tapped by a person. |
| R | `compare_service_providers` | ours | real | sangati.finance.store: fin_tariffs (SQLite, tariffs someone typed in from a provider page) | Puts the tariffs on file side by side for one category, cheapest first, with the date each price was read. It does not fetch provider pages itself, so a provider nobody typed in is absent, not expensive. |
| R | `understand_cash_flow_and_budgets` | ours | real | sangati.finance.store: fin_transactions + biz_invoices + biz_payments + fin_bills (SQLite) | Money in, money out and what is left, month by month, from the imported statements plus the shop's own invoices and bills. It names the month that broke the pattern instead of averaging it away. |
| R | `forecast_cash_flow` | ours | real | sangati.finance.store: fin_transactions + fin_bills (SQLite) | Projects the next months from what is actually recorded: the average money in and out of the months that have a statement, the subscriptions it found, and the bills already on file with a due date. It is arithmetic on history, not a prediction, and it says which months it used. |
| A | `zapier_action` | ours | real | zapier.com/mcp (their app actions, their credentials) · reached through the finance server | Runs one action from a Zapier MCP server: Gmail, Slack, Sheets, HubSpot, anything the shop has connected there. The action is chosen at call time and the credentials stay on Zapier's side. It stops for one yes naming the action and its arguments. Needs ZAPIER_MCP_URL (and ZAPIER_MCP_TOKEN if the server asks for one). |
| D | `payment_link` | ours | real | api.razorpay.com payment links · reached through the finance server | Builds a link the customer or the owner taps to pay one invoice or one bill, for the exact amount. With RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET it creates a real Razorpay payment link; without them it returns the shop's own UPI intent link. Either way it never charges anyone: a person taps and pays. |
| R | `list_store_read` | ours | real | api.notion.com / api.airtable.com · reached through the finance server | Reads rows from one Notion database or one Airtable table. Needs NOTION_TOKEN with NOTION_DATABASE_ID, or AIRTABLE_TOKEN with AIRTABLE_BASE_ID and AIRTABLE_TABLE. |
| A | `list_store_append` | ours | real | api.notion.com / api.airtable.com · reached through the finance server | Adds exactly one row to one Notion database or one Airtable table, after one yes naming the values. Needs the same tokens as list_store_read. |
| R | `fetch_page` | ours | real | the open web, fetched by this process · reached through the finance server | Fetches one URL and returns its text: HTML is reduced to readable text, a PDF is passed through pdftotext when it is installed. It needs no credential, so it is the one external leaf that runs here today. What it cannot read, it says. |

built: 10 real, 0 partial, 0 upstream, 0 stub.

## Time and productivity · sangati-time · 7 tools

Runs on our own calendar and task list by default; proxies Google's Calendar and Tasks servers when the owner's token is set.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_calendar` | usable | real | sangati.time.store: tim_events (SQLite, the local calendar) | Reads a day or a week from the calendar in use: our own local calendar by default, or Google Calendar through Google's own MCP server when the owner's token is set. The result says which one answered. |
| D | `find_free_slots` | close | real | sangati.time.store: tim_events (SQLite, the local calendar) | Reads the day and computes the gaps inside working hours that fit the meeting. Reading is the calendar's; choosing the slot is the judgment we add. |
| A | `create_or_move_event` | usable | real | sangati.time.store: tim_events (SQLite, the local calendar) | Creates an event or moves an existing one, on the calendar in use. It stops for one yes bound to this exact change: this title, this time, this calendar. |
| R | `read_task_list` | usable | real | sangati.time.store: tim_tasks (SQLite, the local task list, with its plan history) | Reads open tasks from the list in use: our own local list by default, or Google Tasks when the owner's token is set. |
| A | `create_task` | usable | real | sangati.time.store: tim_tasks (SQLite, the local task list, with its plan history) | Creates one task. It stops for one yes bound to this exact title and due date. |
| D | `plan_focus_block` | ours | real | sangati.time.store: tim_tasks (SQLite, the local task list, with its plan history) | Picks the task that most deserves a block (overdue first, then due soonest, then priority) and proposes the earliest free slot that fits it. A proposal only: nothing is written to the calendar. |
| R | `read_what_slipped` | ours | real | sangati.time.store: tim_tasks.planned_on + done_at (SQLite, our own plan-versus-done record) | The tasks that were planned for a past week and never marked done, from our own plan-versus-done record. Google Tasks keeps no such record, which is why this one is ours. |

built: 7 real, 0 partial, 0 upstream, 0 stub.

## Health and wellbeing · sangati-health · 11 tools

Eleven tools on the owner's own record store. Nothing here touches a hospital system.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_upcoming_appointments` | close | real | sangati.health.store: hlt_appointments + hlt_followups (SQLite) | Appointments recorded in the owner's own store, with how many days away each is, plus any follow-up dates. It does not read a hospital system or a calendar provider. |
| D | `draft_booking_enquiry` | ours | real | sangati.health.drafts: the message text, built from the owner's own details | Writes the message to a clinic asking for a slot or a change, and stores it as a draft. It does not send anything. |
| A | `book_appointment` | ours | real | sangati.health.store: hlt_appointments + hlt_followups (SQLite) | Records an appointment the owner has already agreed on the phone, so it is in the store and can surface later. It does not call or book with the clinic; the plan is explicit that clinics take calls, not APIs. |
| R | `read_stored_record` | ours | real | sangati.health.store: hlt_records + data/health/ (SQLite and files on this machine) | Reads one record from the owner's own store: what it is, when it was filed, the file it came from and the hash of what was filed. It does not read ABHA or any clinic system. |
| D | `summarise_last_visit` | ours | partial | sangati.health.store: hlt_records + data/health/ (SQLite and files on this machine) | Writes up the last visit from the notes stored against it: what was recorded, what was prescribed, what to watch. If nothing is stored it says so instead of inventing a visit. |
| A | `file_new_report` | ours | real | sangati.health.store: hlt_records + data/health/ (SQLite and files on this machine) | Files a lab report, prescription or discharge summary into the owner's store, copying the bytes in and keeping the hash. Sealed when SANGATI_HEALTH_KEY is set; unencrypted, and said so, when it is not. |
| R | `read_medicine_list` | ours | real | sangati.health.store: hlt_medicines (SQLite) | Every medicine in the owner's store with dose, timing, who prescribed it and whether it is still running. |
| D | `build_medicine_schedule` | close | real | sangati.health.store: hlt_schedules + hlt_reminders (SQLite) | Turns the medicine list into a dated schedule with times, stored as a draft the owner can look at before any reminder exists. |
| A | `set_medicine_reminders` | usable | real | sangati.health.store: hlt_schedules + hlt_reminders (SQLite) | Creates one reminder per medicine time from a drafted schedule. Reminders are stored here and, when a calendar is configured, also written as calendar entries. It stops for one yes. |
| R | `read_next_followup` | close | real | sangati.health.store: hlt_appointments + hlt_followups (SQLite) | The next follow-up date in the owner's store, what it is for, and how many days away it is. |
| D | `draft_visit_questions` | ours | real | sangati.health.store: hlt_records + data/health/ (SQLite and files on this machine) | Three questions for the next visit, drawn from the last stored record, the medicines running and the follow-up reason. Each question names what it came from. |

built: 10 real, 1 partial, 0 upstream, 0 stub.

## People and relationships · sangati-people · 8 tools

Eight tools on our own contact and thread store. Google Contacts needs the owner's token and is not wired.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_contacts` | usable | real | sangati.people.store: ppl_people + ppl_dates (SQLite, the owner's own contact list) | Reads the owner's own contact list from our store, with phone, email, relation and who is marked important. It does not read Google Contacts; that needs the owner's OAuth token and is not wired. |
| R | `read_birthdays_and_dates` | usable | real | sangati.people.store: ppl_people + ppl_dates (SQLite, the owner's own contact list) | Birthdays and anniversaries in the next N days, from the dates recorded against each contact. Recurring: the day and month are what count, not the year. |
| D | `draft_birthday_message` | ours | partial | sangati.people.store: ppl_drafts (SQLite) | Writes a short birthday message for one person in Hindi or English and stores it as a draft. It is a template filled from the contact, not a learned copy of the owner's voice: that needs his sent messages, which this build does not have. |
| R | `read_who_you_owe_a_reply` | ours | real | sangati.people.store: ppl_threads (SQLite, a thread log the owner imported) | Threads where the last word is theirs and it has been waiting longer than N days, from the thread log the owner imported. It does not read WhatsApp or Gmail itself: those need their own access, and this build does not have it. |
| R | `read_relationship_drift` | ours | real | sangati.people.store: ppl_threads (SQLite, a thread log the owner imported) | For the contacts marked important, the last contact on record and how long it has been. A person with no thread on record is reported as unmeasured, not as drifted. |
| D | `draft_message_to_one_person` | ours | partial | sangati.people.store: ppl_drafts (SQLite) | Writes a short message to one person about one thing and stores it as a draft. Template, not his voice, for the same reason as the birthday draft. |
| A | `send_message` | ours | real | sangati.people.store: ppl_drafts (SQLite) | Sends exactly one stored draft to exactly one person. It stops for one yes bound to those words and that number, and refuses if either changed. Delivery goes to the outbox unless WhatsApp credentials are set. |
| A | `log_a_promise` | ours | real | sangati.people.store: ppl_promises (SQLite) | Records what was promised to whom and by when, in our own store, so it can surface later. It stops for one yes because it writes a commitment the owner will be held to. |

built: 6 real, 2 partial, 0 upstream, 0 stub.

## Everyday operations · sangati-everyday · 9 tools

Nine tools on our own document and vendor store. No payment moves money and no photo upload is built.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R | `read_bill` | ours | partial | sangati.everyday.parse: the bill file itself, read on this machine | Reads a bill from a text or CSV file the owner saved: vendor, amount, due date, with the lines it could not read named. A photograph needs OCR and a PDF needs an extractor; neither is in this build, and the result says so. |
| D | `draft_bill_reminder` | ours | real | sangati.finance.store: fin_bills (SQLite, bills the owner recorded or uploaded) | Writes the reminder for a recorded bill, with the amount, the due date and a UPI link when the shop has one. It stores nothing and sends nothing. |
| A | `pay_bill` | ours | real | sangati.finance.store: fin_bills (SQLite, bills the owner recorded or uploaded) | Builds a UPI link for the exact amount of a bill, or sends that link to the biller when asked to. No tool here pays: the link is tapped by a person, in their own app. |
| R | `read_what_expires_next` | ours | real | sangati.everyday.store: evd_documents + data/documents/ (SQLite and files on this machine) | Insurance, licences, warranties and agreements coming up for expiry, with the days left and the document each one refers to. |
| R | `find_document` | close | real | sangati.everyday.store: evd_documents + data/documents/ (SQLite and files on this machine) | Finds a document in our own store by title, kind, tag or note, and says where the file is. It does not search Google Drive; that needs the owner's OAuth token. |
| A | `file_document` | ours | real | sangati.everyday.store: evd_documents + data/documents/ (SQLite and files on this machine) | Files a document into the owner's store, copying the bytes in and recording its expiry date and tags so it can surface 30 days before it lapses. Stops for one yes. |
| R | `find_vendor` | ours | real | sangati.everyday.store: evd_vendors (SQLite, the owner's own list of people who fix things) | Finds a plumber, electrician, carpenter or repair service in the owner's own list, with the last time each was used. It does not search the web for new numbers. |
| D | `draft_request_with_photos` | ours | real | sangati.everyday.store: evd_requests (SQLite) | Drafts the message to a vendor about a problem, names the photos to attach, and stores the request. It does not send it, and it does not upload photos: WhatsApp media upload is not built. |
| A | `book_visit` | ours | real | sangati.everyday.store: evd_visits (SQLite) | Records the visit the owner agreed with a vendor and puts it on the local calendar. It does not call or message the vendor: the agreement happens on a call or a message. |

built: 8 real, 1 partial, 0 upstream, 0 stub.
