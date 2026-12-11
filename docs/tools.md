# The 54 tools, as declared

Generated from the registry (`sangati docs`), so it cannot drift from the code.

`plan` is the status the plan gave the tool on 10 December 2026: usable today, close, or ours to build.
`built` is what this repo actually does: **real** (runs against a real store), **partial** (runs, with a named gap),
**upstream** (proxies Google's own MCP server), **stub** (declared, refuses to run, says what blocks it).
Every tool below is real or upstream today: no tool is declared and unbuilt.

## Business and entrepreneurship · sangati-business · 7 tools

A shop's dues, stock and customers, on a real store.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·D·A | `invoices` | ours | real | sangati.business.store: biz_invoices + biz_payments + biz_customers (SQLite, data/sangati.db) | The shop's invoices: what is unpaid, a draft, the invoice itself, a reminder, and a payment link for one. Actions: unpaid (R), draft (D), create (A), draft_from_text (D), remind (D), payment_link (D). Each action needs its own fields: unpaid needs nothing but op; draft needs customer_id, lines; create needs nothing but op; draft_from_text needs sentence; remind needs nothing but op; payment_link needs nothing but op. |
| R·A | `customers` | ours | real | sangati.business.store: biz_customers (SQLite, data/sangati.db) | One customer's history, a new customer, and a new enquiry logged. Actions: history (R), add (A), enquiry (A), top (R). Each action needs its own fields: history needs customer_id; add needs name; enquiry needs customer_name, message; top needs nothing but op. |
| R·D·A | `stock` | ours | real | sangati.business.store: biz_stock + biz_suppliers (SQLite, data/sangati.db) | What is on hand, what to reorder, what the suppliers charge, and a purchase order drafted. Actions: check (R), add_line (A), set_qty (A), shortfall (R), compare_rates (R), purchase_order (D). Each action needs its own fields: check needs nothing but op; add_line needs sku, name; set_qty needs sku, qty; shortfall needs nothing but op; compare_rates needs nothing but op; purchase_order needs nothing but op. |
| R·D·A | `messages` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) | A broadcast, one WhatsApp message, an email, and what came back. Actions: broadcast (D), send_whatsapp (A), results (R), draft_email (D), send_email (A). Each action needs its own fields: broadcast needs message; send_whatsapp needs draft_id; results needs nothing but op; draft_email needs to; send_email needs draft_id. |
| D·A | `forms` | ours | real | sangati.common.forms: biz_form_fills (SQLite, data/sangati.db) · through the business server | A form filled from answers, and a person registered onto an event or list. Actions: fill (D), register (A). Each action needs its own fields: fill needs form_name, fields, answers; register needs event, person_name, consent. |
| A | `documents` | ours | real | sangati.documents: book_files (Postgres) · made from this area's own rows | Invoice, quotation, receipt, statement, deck and delivery challan, each a real file handed back behind the key. Actions: invoice (A), quote (A), receipt (A), statement (A), deck (A), challan (A). Each action needs its own fields: invoice needs invoice_id; quote needs invoice_id; receipt needs nothing but op; statement needs nothing but op; deck needs nothing but op; challan needs invoice_id. |
| R·A | `connect` | ours | real | Google Workspace APIs (gmail, sheets, drive, calendar, tasks, docs) · reached through the business server | Google, Zapier, a Notion or Airtable list, and a page read off the web. Actions: google_read (R), google_write (A), zapier (A), list_read (R), list_append (A), fetch_page (R). Each action needs its own fields: google_read needs sub_op; google_write needs sub_op; zapier needs action; list_read needs nothing but op; list_append needs record; fetch_page needs url. |

built: 7 real, 0 partial, 0 upstream, 0 stub.

## Financial management · sangati-finance · 9 tools

