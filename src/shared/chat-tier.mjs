// Which yes a request needs: one said in the chat, or the owner's own tap.
//
// An agent holds a licence key and can call gate_decide over MCP. So the question
// "can this be approved from the chat?" is really "what can an agent approve by
// itself?", and the answer has to be narrow:
//
//   tier 1  a write into the owner's own book. It is on the page, undoable, and
//           nothing leaves the account. A yes in the chat is enough, because a
//           wrong one costs something the person can shrug off.
//   tier 2  everything else. It needs the owner's own tap on the signed-in page,
//           where a session proves a person was there.
//
// This is an ALLOW LIST and the default is deny. Three things it deliberately
// does not do, each because it would let a real outbound act through:
//
//   it does not classify by channel   the same send arrives as "whatsapp" on one
//                                     approval and "shop-book" on another, because
//                                     the channel comes from the draft
//   it does not classify by recipient a clinic booking records "own-store" and a
//                                     recipient of "VERIFY" while booking outside
//   it does not classify by regex     everyday bills.pay is send_payment_link,
//                                     which a /pay/ pattern does not match
//
// It also does not look at configuration. time calendar move and tasks add write
// to Google when a token is set and are local when it is not: the code path
// exists, so they are page-only either way.
//
// A new action, a renamed one, or one that grows an outbound path is safe by
// construction: it is not on the list, so it needs the page.

// Tier 1. [vertical, tool, action, why it is local]. '*' matches anything.
const CHAT = [
  // Documents the owner asked for, filed in their own store.
  ['*', 'documents', '*', 'it makes and files a document in the owner\'s own store'],
  // The shop's own book.
  ...['add', 'add_customer', 'enquiry', 'log_new_enquiry', 'set_shop_website'].map((a) => ['business', 'customers', a, 'it writes a row in the shop\'s own book']),
  // Named one by one rather than a wildcard, so a stock action that deletes a row
  // cannot be swept into a chat yes by being added later.
  ...['add_stock_line', 'set_stock_qty', 'receive_stock', 'adjust_stock', 'add_supplier', 'set_rate']
    .map((a) => ['business', 'stock', a, 'it writes a row in the shop\'s own book']),
  ['business', 'invoices', 'record_gst_registration', 'it records GST details in the shop book'],
  ['business', 'invoices', 'record_gst_deadline', 'it puts a confirmed date in the local task list'],
  ['business', 'invoices', 'create', 'it writes a row in the shop\'s own book'],
  ['business', 'invoices', 'draft_reminder', 'it writes a draft and sends nothing'],
  ['business', 'invoices', 'mark_paid', 'it records money already received'],
  ['business', 'invoices', 'sale', 'it records a sale and the money for it in the shop\'s own book'],
  ['business', 'shop', 'set', 'it writes the shop\'s own name and details into its own book'],
  ['business', 'stock', 'add_supplier', 'it adds a supplier to the shop\'s own book'],
  ['business', 'stock', 'set_rate', 'it records a supplier\'s quoted rate in the shop\'s own book'],
  // Money the owner records, not money that moves.
  ['finance', 'bills', 'add', 'it records a bill owed, and pays nothing'],
  ['finance', 'bills', 'add_bill', 'it records a bill owed, and pays nothing'],
  ['finance', 'bills', 'add_credit_note', 'it records a credit note in the book'],
  ['finance', 'books', 'compare_months', 'it reads the recorded rows and writes nothing'],
  ['finance', 'gst', '*', 'it records tax rows in the book, or reads them'],
  ['finance', 'savings', '*', 'it records a goal or a set-aside in the book'],
  ['finance', 'cards', 'save_card_benefit', 'it stores card terms in your book'],
  ['finance', 'cards', 'record_card_benefit_usage', 'it records usage in your book'],
  ['finance', 'loans', 'record_credit_score', 'it records a score in the finance book'],
  ['finance', 'loans', 'add_loan', 'it records a loan in the book'],
  ['finance', 'receivables', 'record_receivable', 'it records what is owed in the book'],
  ['finance', 'receivables', 'make_ageing_sheet', 'it makes and files a sheet in the owner\'s own store'],
  // Time. Note what is NOT here: calendar move and tasks add reach Google when a
  // token is set, so they need the page whether or not one is.
  ['time', 'blocks', '*', 'it protects a block in the owner\'s own week plan'],
  ['time', 'calendar', 'focus_block', 'it holds a block in the owner\'s own calendar, and writes to no other'],
  // The owner's own contact list.
  ['people', 'family', '*', 'it keeps family contacts, dates or promises in your own book'],
  ['people', 'contacts', '*', 'it writes a row in the owner\'s own contact list'],
  // Health records kept in the book. book_appointment is not here: it books at a
  // clinic, which is an act outside.
  ['health', 'family', '*', 'it writes a family row in the book'],
  ['health', 'records', '*', 'it files a report in the owner\'s own record'],
  ['health', 'claims', '*', 'it logs a claim in the book'],
  ['health', 'vaccines', '*', 'it records a vaccination in the book'],
  ['health', 'symptoms', '*', 'it records a symptom in the book'],
  ['health', 'medicines', '*', 'it records a medicine or a dose in the book'],
  ['health', 'appointments', 'followup', 'it records a follow-up in the book'],
  // The house.
  ['everyday', 'renewals', '*', 'it writes a row in the owner\'s own list'],
  ['everyday', 'subscriptions', '*', 'it writes a row in the owner\'s own list'],
  ['everyday', 'notices', '*', 'it writes a row in the owner\'s own list'],
  ['everyday', 'parcels', '*', 'it writes a row in the owner\'s own list'],
  ['everyday', 'household_list', '*', 'it writes a row in the owner\'s own list'],
  ['everyday', 'forms', '*', 'it makes a filled form and files it in the owner\'s own store'],
  ['everyday', 'letters', '*', 'it writes drafts and sends nothing'],
  ['everyday', 'vendors', 'add_vendor', 'it adds a name to the owner\'s own list'],
  ['everyday', 'vendors', 'set_rate', 'it writes a rate the owner typed in'],
  // Study.
  ['education', 'reports', 'make_study_chart', 'it files a chart in your book'],
  ['education', 'reports', 'make_worked_solution', 'it files a study sheet in your book'],
  ['education', 'syllabus', '*', 'it stores the words in the owner\'s own store'],
  ['education', 'papers', '*', 'it stores a paper or a mark in the owner\'s own store, or sets a file from them'],
  ['education', 'exams', '*', 'it writes an exam or its work in the owner\'s own book'],
  // Words in a box until someone sends them.
  ['*', 'connect', 'draft_email', 'it drafts an email and sends nothing'],
  ['*', 'messages', 'draft', 'it writes a draft and sends nothing'],
];

