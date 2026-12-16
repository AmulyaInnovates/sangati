// The shared preview licence never authorizes an effect outside its book.
import { upstreamStatus } from './upstream.mjs';
import { DEMO_BOOK_ACCOUNT } from './account-payload.mjs';

// The book the shared demo runs in. It used to be "preview", which was also the
// book one person's real records were filed under; a shared key must never read
// or write a book that holds somebody's records, so the demo has its own.
export const PUBLIC_PREVIEW_ACCOUNT = DEMO_BOOK_ACCOUNT;
export const isPublicPreview = (licence) => Boolean(licence) && licence.demo === true && licence.account === PUBLIC_PREVIEW_ACCOUNT;

export function isPreviewSend(row) {
  return row.vertical === 'business' && row.tool === 'messages' && row.action === 'preview_send' && row.channel === 'preview-only';
}

// What an action would do outside the book, in the words the refusal uses. The
// refusal follows the effect, not the channel and not a list of tool names: an
// action that only writes inside the book runs, and one that sends, messages,
// publishes, connects or spends is refused and says which of those it would do.
// An action that both writes and messages is refused as a whole, because a
// half-done version is worse than a clean no.
const MESSAGE_CHANNELS = ['whatsapp', 'sms', 'email', 'google-calendar', 'google-tasks'];
export function previewEffect(row) {
  const action = String(row.action || '');
  if (/^(send_|request_payment|broadcast)/.test(action)) return 'messages a person';
  if (/^(publish_|post_)/.test(action)) return 'publishes something out';
  if (row.tool === 'connect' || ['google_read', 'google_write', 'zapier_action', 'fetch_page', 'list_store_read', 'list_store_append'].includes(action)) {
    return 'reaches another service';
  }
  if (row.tool === 'calendar' && upstreamStatus('calendar').configured) return 'writes to a calendar outside the book';
  if (row.tool === 'tasks' && upstreamStatus('tasks').configured) return 'writes to a task list outside the book';
  if (action === 'payment_link') return 'creates a payment link somebody could pay';
  if (MESSAGE_CHANNELS.includes(row.channel) && row.channel !== 'preview-only') return 'messages a person';
  return null;
}

export function previewCanRun(row) {
  // The one send the preview is allowed: a card that shows the words and sends
  // nothing, so a buyer can see what the gate looks like.
  if (isPreviewSend(row)) return true;
  return previewEffect(row) === null;
}

export function previewBlocksConnector(tool, op) {
  // The connect group is blocked because most of it reaches another service.
  // Filling a form is the exception: it writes the filled form into the owner's
  // own book and sends nothing, so the same rule that lets a file be made lets
  // this run. It was blocked only because of the group it sits in.
  if (tool === 'connect' && op !== 'fill_form') return true;
  if (['payment_link', 'google_read', 'google_write'].includes(op)) return true;
  return ((tool === 'calendar' && ['read', 'free_slots'].includes(op)) || (tool === 'tasks' && op === 'read'))
    && upstreamStatus('calendar').configured && upstreamStatus('tasks').configured;
}

// The shared demo book is frozen while a preview key is being given a book of its
// own. Until that lands, every visitor with a preview key reads the same book, so
// anything written into it is visible to the next person. A demo that cannot be
// written to is a better demo than one that shows a stranger what we typed last
// night. Reads still work; this is temporary and comes off with the per-key books.
export const SHARED_DEMO_FROZEN = true;

export const FROZEN = Object.freeze({
  error: 'PREVIEW_FROZEN',
  message: 'The shared demo book is frozen while preview keys are given a book of their own: nothing new can be written into a book every visitor can read. Reads still work. Nothing ran.',
});

export const PREVIEW_ONLY = Object.freeze({
  error: 'PREVIEW_LOCAL_ONLY',
  message: 'The shared preview can only make changes inside its own book. Nothing ran.',
});