Position, bills and subscriptions on our own store, plus the leaves finance needs. None of them moves money.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·D | `books` | ours | real | sangati.finance.store: fin_transactions (SQLite, imported from a statement CSV the owner downloaded) | Spending and subscriptions, the cash-flow read, the forecast, what a provider charges, and the month closed with every row that does not add up. Actions: summary (R·D), import (R·D), categorise (R·D), subscriptions (R·D), transactions (R·D), cash_flow (R), forecast (R), compare_providers (R), close_month (D), compare_months (R). |
| R·D·A | `bills` | ours | real | sangati.finance.store: fin_bills (SQLite) | What is due in pay-by order, a bill added, one marked paid, a reminder, a payment link, and credit notes issued or refunded. Paying is not done here: a payment link is words for the payer's own UPI app, and no money moves. Actions: payables (R), list (D·A), add (D·A), remind (D·A), mark_paid (D·A), request_payment (D·A), payment_link (D), credit_note (A), credit_notes (R). Each action needs its own fields: payables needs nothing but op; list needs nothing but op; add needs nothing but op; remind needs nothing but op; mark_paid needs nothing but op; request_payment needs nothing but op; payment_link needs nothing but op; credit_note needs amount_paise; credit_notes needs nothing but op. |
| R·D·A | `gst` | ours | real | sangati.finance.store: fin_gst_entries (SQLite) | One tax row on a bill or invoice, the month's return built from those rows, and the summary as a file. Actions: record (A), return (D), summary_file (A), gaps (R). Each action needs its own fields: record needs kind, taxable_paise, rate_bps; return needs nothing but op; summary_file needs nothing but op; gaps needs nothing but op. |
| R·A | `receivables` | ours | real | sangati.business.store: biz_invoices + biz_payments (SQLite) | The ageing read in buckets, and the same as a sheet. Actions: ageing (R), ageing_file (A). |
| R·A | `bank` | ours | real | sangati.finance.store: fin_transactions (SQLite) | Which invoice or bill a bank row settled, suggested and then recorded. Actions: suggest (R), match (A). Each action needs its own fields: suggest needs nothing but op; match needs transaction_id, kind, ref. |
| R·A | `loans` | ours | real | sangati.finance.store: fin_loans (SQLite) | A loan added, what is left on each, and an EMI recorded as paid. Actions: add (A), read (R), pay_emi (A). Each action needs its own fields: add needs name, principal_paise, emi_paise, rate_bps; read needs nothing but op; pay_emi needs loan_id. |
| R·A | `savings` | ours | real | sangati.finance.store: fin_goals + fin_goal_contributions (SQLite) | A goal, money into it, the progress, and the share of the month put aside for tax. Actions: add_goal (A), contribute (A), goals (R), set_aside_tax (A), tax_set_aside (R). Each action needs its own fields: add_goal needs name, target_paise; contribute needs goal, amount_paise; goals needs nothing but op; set_aside_tax needs rate_bps; tax_set_aside needs nothing but op. |
| A | `documents` | ours | real | sangati.documents: book_files (Postgres) · made from this area's own rows | The statement of what is owed and the month's review deck, each a real file behind the key. Actions: statement (A), deck (A). |
| R·A | `connect` | ours | real | zapier.com/mcp (their app actions, their credentials) · reached through the finance server | Zapier, a Notion or Airtable list, and a page read off the web. Actions: zapier (A), list_read (R), list_append (A), fetch_page (R). Each action needs its own fields: zapier needs action; list_read needs nothing but op; list_append needs record; fetch_page needs url. |

built: 9 real, 0 partial, 0 upstream, 0 stub.

## Time and productivity · sangati-time · 7 tools

Runs on our own calendar and task list; Google's Calendar and Tasks are optional leaves when the owner's token is set.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·D·A | `calendar` | ours | real | sangati.time.store: tim_events (SQLite, the local calendar) | What is on, the free slots, an event made or moved, and a focus block planned. Actions: read (R), free_slots (D), move (A), focus (A). Each action needs its own fields: read needs nothing but op; free_slots needs nothing but op; move needs summary, start, end; focus needs nothing but op. |
| R·A | `tasks` | ours | real | sangati.time.store: tim_tasks (SQLite, the local task list, with its plan history) | The list, a task added, and what slipped. Actions: read (R), add (A), slipped (R), overdue (R). Each action needs its own fields: read needs nothing but op; add needs title; slipped needs nothing but op; overdue needs nothing but op. |
| R·D | `week` | ours | real | sangati.time.store: tim_events + tim_tasks (SQLite) | The week planned with the travel between places, what got done against what was planned, the review, and today. Actions: plan (D), planned_vs_done (R), review (R), today (R), load (R). |
| A | `blocks` | ours | real | sangati.time.store: tim_blocks + tim_events (SQLite) | A recurring block written to the calendar, and a block protected by moving what clashes. Actions: recurring (A), protect (A). Each action needs its own fields: recurring needs summary, days, start_time, end_time; protect needs day, start_time, end_time. |
| D | `meeting_prep` | ours | real | sangati.people.store: ppl_threads + ppl_promises + ppl_memory, and tim_events | The last thread with the person, the promises open to them, what is remembered, and the meetings already booked. Actions: person (D). Each action needs its own fields: person needs person. |
| A | `documents` | ours | real | sangati.documents: book_files (Postgres) · made from this area's own rows | The week plan and the week review, each a real file behind the key. Actions: plan_file (A), review_file (A). |
| R·A | `connect` | ours | real | Google Workspace APIs (gmail, sheets, drive, calendar, tasks, docs) · reached through the time server | Google Calendar and Tasks, Zapier, and a page read off the web. Actions: google_read (R), google_write (A), zapier (A), fetch_page (R). Each action needs its own fields: google_read needs sub_op; google_write needs sub_op; zapier needs action; fetch_page needs url. |

