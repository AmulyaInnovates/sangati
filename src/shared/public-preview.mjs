// The shared preview licence never authorizes an effect outside its book.
import { decideWhere } from './chat-tier.mjs';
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

export function previewCanRun(row) {
  if (isPreviewSend(row)) return true;
  if (row.vertical === 'time' && row.tool === 'calendar' && ['focus_block', 'create_event', 'move_event'].includes(row.action)) return row.channel === 'own-store';
  if (row.vertical === 'time' && row.tool === 'tasks' && row.action === 'create_task') return row.channel === 'own-store';
  // The rule is the one the refusal states: it refuses what leaves the book.
  // A send or a publication leaves it whatever channel the row carries.
  if (/^(send_|publish_)/.test(String(row.action || ''))) return false;
  // A file made into the preview's own book stays in the book, so it runs. It
  // used to be refused whenever the approval's routing sent it to the account
  // page, which made one document action in an area run and its neighbour
  // refuse. Routing is where a yes is asked, not whether the act leaves.
  if (row.channel === 'file') return true;
  return ['own-store', 'shop-book'].includes(row.channel) && decideWhere(row).where === 'chat';
}

export function previewBlocksConnector(tool, op) {
  if (tool === 'connect' || ['payment_link', 'google_read', 'google_write'].includes(op)) return true;
  return ((tool === 'calendar' && ['read', 'free_slots'].includes(op)) || (tool === 'tasks' && op === 'read'))
    && upstreamStatus('calendar').configured && upstreamStatus('tasks').configured;
}

export const PREVIEW_ONLY = Object.freeze({
  error: 'PREVIEW_LOCAL_ONLY',
  message: 'The shared preview can only make changes inside its own book. Nothing ran.',
});
