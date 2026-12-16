// Fewer names, the way a person asks.
//
// One tool per noun, with an `op` that says what to do with it: `invoices` with
// op create, rather than create_invoice_in_billing next to draft_invoice next to
// read_unpaid_invoices. Nothing is lost: every op below is a tool that already
// existed, with its own handler, its own scope letter and its own approval step.
// The merged tool takes the strictest scope of its ops and asks for a yes only
// when the op it was called with is one that acts.
//
// The index is exported so a caller that knows an old name can still reach the
// tool that now carries it.

import { z } from 'zod';
import { ToolError } from './tool-error.mjs';
import { badArguments } from './arg-error.mjs';

// Tool names that stopped being tools when their op moved onto a neighbouring
// noun. A caller that learned the old path keeps working: the route reads this and
// runs the op the name used to be.
export const MERGED_AWAY = {
  finance: { close: { tool: 'books', op: 'close_month' } },
  people: { attention: { tool: 'threads', op: 'attention' } },
  // Listing every filed document is find with nothing to search for: one call
  // answers both questions, and it says which one it answered.
  everyday: { list_filed_documents: { tool: 'documents', op: 'find' } },
};

export const GROUPS = {
  business: [
    { name: 'invoices', title: 'Invoices and what is owed', description: 'The shop\'s invoices: what is unpaid, a draft, the invoice itself, a reminder and a payment link for one, a sale recorded with the money that paid for it, and money received against an invoice already in the book.', ops: [
      ['unpaid', 'read_unpaid_invoices'], ['draft', 'draft_invoice'], ['create', 'create_invoice_in_billing'],
      ['draft_from_text', 'draft_invoice_from_text'],
      ['sale', 'record_cash_sale'], ['mark_paid', 'record_payment'],
      ['remind', 'draft_followup_message'], ['payment_link', 'payment_link'],
      ['record_gst_registration', 'record_gst_registration'], ['gst_registration', 'read_gst_registration'], ['record_gst_deadline', 'record_gst_deadline'],
      ['duplicate', 'duplicate_invoice'], ['write_off', 'write_off_invoice'], ['discard_draft', 'discard_draft'],
    ] },
    { name: 'shop', title: 'The shop\'s own details', description: 'The name, address, phone, UPI id, GSTIN and website every document prints, and setting them.', ops: [
      ['read', 'read_shop_details'], ['set', 'set_shop_details'],
    ] },
    { name: 'customers', title: 'Customers and enquiries', description: 'One customer\'s history, a new customer, and a new enquiry logged.', ops: [
      ['history', 'read_customer_history'], ['add', 'add_customer'], ['edit', 'edit_customer'],
      ['delete', 'delete_customer'], ['restore', 'restore_customer'],
      ['enquiry', 'log_new_enquiry'], ['top', 'read_customer_ranking'],
      ['pull_indiamart', 'indiamart_pull'], ['indiamart_leads', 'indiamart_leads'],
      ['draft_indiamart_reply', 'indiamart_draft_reply'], ['discard', 'discard_draft'],
      ['handoff_indiamart_reply', 'indiamart_handoff_reply'],
      ['website', 'read_shop_website'], ['set_website', 'set_shop_website'],
    ] },
    { name: 'stock', title: 'Stock and suppliers', description: 'What is on hand, what to reorder, which suppliers are on the book and what each of them charges, what the rates compare to, and a purchase order drafted.', ops: [
      ['check', 'check_stock_level'], ['add_line', 'add_stock_line'], ['set_qty', 'set_stock_qty'], ['shortfall', 'read_stock_shortfall'],
      ['receive', 'receive_stock'], ['adjust', 'adjust_stock'], ['remove_line', 'remove_stock_line'],
      ['suppliers', 'read_suppliers'], ['add_supplier', 'add_supplier'], ['remove_supplier', 'remove_supplier'],
      ['set_rate', 'set_supplier_rate'], ['remove_rate', 'remove_rate'],
      ['compare_rates', 'compare_supplier_rates'], ['purchase_order', 'draft_purchase_order'],
    ] },
    { name: 'messages', title: 'Messages to customers and suppliers', description: 'Draft and send messages, or keep a customer or supplier reply with the original message.', ops: [
      ['broadcast', 'draft_broadcast'], ['send_whatsapp', 'send_whatsapp_message'], ['results', 'read_delivery_results'],
      ['draft_email', 'draft_email'], ['send_email', 'send_email'],
      ['save_thread', 'save_business_thread'], ['threads', 'read_business_threads'], ['draft_reply', 'draft_business_thread_reply'],
      ['discard_draft', 'discard_draft'],
    ] },
    { name: 'forms', title: 'Forms and registrations', description: 'A form filled from answers, and a person registered onto an event or list.', ops: [
      ['fill', 'fill_form'], ['register', 'register_person'],
    ] },
    { name: 'documents', title: 'The shop\'s paperwork as files', description: 'Cash memo, invoice, quotation, receipt, statement, deck, delivery challan and the purchase order already drafted, each a real file handed back behind the key.', ops: [
      ['cash_memo', 'make_cash_memo'], ['invoice', 'make_invoice'], ['quote', 'make_quote'], ['receipt', 'make_receipt'],
      ['statement', 'make_statement'], ['deck', 'make_deck'], ['challan', 'make_challan'],
      ['purchase_order', 'make_purchase_order'],
    ] },
    { name: 'connect', title: 'Another service', description: 'Google, Zapier, a Notion or Airtable list, a page read off the web, and three public lookups that need no key: a PIN code, an IFSC branch, and an exchange rate.', ops: [
      ['google_read', 'google_read'], ['google_write', 'google_write'], ['zapier', 'zapier_action'],
      ['list_read', 'list_store_read'], ['list_append', 'list_store_append'], ['fetch_page', 'fetch_page'],
      ['pincode', 'pincode'], ['ifsc', 'ifsc'], ['currency', 'currency'],
    ] },
    { name: 'rules', title: 'What watches this area on its own', description: 'The automations the plan lists for this area: what each watches, when it would fire, whether it is on, how its last run went, the switch that turns one off without deleting it, and a run now, which is a dry run unless you ask for a real one.', ops: [
      ['read', 'rules', 'read'], ['switch', 'rules', 'switch'], ['run', 'rules', 'run'],
    ] },
    { name: 'find', title: 'Find one thing across the book', description: 'One search over every area this key holds: the words in, the rows that carry them out, each with the tool and action that opens it. It reads only the areas the key holds and writes nothing.', ops: [
      ['search', 'find'],
    ] },
  ],

  finance: [
    { name: 'books', title: 'The books and the cash', description: 'Spending and subscriptions, the cash-flow read, the forecast, what a provider charges, and the month closed with every row that does not add up.', ops: [
      ['summary', 'track_expenses_and_subscriptions', 'summary'],
      ['import', 'track_expenses_and_subscriptions', 'import'],
      ['categorise', 'track_expenses_and_subscriptions', 'categorise'],
      ['subscriptions', 'track_expenses_and_subscriptions', 'subscriptions'],
      ['transactions', 'track_expenses_and_subscriptions', 'transactions'],
      ['cash_flow', 'understand_cash_flow_and_budgets'],
      ['forecast', 'forecast_cash_flow'], ['compare_providers', 'compare_service_providers'],
      ['close_month', 'monthly_close'], ['compare_months', 'compare_months'],
    ] },
    { name: 'bills', title: 'Bills, payments and credit notes', description: 'What is due in pay-by order, a bill added, one marked paid, a reminder, a payment link, and credit notes issued or refunded. Paying is not done here: a payment link is words for the payer\'s own UPI app, and no money moves.', ops: [
      ['payables', 'read_payables'], ['list', 'manage_bills_and_payments', 'list'], ['add', 'manage_bills_and_payments', 'add'],
      ['remind', 'manage_bills_and_payments', 'remind'], ['mark_paid', 'manage_bills_and_payments', 'mark_paid'],
      ['request_payment', 'manage_bills_and_payments', 'request_payment'],
      ['payment_link', 'payment_link'], ['credit_note', 'add_credit_note'], ['credit_notes', 'read_credit_notes'],
    ] },
    { name: 'gst', title: 'GST', description: 'One tax row on a bill or invoice, the month\'s return built from those rows, and the summary as a file.', ops: [
      ['record', 'record_gst_entry'], ['return', 'prepare_gst_return'], ['summary_file', 'make_gst_summary'], ['gaps', 'read_gst_gaps'],
    ] },
    { name: 'receivables', title: 'What customers owe, by age', description: 'The ageing read in buckets, and the same as a sheet.', ops: [
      ['ageing', 'read_receivables_ageing'], ['ageing_file', 'make_ageing_sheet'],
    ] },
    { name: 'bank', title: 'The bank statement', description: 'Which invoice or bill a bank row settled, suggested and then recorded.', ops: [
      ['suggest', 'suggest_bank_matches'], ['match', 'match_bank_row'],
    ] },
    { name: 'loans', title: 'Loans and EMIs', description: 'A loan added, what is left on each, and an EMI recorded as paid.', ops: [
      ['add', 'add_loan'], ['read', 'read_loans'], ['pay_emi', 'pay_emi'],
      ['record_credit_score', 'record_credit_score'], ['credit_score', 'read_credit_score'],
    ] },
    { name: 'cards', title: 'Cashback benefits on your cards', description: 'Keeps cashback terms and cap usage and compares what you could earn on a planned purchase.', ops: [
      ['save_benefit', 'save_card_benefit'], ['record_usage', 'record_card_benefit_usage'], ['compare', 'compare_card_benefits'],
    ] },
    { name: 'money_math', title: 'Money arithmetic', description: 'The small sums a person asks for in one sentence: what a loan repayment comes to, what simple and compound interest add up to, how a bill splits, what GST is inside a price, and what a discount leaves. Every one is a read: numbers in, an answer out, nothing written.', ops: [
      ['emi', 'emi_calculator'], ['simple_interest', 'simple_interest_calculator'],
      ['compound_interest', 'compound_interest_calculator'], ['split', 'split_bill_calculator'],
      ['gst', 'gst_on_amount'], ['discount', 'discount_calculator'],
    ] },
    { name: 'savings', title: 'Savings goals and tax set aside', description: 'A goal, money into it, the progress, and the share of the month put aside for tax.', ops: [
      ['add_goal', 'add_savings_goal'], ['contribute', 'save_towards_goal'], ['goals', 'read_savings_goals'],
      ['set_aside_tax', 'set_aside_tax'], ['tax_set_aside', 'read_tax_set_aside'],
    ] },
    { name: 'documents', title: 'Statements and the review deck as files', description: 'The statement of what is owed and the month\'s review deck, each a real file behind the key.', ops: [
      ['statement', 'make_statement'], ['deck', 'make_deck'], ['payables_checklist', 'make_payables_checklist'], ['recurring_charge_review', 'make_recurring_charge_review'],
    ] },
    { name: 'connect', title: 'Another service', description: 'Zapier, a Notion or Airtable list, a page read off the web, and an exchange rate that needs no key.', ops: [
      ['zapier', 'zapier_action'], ['list_read', 'list_store_read'], ['list_append', 'list_store_append'], ['fetch_page', 'fetch_page'],
      ['currency', 'currency'],
    ] },
    { name: 'rules', title: 'What watches this area on its own', description: 'The automations the plan lists for this area: what each watches, when it would fire, whether it is on, how its last run went, the switch that turns one off without deleting it, and a run now, which is a dry run unless you ask for a real one.', ops: [
      ['read', 'rules', 'read'], ['switch', 'rules', 'switch'], ['run', 'rules', 'run'],
    ] },
    { name: 'find', title: 'Find one thing across the book', description: 'One search over every area this key holds: the words in, the rows that carry them out, each with the tool and action that opens it. It reads only the areas the key holds and writes nothing.', ops: [
      ['search', 'find'],
    ] },
  ],

  time: [
    { name: 'calendar', title: 'The calendar', description: 'What is on, the free slots, an event made or moved, and a focus block planned.', ops: [
      ['read', 'read_calendar'], ['free_slots', 'find_free_slots'], ['move', 'create_or_move_event'], ['focus', 'plan_focus_block'],
    ] },
    { name: 'tasks', title: 'The task list', description: 'The list, a task added, and what slipped.', ops: [
      ['read', 'read_task_list'], ['add', 'create_task'], ['remove', 'remove_task'],
      ['slipped', 'read_what_slipped'], ['overdue', 'read_overdue_tasks'],
    ] },
    { name: 'week', title: 'The week', description: 'The week planned with the travel between places, what got done against what was planned, the review, and today: the calendar, what is due and late, the money due, who is waiting on a reply, the first free slot, and the weather for the first place the day names.', ops: [
      ['plan', 'plan_week'], ['planned_vs_done', 'read_planned_vs_done'], ['review', 'weekly_review'], ['today', 'build_daily_brief'], ['load', 'read_week_load'],
    ] },
    { name: 'blocks', title: 'Blocks that repeat and blocks to protect', description: 'A recurring block written to the calendar, and a block protected by moving what clashes.', ops: [
      ['recurring', 'add_recurring_block'], ['protect', 'protect_block'],
    ] },
    { name: 'meeting_prep', title: 'Prepare for a meeting', description: 'The last thread with the person, the promises open to them, what is remembered, and the meetings already booked.', ops: [
      ['person', 'meeting_prep'],
    ] },
    { name: 'documents', title: 'The week as a file', description: 'The week plan and the week review, each a real file behind the key.', ops: [
      ['plan_file', 'make_week_plan'], ['review_file', 'make_week_review'], ['agenda_file', 'make_meeting_agenda'],
      ['brief_file', 'make_meeting_brief'],
    ] },
    { name: 'connect', title: 'Another service', description: 'Google Calendar and Tasks, Zapier, a page read off the web, and the weather and the coordinates of a place, neither of which needs a key.', ops: [
      ['google_read', 'google_read'], ['google_write', 'google_write'], ['zapier', 'zapier_action'], ['fetch_page', 'fetch_page'],
      ['weather', 'weather'], ['place', 'place'],
    ] },
    { name: 'rules', title: 'What watches this area on its own', description: 'The automations the plan lists for this area: what each watches, when it would fire, whether it is on, how its last run went, the switch that turns one off without deleting it, and a run now, which is a dry run unless you ask for a real one.', ops: [
      ['read', 'rules', 'read'], ['switch', 'rules', 'switch'], ['run', 'rules', 'run'],
    ] },
    { name: 'find', title: 'Find one thing across the book', description: 'One search over every area this key holds: the words in, the rows that carry them out, each with the tool and action that opens it. It reads only the areas the key holds and writes nothing.', ops: [
      ['search', 'find'],
    ] },
  ],

  health: [
    { name: 'appointments', title: 'Appointments and follow-ups', description: 'What is coming, an enquiry drafted to a clinic, a booked slot recorded, and the next follow-up.', ops: [
      ['upcoming', 'read_upcoming_appointments'], ['enquiry', 'draft_booking_enquiry'],
      ['book', 'book_appointment'], ['followup', 'read_next_followup'],
    ] },
    { name: 'records', title: 'Records, reports and the visit', description: 'A record read, the file behind it, a report filed, the last visit written up, the numbers compared or followed, the questions for the visit, and the whole visit prepared.', ops: [
      ['read', 'read_stored_record'], ['file_text', 'read_report_file'], ['file', 'file_new_report'],
      ['reseal', 'reseal_records'],
      ['last_visit', 'summarise_last_visit'], ['compare', 'compare_lab_values', 'compare'], ['read_values', 'compare_lab_values', 'read'], ['trend', 'read_lab_trend'],
      ['questions', 'draft_visit_questions'], ['prepare_visit', 'prepare_visit'],
    ] },
    { name: 'medicines', title: 'Medicines, doses and reminders', description: 'The list, a schedule built, reminders set, a dose logged as taken or skipped, and the adherence read.', ops: [
      ['list', 'read_medicine_list'], ['schedule', 'build_medicine_schedule'], ['set_reminders', 'set_medicine_reminders'],
      ['add', 'add_medicine'], ['log_dose', 'log_medicine_dose'], ['adherence', 'read_adherence'], ['stop', 'stop_medicine'],
    ] },
    { name: 'symptoms', title: 'Symptoms', description: 'One thing felt, written down, and the pattern read back.', ops: [
      ['log', 'log_symptom'], ['summary', 'read_symptom_summary'], ['pattern', 'read_symptom_pattern'],
    ] },
    { name: 'family', title: 'The family', description: 'Who the records are kept apart for, and a person added.', ops: [
      ['read', 'read_family_members'], ['add', 'add_family_member'],
    ] },
    { name: 'vaccines', title: 'Vaccines', description: 'One recorded as given or due, and what is due or overdue.', ops: [
      ['add', 'add_vaccination'], ['due', 'read_vaccinations_due'],
    ] },
    { name: 'claims', title: 'Insurance claims', description: 'A claim logged, the ones still open, and a claim moved on.', ops: [
      ['log', 'log_insurance_claim'], ['open', 'read_pending_claims'], ['update', 'update_claim_status'],
    ] },
    { name: 'documents', title: 'Health documents as files', description: 'The visit summary for the doctor, the medicine sheet, the claim pack and the vaccine card, each a real file behind the key.', ops: [
      ['visit_summary', 'make_visit_summary'], ['medicine_sheet', 'make_prescription_sheet'], ['claim_pack', 'make_claim_pack'],
      ['vaccine_card', 'make_vaccine_card'],
    ] },
    { name: 'connect', title: 'Another service', description: 'Zapier, and a page read off the web.', ops: [
      ['zapier', 'zapier_action'], ['fetch_page', 'fetch_page'],
    ] },
    { name: 'rules', title: 'What watches this area on its own', description: 'The automations the plan lists for this area: what each watches, when it would fire, whether it is on, how its last run went, the switch that turns one off without deleting it, and a run now, which is a dry run unless you ask for a real one.', ops: [
      ['read', 'rules', 'read'], ['switch', 'rules', 'switch'], ['run', 'rules', 'run'],
    ] },
    { name: 'find', title: 'Find one thing across the book', description: 'One search over every area this key holds: the words in, the rows that carry them out, each with the tool and action that opens it. It reads only the areas the key holds and writes nothing.', ops: [
      ['search', 'find'],
    ] },
  ],

  people: [
    { name: 'family', title: 'Family dates and promises', description: 'Keep family contacts, confirmed school dates and dated promises in your own book.', ops: [
      ['add_member', 'add_family_contact'], ['school_date', 'record_family_school_date'], ['promise', 'record_family_promise'], ['read', 'read_family_book'],
    ] },
    { name: 'contacts', title: 'Contacts, dates and what is remembered', description: 'The list, the birthdays and anniversaries coming, one thing remembered about a person, and a whole list brought in from a CSV or a vCard.', ops: [
      ['add', 'add_contact'], ['read', 'read_contacts'], ['dates', 'read_birthdays_and_dates'], ['gaps', 'read_contact_gaps'], ['remember', 'remember_about_person', 'remember'], ['remembered', 'remember_about_person', 'read'],
      ['preview_import', 'preview_contact_import'], ['import', 'import_contacts'],
    ] },
    { name: 'messages', title: 'Messages to people', description: 'A birthday message, a message about one thing, an email, and the send itself.', ops: [
      ['birthday', 'draft_birthday_message'], ['draft', 'draft_message_to_one_person'],
      ['draft_email', 'draft_email'], ['send_email', 'send_email'], ['send', 'send_message'],
    ] },
    { name: 'threads', title: 'Threads, who has gone quiet, and who needs attention', description: 'Who you owe a reply to, how far an important person has drifted, the last thing said either way, and the week\'s page of everyone who needs attention: promises late, replies owed, dates coming, people gone quiet and intros worth making.', ops: [
      ['owe_a_reply', 'read_who_you_owe_a_reply'], ['drift', 'read_relationship_drift'], ['last_exchange', 'read_last_exchange'],
      ['attention', 'weekly_attention_read'],
    ] },
    { name: 'promises', title: 'Promises', description: 'One logged, the ones open, and one marked kept.', ops: [
      ['log', 'log_a_promise'], ['read', 'read_promises'], ['kept', 'mark_promise_kept'], ['overdue', 'read_overdue_promises'],
    ] },
    { name: 'intros', title: 'Introductions', description: 'Two people worth introducing, and one recorded as introduced.', ops: [
      ['suggest', 'suggest_intros'], ['made', 'log_intro_made'],
    ] },
    { name: 'groups', title: 'Groups', description: 'A group with the people in it, and the groups read back.', ops: [
      ['create', 'create_group'], ['read', 'read_groups'],
    ] },
    { name: 'connect', title: 'Another service', description: 'Google, Zapier, and a page read off the web.', ops: [
      ['google_read', 'google_read'], ['google_write', 'google_write'], ['zapier', 'zapier_action'], ['fetch_page', 'fetch_page'],
    ] },
    { name: 'rules', title: 'What watches this area on its own', description: 'The automations the plan lists for this area: what each watches, when it would fire, whether it is on, how its last run went, the switch that turns one off without deleting it, and a run now, which is a dry run unless you ask for a real one.', ops: [
      ['read', 'rules', 'read'], ['switch', 'rules', 'switch'], ['run', 'rules', 'run'],
    ] },
    { name: 'find', title: 'Find one thing across the book', description: 'One search over every area this key holds: the words in, the rows that carry them out, each with the tool and action that opens it. It reads only the areas the key holds and writes nothing.', ops: [
      ['search', 'find'],
    ] },
  ],

  everyday: [
    { name: 'bills', title: 'Bills at home', description: 'A bill read from a file, the reminder drafted, and one marked paid.', ops: [
      ['read', 'read_bill'], ['add_from_photo', 'file_bill_from_photo'], ['remind', 'draft_bill_reminder'], ['pay', 'pay_bill'],
    ] },
    { name: 'documents', title: 'The house\'s documents', description: 'What expires next, a document found or filed, the words inside them indexed, the notice and warranty sheets as files, and one general maker that sets any title and content into a real file and files it.', ops: [
      ['expiring', 'read_what_expires_next'], ['find', 'find_document'], ['file', 'file_document'],
      ['index', 'index_documents', 'all'], ['index_one', 'index_documents', 'one'], ['index_search', 'index_documents', 'search'], ['notice_sheet', 'make_notice_sheet'], ['warranty_sheet', 'make_warranty_sheet'],
      ['make', 'make_document'],
    ] },
    { name: 'vendors', title: 'Vendors and visits', description: 'A vendor found or registered, a request drafted with photos, the agreed visit recorded, and who is coming.', ops: [
      ['find', 'find_vendor'], ['register', 'register_vendor'], ['request', 'draft_request_with_photos'],
      ['book_visit', 'book_visit'], ['visits', 'read_visits_upcoming'],
    ] },
    { name: 'renewals', title: 'Renewals and warranties', description: 'One added with its date, what is due or already past, and a date or amount changed later.', ops: [
      ['add', 'add_renewal'], ['read', 'read_renewals'], ['edit', 'edit_renewal'], ['snooze', 'snooze_renewal'],
    ] },
    { name: 'subscriptions', title: 'Subscriptions', description: 'One added, what they cost a month and a year, and one stopped with the day and the reason kept.', ops: [
      ['add', 'add_subscription'], ['read', 'read_subscriptions'], ['stop', 'stop_subscription'],
    ] },
    { name: 'notices', title: 'Notices from school and the society', description: 'One filed with the date it asks something by, the ones still open, and one marked dealt with.', ops: [
      ['file', 'file_notice'], ['read', 'read_notices'], ['done', 'close_notice'],
    ] },
    { name: 'parcels', title: 'Parcels', description: 'One tracked, the ones on their way with the return window, and one marked received.', ops: [
      ['add', 'add_delivery'], ['read', 'read_deliveries'], ['received', 'receive_parcel'], ['returns', 'read_return_windows'],
    ] },
    { name: 'notes', title: 'The small things worth keeping', description: 'One line in, kept as written, with its tags and whether it is pinned: read back by tag, by date or by the pinned ones, searched, changed, archived, or handed to the document maker as a sheet. Nothing is summarised and nothing is deleted.', ops: [
      ['add', 'keep_note'], ['read', 'read_notes'], ['search', 'search_notes'], ['update', 'update_note'], ['archive', 'archive_note'], ['sheet', 'notes_sheet'],
    ] },
    { name: 'household_list', title: 'The list that comes round', description: 'An item added, the list as it stands, and one marked bought.', ops: [
      ['add', 'add_list_item'], ['read', 'read_household_list'], ['bought', 'mark_list_item_bought'],
    ] },
    { name: 'forms', title: 'A form filled from the book', description: 'A form\'s fields filled from what this book already knows, set as a real PDF, with every field it could not fill named rather than guessed.', ops: [
      ['fill', 'fill_form_from_book'],
    ] },
    { name: 'files', title: 'Small file jobs', description: 'Put PDFs together, take pages out, turn photos into one PDF, make a QR code, and take the camera, the dates, the location and the author out of a photo or a PDF before it is sent. Each one writes a real file and hands it back.', ops: [
      ['merge', 'pdf_merge'], ['split', 'pdf_split'], ['images_to_pdf', 'images_to_pdf'], ['qr', 'qr_code'],
      ['count', 'word_count'], ['tidy', 'tidy_list'], ['convert', 'convert_units'],
      ['resize', 'resize_image'], ['to_format', 'convert_image'], ['compress', 'compress_pdf'],
      ['strip_metadata', 'strip_metadata'],
    ] },
    { name: 'poster', title: 'Posters, thumbnails and social images', description: 'A headline, a kicker, a subline and a footer set onto a canvas of the size you name, in this house style, handed back as a PDF at that exact size and an SVG of the same layout. No pictures, no stock art.', ops: [
      ['make', 'poster'],
    ] },
    { name: 'letters', title: 'One letter to a list of people', description: 'A letter merged against the contact list: one personalised draft per person, nothing sent, and no way to send the batch on one approval.', ops: [
      ['merge', 'merge_letter'],
    ] },
    { name: 'links', title: 'Links out to other apps', description: 'An Uber link with the trip filled in, a search on Swiggy, Blinkit, BigBasket or Flipkart, and which platforms are wired.', ops: [
      ['ride', 'ride_link'], ['search', 'open_platform_search'], ['platforms', 'read_platform_links'],
    ] },
    { name: 'connect', title: 'Another service', description: 'Email, a form, Google, Zapier, a Notion or Airtable list, a payment link, a page read off the web, and three public lookups that need no key: the weather, a place, and a PIN code.', ops: [
      ['draft_email', 'draft_email'], ['send_email', 'send_email'], ['fill_form', 'fill_form'],
      ['google_read', 'google_read'], ['google_write', 'google_write'], ['zapier', 'zapier_action'],
      ['payment_link', 'payment_link'], ['list_read', 'list_store_read'], ['list_append', 'list_store_append'], ['fetch_page', 'fetch_page'],
      ['weather', 'weather'], ['place', 'place'], ['pincode', 'pincode'],
    ] },
    { name: 'rules', title: 'What watches this area on its own', description: 'The automations the plan lists for this area: what each watches, when it would fire, whether it is on, how its last run went, the switch that turns one off without deleting it, and a run now, which is a dry run unless you ask for a real one.', ops: [
      ['read', 'rules', 'read'], ['switch', 'rules', 'switch'], ['run', 'rules', 'run'],
    ] },
    { name: 'find', title: 'Find one thing across the book', description: 'One search over every area this key holds: the words in, the rows that carry them out, each with the tool and action that opens it. It reads only the areas the key holds and writes nothing.', ops: [
      ['search', 'find'],
    ] },
  ],

  education: [
    { name: 'syllabus', title: 'The syllabus a subject is taught from', description: 'A syllabus stored as it was given, with its topics, read back so an agent can write a paper or a plan from it, how much of it the papers on file cover, and the topics no stored paper mentions. Nothing is written from it here.', ops: [
      ['add', 'store_syllabus'], ['read', 'read_syllabus'], ['revise', 'make_revision_sheet'], ['coverage', 'syllabus_coverage'], ['gaps', 'read_topic_gaps'],
    ] },
    { name: 'papers', title: 'Past papers and the marks for them', description: 'A paper kept on file, the papers on file by subject, class, year or topic with the hits and the sentence around it, a mark recorded for a paper, and the marks per subject with the way they are going.', ops: [
      ['add', 'store_paper'], ['find', 'find_papers'],
      ['mark', 'record_mark'], ['trend', 'read_marks_trend'],
      ['make', 'make_question_paper'], ['key', 'make_answer_key'],
    ] },
    { name: 'reports', title: 'Reports for a parent or a tutor', description: 'How the term is going, from the marks on file, and a revision plan that spreads the syllabus topics over the days left.', ops: [
      ['progress', 'progress_report'], ['plan_file', 'revision_plan_file'],
      ['checklist', 'revision_checklist_file'], ['study_log', 'study_log_file'],
      ['exam_checklist', 'exam_checklist_file'], ['marks_trend', 'marks_trend_sheet_file'],
      ['deadlines', 'deadlines_sheet_file'], ['worked_solution', 'make_worked_solution'], ['check_solution', 'check_marking_scheme'], ['chart_file', 'make_study_chart'],
    ] },
    { name: 'exams', title: 'Exams, the work before them, and the revision', description: 'An exam written into the calendar with the work due before it in the task list, one more piece of work, the exams ahead with the days left and what is left to do for each, a revision plan backwards from the exam date, one piece of work marked revised or put back, what slipped, and the revision sheet handed to the document maker as a payload.', ops: [
      ['add', 'add_exam'], ['add_work', 'add_exam_work'], ['read', 'read_exams'],
      ['plan', 'plan_revision'], ['revise', 'mark_revised'], ['slipped', 'read_what_slipped'],
      ['sheet', 'revision_sheet_for_document_maker'], ['marksheet', 'make_marksheet'],
      ['move', 'move_exam'], ['clashes', 'exam_clashes'], ['countdown', 'read_exam_countdown'],
    ] },
    { name: 'rules', title: 'What watches this area on its own', description: 'The automations the plan lists for this area: what each watches, when it would fire, whether it is on, how its last run went, the switch that turns one off without deleting it, and a run now, which is a dry run unless you ask for a real one.', ops: [
      ['read', 'rules', 'read'], ['switch', 'rules', 'switch'], ['run', 'rules', 'run'],
    ] },
    { name: 'find', title: 'Find one thing across the book', description: 'One search over every area this key holds: the words in, the rows that carry them out, each with the tool and action that opens it. It reads only the areas the key holds and writes nothing.', ops: [
      ['search', 'find'],
    ] },
  ],
};