built: 7 real, 0 partial, 0 upstream, 0 stub.

## Health and wellbeing · sangati-health · 9 tools

Twenty-six tools on the owner's own record store: appointments, records, medicines, doses, symptoms, vaccines, claims and the visit brief. Nothing here touches a hospital system.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·D·A | `appointments` | ours | real | sangati.health.store: hlt_appointments + hlt_followups (SQLite) | What is coming, an enquiry drafted to a clinic, a booked slot recorded, and the next follow-up. Actions: upcoming (R), enquiry (D), book (A), followup (R). Each action needs its own fields: upcoming needs nothing but op; enquiry needs doctor, preferred_window; book needs doctor, at_time; followup needs nothing but op. |
| R·D·A | `records` | ours | real | sangati.health.store: hlt_records + data/health/ (SQLite and files on this machine) | A record read, the file behind it, a report filed, the last visit written up, the numbers compared or followed, the questions for the visit, and the whole visit prepared. Actions: read (R), file_text (R), file (A), last_visit (D), compare (R), read_values (R), trend (R), questions (D), prepare_visit (D). Each action needs its own fields: read needs nothing but op; file_text needs record_id; file needs file_path, kind; last_visit needs nothing but op; compare needs nothing but op; read_values needs nothing but op; trend needs name; questions needs nothing but op; prepare_visit needs nothing but op. |
| R·D·A | `medicines` | ours | real | sangati.health.store: hlt_medicines (SQLite) | The list, a schedule built, reminders set, a dose logged as taken or skipped, and the adherence read. Actions: list (R), schedule (D), set_reminders (A), add (A), log_dose (A), adherence (R), stop (A). Each action needs its own fields: list needs nothing but op; schedule needs nothing but op; set_reminders needs schedule_draft_id; add needs name, dose; log_dose needs medicine; adherence needs nothing but op; stop needs medicine. |
| R·A | `symptoms` | ours | real | sangati.health.store: hlt_symptoms (SQLite) | One thing felt, written down, and the pattern read back. Actions: log (A), summary (R), pattern (R). Each action needs its own fields: log needs symptom; summary needs nothing but op; pattern needs nothing but op. |
| R·A | `family` | ours | real | sangati.health.store: hlt_members (SQLite) | Who the records are kept apart for, and a person added. Actions: read (R), add (A). Each action needs its own fields: read needs nothing but op; add needs name. |
| R·A | `vaccines` | ours | real | sangati.health.store: hlt_vaccines (SQLite) | One recorded as given or due, and what is due or overdue. Actions: add (A), due (R). Each action needs its own fields: add needs vaccine; due needs nothing but op. |
| R·A | `claims` | ours | real | sangati.health.store: hlt_claims (SQLite) | A claim logged, the ones still open, and a claim moved on. Actions: log (A), open (R), update (A). Each action needs its own fields: log needs insurer, claimed_paise; open needs nothing but op; update needs claim_id, status. |
| A | `documents` | ours | real | sangati.documents: book_files (Postgres) · made from this area's own rows | The visit summary for the doctor, the medicine sheet, and the claim pack, each a real file behind the key. Actions: visit_summary (A), medicine_sheet (A), claim_pack (A). |
| R·A | `connect` | ours | real | zapier.com/mcp (their app actions, their credentials) · reached through the health server | Zapier, and a page read off the web. Actions: zapier (A), fetch_page (R). Each action needs its own fields: zapier needs action; fetch_page needs url. |

built: 9 real, 0 partial, 0 upstream, 0 stub.

## People and relationships · sangati-people · 7 tools

