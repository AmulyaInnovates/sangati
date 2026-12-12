// What an approval reads like to the person who has to answer it.
//
// The record already holds everything needed: the words the tool bound the yes
// to, the recipient, the channel and the action name. This turns those into a
// sentence a person would say and one line saying why it stopped, without adding
// a single fact the record does not have. Where the bound words are already a
// sentence they are used exactly as they are, because that is the text the yes
// is bound to and showing anything else would be showing a different approval.

const MESSAGE_CHANNELS = new Set(['email', 'whatsapp', 'sms', 'outbox', 'message']);
const MONEY_ACTION = /(^|_)(pay|pay_emi|transfer|refund|withdraw|checkout|upi|request_payment)(_|$)/;
import { decideWhere } from './chat-tier.mjs';

// Only for a record whose words are not a sentence. It names the action and the
// recipient the record itself carries; it never adds an amount or a date.
const VERBS = {
  make_visit_summary: 'Make the visit summary',
  make_invoice: 'Make the invoice',
  make_quote: 'Make the quotation',
  make_receipt: 'Make the receipt',
  make_statement: 'Make the statement',
  make_review_deck: 'Make the review deck',
  make_challan: 'Make the delivery challan',
  make_claim_pack: 'Make the claim pack',
  send_email: 'Send the email',
  send_whatsapp: 'Send the WhatsApp message',
  file_bill_from_photo: 'File the bill from the photo',
  add_delivery: 'Add the delivery',
  add_list_item: 'Add the list item',
  add_renewal: 'Add the renewal',
  add_notice: 'Add the notice',
  add_parcel: 'Add the parcel',
  add_loan: 'Add the loan',
  add_goal: 'Add the goal',
  pay_emi: 'Pay the EMI',
  raise_invoice: 'Raise the invoice',
};

function looksLikeASentence(text) {
  const t = String(text || '').trim();
  if (t.length < 8) return false;
  if (!t.includes(' ')) return false;
  if (/_/.test(t)) return false;
  return /^[A-Z]/.test(t);
}

function humaniseAction(action) {
  const key = String(action || '');
  if (VERBS[key]) return VERBS[key];
  const words = key.replace(/_/g, ' ').trim();
  if (!words) return 'Do this';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function sentenceFor(row) {
  const action = row && row.action;
  const recipient = String((row && row.recipient) || '').trim();
  const words = String((row && row.words) || '').trim();

  const channel = String((row && row.channel) || '').toLowerCase();
  const isMessage = MESSAGE_CHANNELS.has(channel);
  const subject = (/^\s*subject:\s*(.+)$/im.exec(words) || [])[1];

  let sentence;
  let detail = null;
  if (action === 'preview_send') {
    sentence = 'Preview: approve a sample message.';
    detail = `To: ${recipient}\n\n${words}`;
  } else if (action === 'handoff_indiamart_reply') {
    let context = '';
    try { context = JSON.parse(row.payload_json || '{}').approval_context || ''; } catch { /* old row */ }
    sentence = `Prepare this ${channel === 'email' ? 'email' : 'WhatsApp message'} for ${recipient}.`;
    detail = [context, words].filter(Boolean).join('\n\n');
  } else if (isMessage) {
    // A message is not its body. The sentence names who it goes to and what it is
    // about; the body stays below it as the thing that would be sent, word for
    // word, because that is what the yes is bound to.
    const what = channel === 'email' ? 'email' : channel === 'whatsapp' ? 'WhatsApp message' : channel === 'sms' ? 'text' : 'message';
    sentence = recipient ? `Send the ${what} to ${recipient}` : `Send the ${what}`;
    if (subject) sentence += `: "${String(subject).trim()}"`;
    sentence += '.';
    let context;
    try { context = JSON.parse(row.payload_json || '{}').approval_context; } catch { /* legacy row */ }
    detail = [context, words].filter(Boolean).join('\n\n') || null;
  } else if (looksLikeASentence(words)) sentence = words;
  else {
    const verb = humaniseAction(action);
    sentence = recipient && !/^(your|the)\b/i.test(recipient)
      ? `${verb} for ${recipient}.`
      : `${verb}.`;
  }
  if (!/[.!?]$/.test(sentence)) sentence += '.';

  const where = decideWhere({ vertical: row && row.vertical, tool: row && row.tool, action: row && row.action });
  // Two readings of the same fact. An agent reading the API is told it can decide
  // this in the chat; a person looking at the button on the page is told what the
  // change is and that it stays in their book, and nothing about the chat, because
  // next to a YES button that clause reads as "you do not need to be here".
  let why;
  let whyOnPage;
  if (action === 'preview_send') {
    why = 'This demonstrates the approval step. No message will be sent.';
    whyOnPage = why;
  } else if (where.where === 'page') {
    why = `This one needs your yes on this page, because ${where.why}.`;
    whyOnPage = why;
  } else if (channel === 'file' || /document/.test(String((row && row.tool) || ''))) {
    why = 'A document in your own records. Nothing leaves your account, so a yes in the chat is enough.';
    whyOnPage = 'A document in your own records. Nothing leaves your account.';
  } else {
    why = 'A change to your own book. Nothing leaves your account, so a yes in the chat is enough.';
    whyOnPage = 'A change to your own book. Nothing leaves your account.';
  }

  const now = Date.now();
  const expires = row && row.expires_at ? Date.parse(row.expires_at) : NaN;
  const expired = Number.isFinite(expires) ? expires <= now : false;

  // Which yes this needs comes from the one function the gate itself uses, so the
  // sentence on the page, the flag on the list and the refusal an agent gets can
  // never disagree.
  return { sentence, why, why_on_page: whyOnPage, detail, expired, page_required: where.where === 'page' };
}

// One line about what happened, for a decision already made. The bound sentence
// is quoted rather than bent into another sentence, so the page shows the same
// words the yes was given to.
export function outcomeFor(row) {
  const status = String((row && row.status) || '');
  const via = String((row && row.decided_via) || '');
  const words = String((row && row.decided_words) || '').trim();
  const sentence = sentenceFor(row).sentence;
  const how = via === 'host-chat' ? ' in the chat' : via === 'host-page' ? ' on this page' : '';
  // Past tense, because this line is history: it is read after the fact, and
  // "you said yes to this" reads like a question still open.
  if (status === 'denied') return { sentence: `You turned this down${how}: ${sentence}`, after: 'Nothing was written.' };
  if ((status === 'approved' || status === 'used') && row.action === 'preview_send') return { sentence: 'Preview approved.', after: 'No message was sent.' };
  if (status === 'approved' || status === 'used') {
    return {
      sentence: `You approved this${how}: ${sentence}`,
      after: status === 'used' || (row && row.used_at) ? 'It ran once.' : 'It has not run yet.',
      words: words || null,
    };
  }
  if (status === 'expired') return { sentence: `${sentence} expired before anyone answered.`, after: 'Nothing ran.' };
  return { sentence, after: '' };
}