// Old name → the tool that carries it now, and the op that reaches it.
const index = new Map();
for (const [area, groups] of Object.entries(GROUPS)) {
  for (const g of groups) {
    for (const [op, oldName] of g.ops) {
      if (index.has(`${area}:${oldName}`)) continue;
      index.set(`${area}:${oldName}`, { tool: g.name, op });
    }
  }
}

export function oldNameIndex(area) {
  const out = {};
  for (const [k, v] of index) {
    const [a, name] = k.split(':');
    if (a === area) out[name] = v;
  }
  return out;
}

// A tool a caller knows by its old name, resolved to the merged tool and the op.
export function resolveOld(vertical, name) {
  const hit = index.get(`${vertical.id}:${name}`);
  if (!hit) return null;
  const tool = vertical.tools.find((t) => t.name === hit.tool);
  return tool ? { tool, op: hit.op } : null;
}

export function mergedTools(area, all) {
  const groups = GROUPS[area];
  if (!groups) throw new Error(`No merge table for "${area}".`);
  const byName = new Map(all.map((t) => [t.name, t]));
  const claimed = new Set();
  const tools = groups.map((g) => {
    // A tool that carries its own op (google_read, meeting_prep, index_documents)
    // needs that op set. When the merged op's name is one of the inner tool's own
    // ops, it is passed straight through; when it is not, the caller's op is left
    // alone, because the caller is choosing among the inner tool's own actions.
    const opValues = (schema) => {
      try {
        if (Array.isArray(schema?.options)) return schema.options;
        const values = schema?._def?.values;
        if (Array.isArray(values)) return values;
        if (schema?._def?.entries) return Object.values(schema._def.entries);
      } catch { /* not an enum */ }
      return null;
    };
    const ops = g.ops.map(([op, name, innerOp = null]) => {
      const inner = byName.get(name);
      if (!inner) throw new Error(`${area}/${g.name}: there is no tool called ${name} to merge`);
      claimed.add(name);
      const own = innerOp || (opValues(inner.input?.op)?.includes(op) ? op : null);
      return [op, inner, own];
    });
    const opMap = new Map(ops.map(([op, inner, innerOp]) => [op, { inner, innerOp }]));
    // What each action needs, read from the same schema that refuses a call
    // without it. The outer shape is loose on purpose (one shape covers every
    // action), so without this a client reading the schema would see only `op`
    // and send a call the action cannot run.
    const requiredFor = (inner) => {
      const input = inner.input;
      if (!input) return [];
      const fields = typeof input.parse === 'function' ? (input.shape || {}) : input;
      const out = [];
      // An action that carries its own actions (google_read with gmail_search,
      // sheets_read, ...) needs to be told which one, and each of those has its
      // own fields: the honest declaration is the sub_op, not a flat list.
      if (Array.isArray(opValues(fields.op))) {
        out.push('sub_op');
        return out;
      }
      for (const [field, type] of Object.entries(fields)) {
        if (field === 'op') continue;
        let optional = false;
        try { optional = typeof type?.isOptional === 'function' ? type.isOptional() : false; } catch { optional = false; }
        if (!optional) out.push(field);
      }
      return out;
    };
    const opRequires = Object.fromEntries(ops.map(([op, inner]) => [op, requiredFor(inner)]));
    // An action that needs one of two ids declares it here, as groups: the call
    // must carry at least one field from each group. A flat required list cannot
    // say "one of these", and a handler that guesses ends up looking up
    // "undefined" and reporting a row nobody named.
    const oneOfPerOp = {};
    for (const [op, inner] of ops) {
      const groups = Array.isArray(inner.one_of) ? inner.one_of.filter((g) => Array.isArray(g) && g.length) : [];
      if (groups.length) oneOfPerOp[op] = groups.map((g) => g.map(String));
    }
    // A tool that carries one action does not need to be told which one.
    const onlyOp = ops.length === 1 ? ops[0][0] : null;
    // What each action needs, in the schema itself. It used to live in a side key
    // and in prose, and a client that reads only the JSON schema saw one flat list
    // of every field and no way to know which action wanted which: a model then
    // sent a call the action could not run and got a raw validation error. The
    // answer belongs where the caller looks.
    const opHelp = ops.map(([op]) => (opRequires[op].length ? `${op} needs ${opRequires[op].join(', ')}` : `${op} needs nothing but op`)).join('; ');
    const inputShape = { op: (onlyOp ? z.enum([onlyOp]).optional() : z.enum(ops.map(([op]) => op))).describe(`Which action. What each one needs: ${opHelp}.`) };
    // A tool whose actions each have their own op needs a second name for it.
    const needsSubOp = ops.some(([, inner]) => Array.isArray(opValues(inner.input?.op)));
    // Which sub-ops each action takes, as data. Published in the schema so a
    // strict client can build a valid call without reading prose, and kept as a
    // map because the same tool's actions do not all take the same ones.
    const subOpsPerOp = {};
    if (needsSubOp) {
      const perAction = ops
        .filter(([, inner]) => Array.isArray(opValues(inner.input?.op)))
        .map(([op, inner]) => {
          subOpsPerOp[op] = opValues(inner.input.op).map(String);
          return `${op}: ${opValues(inner.input.op).join(', ')}`;
        });
      // Every sub-op any action takes, as one enum: a client that reads only the
      // type still gets the real values, and the action's own check below still
      // refuses one that belongs to a different action.
      const allSubOps = [...new Set(Object.values(subOpsPerOp).flat())];
      inputShape.sub_op = z.enum(allSubOps).optional()
        .describe(`When the action itself has actions, name which one here. ${perAction.join('; ')}.`);
    }
    for (const [, inner] of ops) {
      for (const [field, type] of Object.entries(inner.input || {})) {
        if (field === 'op' || field in inputShape) continue;
        let loose = type;
        try {
          // A default belongs to the one action that declared it. Carried into the
          // shared shape it would be filled in for every other action, and an
          // action with a different set of values would refuse a field the caller
          // never sent. The default is dropped here and the action's own schema
          // puts it back when that action runs.
          const kind = type && type.def && type.def.type;
          if (kind === 'default' && typeof type.unwrap === 'function') loose = type.unwrap();
          const optional = typeof loose?.isOptional === 'function' && loose.isOptional();
          if (!optional && typeof loose?.optional === 'function') loose = loose.optional();
        } catch { /* a schema that cannot be made optional is left as it is */ }
        inputShape[field] = loose;
      }
    }
    // An inner tool that carries its own op (bills, lab compare, a remembered
    // note) is given that op, so the merged name never overwrites it. The inner
    // tool's own schema then runs, so its defaults and its required fields are
    // exactly what they were before the merge: a loose outer schema must not
    // change what a handler receives.
    // Some inner tools carry their own op (google_read with gmail_search). When
    // the merged op's name is not one of those, the caller names it in sub_op,
    // because `op` is already taken by the action on the merged tool.
    const withInnerOp = (args, innerOp) => {
      if (innerOp) return { ...args, op: innerOp };
      if (args && args.sub_op) return { ...args, op: String(args.sub_op) };
      return args;
    };
    // The action's own schema decides what its fields mean. A field that is
    // missing or wrong is the caller's mistake, so it comes back as BAD_ARGUMENTS
    // with the schema's own message, not as a server error.
    const parseInner = (inner, args) => {
      try {
        // A field the caller did not send must not arrive as an explicit
        // undefined: the action's own default would not apply, and it would refuse
        // a field it has a default for.
        if (args && typeof args === 'object') {
          args = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
        }
        if (!inner.input) return args;
        // An action with its own actions is told which one in sub_op. Saying "needs
        // op" would send the caller to a field this tool has already used for
        // something else.
        const innerOps = opValues(inner.input.op);
        if (Array.isArray(innerOps) && !(args && (args.op && innerOps.includes(args.op)))) {
          throw new ToolError('BAD_ARGUMENTS', `${g.name} op ${actionOf(args) || '?'} needs sub_op (one of: ${innerOps.join(', ')}). Nothing ran.`);
        }
        if (typeof inner.input.parse === 'function') return inner.input.parse(args);
        if (!Object.keys(inner.input).length) return args;
        if (!inner.schema) inner.schema = z.object(inner.input);
        return inner.schema.parse(args);
      } catch (err) {
        if (err instanceof ToolError) throw err;
        // The action's own schema said no: name the field it wanted, in words,
        // and list the fields this action takes after that.
        throw badArguments(err, { tool: `${inner.name} (${g.name} op ${actionOf(args) || '?'})`, fields: Object.keys(inner.input || {}) });
      }
    };
    const scopes = new Set(ops.map(([, t]) => String(t.scope)));
    const scope = ['R', 'D', 'A'].filter((s) => [...scopes].some((x) => x.split('·').includes(s))).join('·');
    // The action is normally args.op. A caller that knows an old name and also
    // passes that tool's own op (google_read with op gmail_search) names the
    // action as __op instead, so the two never collide.
    const actionOf = (args) => {
      if (!args) return onlyOp || undefined;
      if (onlyOp && !args.op && !args.__op) return onlyOp;
      // A caller's op wins when it names one of this tool's actions. When it does
      // not, it is the inner tool's own op (google_read with op gmail_search), and
      // the action is the one the old name resolved to.
      if (args.op && opMap.has(args.op)) return args.op;
      return args.__op || args.op;
    };
    const pick = (args) => {
      const hit = opMap.get(actionOf(args));
      if (!hit) {
        const err = new Error(`${g.name} takes op: ${[...opMap.keys()].join(', ')}. Nothing ran.`);
        err.code = 'UNKNOWN_ACTION';
        throw err;
      }
      return hit;
    };
    return {
      name: g.name,
      title: g.title,
      scope,
      status: 'ours',
      built: 'real',
      description: `${g.description} Actions: ${ops.map(([op, t]) => `${op} (${t.scope})`).join(', ')}.${Object.values(opRequires).some((f) => f.length) ? ` Each action needs its own fields: ${ops.map(([op]) => (opRequires[op].length ? `${op} needs ${opRequires[op].join(', ')}` : `${op} needs nothing but op`)).join('; ')}.` : ''}`,
      // The same list, as data, so a client can read it without parsing prose.
      op_requires: opRequires,
      // The sub-ops each action takes, for the tools that have them.
      ...(Object.keys(subOpsPerOp).length ? { sub_ops_per_op: subOpsPerOp } : {}),
      // "One of these ids", per action, for the actions that need it.
      ...(Object.keys(oneOfPerOp).length ? { one_of_per_op: oneOfPerOp } : {}),
      source: ops[0][1].source,
      // The actions this one name carries, in the order a person would ask.
      ops: ops.map(([op]) => op),
      // The ones that only read: a not-found refusal names one of these, because
      // that is where a caller gets a real id without a person.
      read_ops: ops.filter(([, t]) => !String(t.scope).includes('A') && !String(t.scope).includes('D')).map(([op]) => op),
      // The host sees one shape covering every action: the op, then every field
      // any of the actions can take. A field that one action needs and another
      // does not is optional here, because the action's own schema runs after the
      // op is known, and that is what enforces its requirements.
      input: inputShape,
      scopeFor: (args) => {
        const hit = opMap.get(actionOf(args));
        if (!hit) return 'R';
        const scope = String(hit.inner.scope);
        // An inner tool that carries several actions says itself whether this
        // call acts. A list is a read even when the tool can also pay.
        const acts = typeof hit.inner.requiresApproval === 'function'
          ? hit.inner.requiresApproval(withInnerOp(args || {}, hit.innerOp))
          : scope.split('·').includes('A');
        if (acts) return scope;
        const rest = scope.split('·').filter((x) => x !== 'A');
        return rest.length ? rest.join('·') : 'R';
      },
      requiresApproval: (args) => {
        const hit = opMap.get(actionOf(args));
        if (!hit || !String(hit.inner.scope).split('·').includes('A')) return false;
        return typeof hit.inner.requiresApproval === 'function'
          ? hit.inner.requiresApproval(withInnerOp(args || {}, hit.innerOp))
          : true;
      },
      approvalSpec: async (args, ctx) => {
        const { inner, innerOp } = pick(args);
        return inner.approvalSpec(parseInner(inner, withInnerOp(args, innerOp)), ctx);
      },
      handler: (args, ctx) => {
        const { inner, innerOp } = pick(args);
        return inner.handler(parseInner(inner, withInnerOp(args, innerOp)), ctx);
      },
      summary: (args, env) => {
        const hit = opMap.get(actionOf(args));
        return hit && hit.inner.summary ? hit.inner.summary(args, env) : String(args && args.op);
      },
    };
  });
  const left = all.map((t) => t.name).filter((n) => !claimed.has(n));
  if (left.length) throw new Error(`${area}: these tools are in no group and would be lost: ${left.join(', ')}`);
  return tools;
}