Contacts, dates, replies owed, promises and drafts on our own store, plus the leaves people needs. Sending always needs a yes.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·D·A | `contacts` | ours | real | sangati.people.store: ppl_people + ppl_dates (SQLite, the owner's own contact list) | The list, the birthdays and anniversaries coming, and one thing remembered about a person. Actions: add (A), read (R), dates (R), gaps (R), remember (R·D), remembered (R·D). Each action needs its own fields: add needs name; read needs nothing but op; dates needs nothing but op; gaps needs nothing but op; remember needs nothing but op; remembered needs nothing but op. |
| D·A | `messages` | ours | real | sangati.people.store: ppl_drafts (SQLite) | A birthday message, a message about one thing, an email, and the send itself. Actions: birthday (D), draft (D), draft_email (D), send_email (A), send (A). Each action needs its own fields: birthday needs person; draft needs person; draft_email needs to; send_email needs draft_id; send needs draft_id. |
| R | `threads` | ours | real | sangati.people.store: ppl_threads (SQLite, a thread log the owner imported) | Who you owe a reply to, how far an important person has drifted, the last thing said either way, and the week's page of everyone who needs attention: promises late, replies owed, dates coming, people gone quiet and intros worth making. Actions: owe_a_reply (R), drift (R), last_exchange (R), attention (R). |
| R·A | `promises` | ours | real | sangati.people.store: ppl_promises (SQLite) | One logged, the ones open, and one marked kept. Actions: log (A), read (R), kept (A), overdue (R). Each action needs its own fields: log needs person, promise; read needs nothing but op; kept needs promise_id; overdue needs nothing but op. |
| R·A | `intros` | ours | real | sangati.people.store: ppl_intros (SQLite) | Two people worth introducing, and one recorded as introduced. Actions: suggest (R), made (A). Each action needs its own fields: suggest needs nothing but op; made needs a, b. |
| R·A | `groups` | ours | real | sangati.people.store: ppl_groups + ppl_group_members (SQLite) | A group with the people in it, and the groups read back. Actions: create (A), read (R). Each action needs its own fields: create needs name, members; read needs nothing but op. |
| R·A | `connect` | ours | real | Google Workspace APIs (gmail, sheets, drive, calendar, tasks, docs) · reached through the people server | Google, Zapier, and a page read off the web. Actions: google_read (R), google_write (A), zapier (A), fetch_page (R). Each action needs its own fields: google_read needs sub_op; google_write needs sub_op; zapier needs action; fetch_page needs url. |

built: 7 real, 0 partial, 0 upstream, 0 stub.

## Everyday operations · sangati-everyday · 12 tools

Documents, bills read from a file, vendors and repair requests on our own store, plus the leaves everyday needs.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·D·A | `bills` | ours | real | sangati.everyday.parse: the bill file itself, read on this machine | A bill read from a file, the reminder drafted, and one marked paid. Actions: read (R), add_from_photo (A), remind (D), pay (A). Each action needs its own fields: read needs nothing but op; add_from_photo needs vendor, grand_total_paise; remind needs bill_id; pay needs bill_id. |
| R·D·A | `documents` | ours | real | sangati.everyday.store: evd_documents + data/documents/ (SQLite and files on this machine) | What expires next, a document found or filed, the words inside them indexed, the notice and warranty sheets as files, and one general maker that sets any title and content into a real file and files it. Actions: expiring (R), find (R), file (A), list (R), index (R·D), index_one (R·D), index_search (R·D), notice_sheet (A), warranty_sheet (A), make (A). Each action needs its own fields: expiring needs nothing but op; find needs query; file needs file_path, title; list needs nothing but op; index needs nothing but op; index_one needs nothing but op; index_search needs nothing but op; notice_sheet needs nothing but op; warranty_sheet needs nothing but op; make needs title. |
| R·D·A | `vendors` | ours | real | sangati.everyday.store: evd_vendors (SQLite, the owner's own list of people who fix things) | A vendor found or registered, a request drafted with photos, the agreed visit recorded, and who is coming. Actions: find (R), register (D), request (D), book_visit (A), visits (R). Each action needs its own fields: find needs trade; register needs name, trade; request needs vendor, problem; book_visit needs vendor, when; visits needs nothing but op. |
| R·A | `renewals` | ours | real | sangati.everyday.store: evd_renewals (SQLite) | One added with its date, what is due or already past, and a date or amount changed later. Actions: add (A), read (R), edit (A), snooze (A). Each action needs its own fields: add needs what, due_on; read needs nothing but op; edit needs renewal; snooze needs renewal, days. |
| R·A | `subscriptions` | ours | real | sangati.everyday.store: evd_subscriptions (SQLite) | One added, what they cost a month and a year, and one stopped with the day and the reason kept. Actions: add (A), read (R), stop (A). Each action needs its own fields: add needs service, amount_paise; read needs nothing but op; stop needs subscription. |
| R·A | `notices` | ours | real | sangati.everyday.store: evd_notices (SQLite) | One filed with the date it asks something by, the ones still open, and one marked dealt with. Actions: file (A), read (R), done (A). Each action needs its own fields: file needs source, title; read needs nothing but op; done needs notice. |
| R·A | `parcels` | ours | real | sangati.everyday.store: evd_deliveries (SQLite) | One tracked, the ones on their way with the return window, and one marked received. Actions: add (A), read (R), received (A), returns (R). Each action needs its own fields: add needs item; read needs nothing but op; received needs parcel; returns needs nothing but op. |
| R·A | `household_list` | ours | real | sangati.everyday.store: evd_list (SQLite) | An item added, the list as it stands, and one marked bought. Actions: add (A), read (R), bought (A). Each action needs its own fields: add needs item; read needs nothing but op; bought needs item. |
| A | `forms` | ours | real | sangati.everyday.forms: the settings and contacts in this book, and the document store | A form's fields filled from what this book already knows, set as a real PDF, with every field it could not fill named rather than guessed. Actions: fill (A). Each action needs its own fields: fill needs form_title, fields. |
| A | `letters` | ours | real | sangati.everyday.letters: the contact list and the drafts store | A letter merged against the contact list: one personalised draft per person, nothing sent, and no way to send the batch on one approval. Actions: merge (A). Each action needs its own fields: merge needs template. |
| R | `links` | ours | real | Uber deep link format, developer.uber.com/docs/riders/ride-requests/tutorials/deep-links, opened and followed on 2026-12-11 | An Uber link with the trip filled in, a search on Swiggy, Blinkit, BigBasket or Flipkart, and which platforms are wired. Actions: ride (R), search (R), platforms (R). Each action needs its own fields: ride needs to; search needs query; platforms needs nothing but op. |
| R·D·A | `connect` | ours | real | sangati.business.store: biz_drafts (SQLite, data/sangati.db) · through the everyday server | Email, a form, Google, Zapier, a Notion or Airtable list, a payment link, and a page read off the web. Actions: draft_email (D), send_email (A), fill_form (D), google_read (R), google_write (A), zapier (A), payment_link (D), list_read (R), list_append (A), fetch_page (R). Each action needs its own fields: draft_email needs to; send_email needs draft_id; fill_form needs form_name, fields, answers; google_read needs sub_op; google_write needs sub_op; zapier needs action; payment_link needs nothing but op; list_read needs nothing but op; list_append needs record; fetch_page needs url. |

built: 12 real, 0 partial, 0 upstream, 0 stub.

## Education · sangati-education · 3 tools

The syllabus a subject is taught from, the past papers on file and the ones that match a topic, the exam dates with the work due before them written into the week plan, and the documents an exam season needs: a question paper, an answer key, a revision sheet and a marks sheet.

| scope | tool | plan | built | source | what it does / what blocks it |
|---|---|---|---|---|---|
| R·A | `syllabus` | ours | real | sangati.education.store: edu_syllabus (SQLite, the syllabus as it was stored) | A syllabus stored as it was given, with its topics, and read back so an agent can write a paper or a plan from it. Nothing is written from it here. Actions: add (A), read (R), revise (A), coverage (R). Each action needs its own fields: add needs subject; read needs nothing but op; revise needs subject, exam_on; coverage needs subject. |
| R·A | `papers` | ours | real | sangati.education.store: edu_papers (SQLite, the papers on file) | A paper kept on file, the ones on file, the ones that mention a topic with the count of hits and the sentence around it, a mark recorded for a paper, and the marks per subject with the way they are going. Actions: add (A), list (R), match (R), mark (A), trend (R), make (A), key (A). Each action needs its own fields: add needs subject, title; list needs nothing but op; match needs topic; mark needs subject, scored, out_of; trend needs nothing but op; make needs subject; key needs paper_id. |
| R·A | `exams` | ours | real | sangati.education.store: edu_exams + edu_exam_work (SQLite), with the exam in tim_events and its work in tim_tasks | An exam written into the calendar with the work due before it in the task list, one more piece of work, the exams ahead with the days left, a revision plan backwards from the exam date, one piece of work marked revised or put back, what slipped, and the revision sheet handed to the document maker as a payload. Actions: add (A), add_work (A), read (R), plan (A), revise (A), slipped (R), sheet (R), marksheet (A), move (A), clashes (R). Each action needs its own fields: add needs subject, on; add_work needs exam_id, what; read needs nothing but op; plan needs exam_id; revise needs work_id; slipped needs nothing but op; sheet needs exam_id; marksheet needs nothing but op; move needs exam_id, on; clashes needs nothing but op. |

built: 3 real, 0 partial, 0 upstream, 0 stub.