// Tier 2 that is worth naming, so a refusal says why. Anything not in CHAT is
// tier 2 whether or not it is named here; this list is for the message.
const PAGE = [
  ['business', 'messages', 'preview_send', 'the preview demonstrates one approval without sending a message'],
  ['*', 'messages', 'send_whatsapp_message', 'it sends a message to another person'],
  ['*', 'messages', 'send_email', 'it sends an email to another person'],
  ['*', 'messages', 'send', 'it sends a message to another person'],
  ['*', 'connect', 'send_email', 'it sends an email to another person'],
  ['*', 'connect', 'google_write', 'it writes through a connected Google account'],
  ['*', 'connect', 'zapier', 'it runs an action in another app'],
  ['*', 'connect', 'list_append', 'it writes into a list held somewhere else'],
  ['*', 'connect', 'fill_form', 'it fills a form on another site'],
  ['*', 'connect', 'payment_link', 'it makes a payment link'],
  ['*', 'connect', 'fetch_page', 'it reaches a page outside this book'],
  ['finance', 'bills', 'mark_bill_paid', 'it records money as paid'],
  ['finance', 'bills', 'request_payment', 'it sends a payment request'],
  ['finance', 'bills', 'payment_link', 'it makes a payment link'],
  ['finance', 'loans', 'pay_emi', 'it moves money'],
  ['business', 'customers', 'handoff_indiamart_reply', 'it prepares a handoff to a customer on WhatsApp or email'],
  ['business', 'customers', 'pull_indiamart', 'it reads through a connected IndiaMART account'],
  ['business', 'customers', 'discard_draft', 'it deletes a saved draft for good, with nothing to put back'],
  // The thirty-day restore makes a mistake recoverable, but it does not make it
  // invisible: a row taken off the shop's own book, or a customer's details
  // rewritten, is the owner's own tap, never a yes an agent gives itself.
  ['business', 'customers', 'delete_customer', 'it takes a row off the shop\'s own book, and the owner decides that himself'],
  ['business', 'customers', 'edit_customer', 'it rewrites a customer\'s own row in the shop\'s book'],
  ['business', 'stock', 'remove_supplier', 'it deletes a row from the shop\'s own book for good'],
  ['business', 'stock', 'remove_stock_line', 'it deletes a row from the shop\'s own book for good'],
  ['business', 'stock', 'remove_rate', 'it deletes a row from the shop\'s own book for good'],
  ['time', 'tasks', 'remove_task', 'it deletes a task from the list for good'],
  ['business', 'invoices', 'payment_link', 'it makes a payment link'],
  ['everyday', 'bills', 'send_payment_link', 'it sends a payment link over WhatsApp'],
  ['everyday', 'bills', 'pay', 'it moves money'],
  ['everyday', 'vendors', 'request', 'it sends a request to a vendor'],
  ['everyday', 'vendors', 'book_visit', 'it books a visit with someone outside'],
  ['health', 'appointments', 'book_appointment', 'it books an appointment at a clinic'],
  // These three reach the owner's Google account when a token is set, and the
  // code path exists whether or not one is. So they are page-only always: a yes
  // must not change meaning because a token appeared after it was given.
  ['time', 'calendar', 'create_event', 'it writes to Google Calendar when a token is set'],
  ['time', 'calendar', 'move_event', 'it writes to Google Calendar when a token is set'],
  ['time', 'tasks', 'add', 'it writes to Google Tasks when a token is set'],
  ['time', 'tasks', 'create_task', 'it writes to Google Tasks when a token is set'],
  ['time', 'tasks', 'complete', 'it writes to Google Tasks when a token is set'],
];

