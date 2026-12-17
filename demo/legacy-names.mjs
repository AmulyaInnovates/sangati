// The demos were written when each op was its own tool. They are one tool with an
// op now, and the demos still call the old names. Rather than rewrite every call
// site, this is the one place that says what an old name means today, so a reader
// can check the mapping against src/shared/verticals.mjs in one glance.
//
// Anything not listed here is passed through untouched: a name that already
// exists in the catalogue needs no translation.

const MAP = {
  // business
  read_unpaid_invoices: ['business', 'invoices', 'unpaid'],
  draft_invoice: ['business', 'invoices', 'draft'],
  create_invoice_in_billing: ['business', 'invoices', 'create'],
  payment_link: ['business', 'invoices', 'payment_link'],
  draft_email: ['business', 'messages', 'draft_email'],
  send_email: ['business', 'messages', 'send_email'],
  send_whatsapp_message: ['business', 'messages', 'send_whatsapp'],
  fill_form: ['business', 'forms', 'fill'],
  register_person: ['business', 'forms', 'register'],

  // finance
  manage_bills_and_payments: ['finance', 'bills', 'list'],
  forecast_cash_flow: ['finance', 'books', 'forecast'],
  understand_cash_flow_and_budgets: ['finance', 'books', 'cash_flow'],

  // everyday
  read_what_expires_next: ['everyday', 'documents', 'expiring'],
  read_bill: ['everyday', 'bills', 'read'],
  file_document: ['everyday', 'documents', 'file'],

  // people
  read_who_you_owe_a_reply: ['people', 'threads', 'owe_a_reply'],
  draft_message_to_one_person: ['people', 'messages', 'draft'],
  send_message: ['people', 'messages', 'send'],

  // time
  build_daily_brief: ['time', 'week', 'today'],
  find_free_slots: ['time', 'calendar', 'free_slots'],
  plan_focus_block: ['time', 'calendar', 'focus'],

  // health
  file_new_report: ['health', 'records', 'file'],
};

export function translate(name, args = {}) {
  // Two old tools carried their op in the arguments, because the op was the only
  // thing that told them apart. Those keep their own branch.
  if (name === 'index_documents') {
    if (args.op === 'search') return { vertical: 'everyday', tool: 'documents', args: { op: 'index_search', query: args.query } };
    return { vertical: 'everyday', tool: 'documents', args: { op: 'index' } };
  }
  if (name === 'compare_lab_values') {
    if (args.op === 'read') return { vertical: 'health', tool: 'records', args: { op: 'read_values', record_id: args.record_id } };
    return { vertical: 'health', tool: 'records', args: { op: 'compare' } };
  }

  // This one carried its own op in the arguments (import, subscriptions, summary).
  if (name === 'track_expenses_and_subscriptions') {
    return { vertical: 'finance', tool: 'books', args: { ...args, op: args.op || 'summary' } };
  }

  const row = MAP[name];
  if (!row) return { vertical: null, tool: name, args };
  const [vertical, tool, op] = row;
  return { vertical, tool, args: { ...args, op } };
}