const matches = (rule, vertical, tool, action) => {
  if (rule[0] !== '*' && rule[0] !== vertical) return false;
  if (rule[1] !== '*' && rule[1] !== tool) return false;
  return rule[2] === '*' || rule[2] === action;
};

// Money, by the verb alone. This sits in front of the allow list so that no tool
// rule, however broad, can make a payment chat-decidable.
const MONEY = /(^|_)(pay|pay_emi|payment|payment_link|send_payment_link|request_payment|transfer|refund|withdraw|checkout|upi)(_|$)/i;

// Where this one can be decided, and one sentence saying why.
export function decideWhere({ vertical = '', tool = '', action = '' } = {}) {
  const v = String(vertical);
  const t = String(tool);
  const a = String(action);
  if (MONEY.test(a)) return { where: 'page', why: 'it moves money' };
  for (const rule of CHAT) {
    if (matches(rule, v, t, a)) return { where: 'chat', why: rule[3] };
  }
  for (const rule of PAGE) {
    if (matches(rule, v, t, a)) return { where: 'page', why: rule[3] };
  }
  return { where: 'page', why: 'it is not on the list of local writes this build lets a chat approve' };
}

// Both lists, for the drift test: an action that matches a rule on each side would
// be decided by whichever loop runs first, which is a trap for the next op.
export function bothLists({ vertical = '', tool = '', action = '' } = {}) {
  const v = String(vertical); const t = String(tool); const a = String(action);
  const chat = CHAT.find((rule) => matches(rule, v, t, a)) || null;
  const page = PAGE.find((rule) => matches(rule, v, t, a)) || null;
  return { chat, page, money: MONEY.test(a) };
}

export const CHAT_RULES = CHAT;
export const PAGE_RULES = PAGE;
// Is this exact tool and action named by a rule? Used by the test that fails when
// a new action appears that nobody has placed.
export const isListed = ({ vertical, tool, action }) => [...CHAT, ...PAGE].some((r) => matches(r, vertical, tool, action));
