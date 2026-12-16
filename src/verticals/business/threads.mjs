import { z } from 'zod';
import { all, get, newId, run } from '../../shared/db.mjs';
import { nowIso } from '../../shared/time.mjs';
import { ToolError } from '../../shared/tool-error.mjs';
import { saveDraft } from './store.mjs';

const source = 'sangati.business: saved customer and supplier threads';
const party = { party_type: z.enum(['customer', 'supplier']), party_id: z.string().trim().min(1).max(100) };
const findParty = ({ party_type, party_id }) => {
  const entry = party_type === 'customer' ? get('SELECT * FROM biz_customers WHERE id = ?', party_id) : get('SELECT * FROM biz_suppliers WHERE id = ?', party_id);
  if (!entry) throw new ToolError('PARTY_NOT_FOUND', 'Use the exact ID of a customer or supplier on file. No match was assumed.');
  return entry;
};
const channel = z.enum(['email', 'whatsapp']);
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/);
const email = z.string().email().max(254);
const subject = z.string().trim().min(1).max(160).regex(/^[^\r\n]+$/);
const body = z.string().min(1).max(5000).refine(x => Boolean(x.trim()));

export function getReplyThread(draft) {
  if (draft.kind !== 'business_thread_reply') return null;
  const meta = JSON.parse(draft.payload_json);
  const thread = get('SELECT * FROM biz_message_threads WHERE id = ?', meta.thread_id);
  if (!thread || thread.channel !== draft.channel || thread.sender !== draft.to_handle) throw new ToolError('THREAD_CHANGED', 'This draft no longer matches the saved sender and channel. Make a new reply.');
  return thread;
}

export const threadTools = [
  {
    name: 'save_business_thread', title: 'Save a supplier or customer message', scope: 'D', status: 'ours', built: 'real', source,
    description: 'Keep a message the owner has already received, under the exact customer or supplier. No inbox is connected and no message is sent.',
    input: { ...party, thread_channel: channel, sender: z.string().trim().max(254), incoming_body: body, thread_subject: subject.optional() },
    handler: (args) => {
      const entry = findParty(args);
      const address = (args.thread_channel === 'email' ? email : phone).safeParse(args.sender);
      if (!address.success) throw new ToolError('BAD_SENDER', 'Use the email address or full international WhatsApp number from the received message.');
      if (args.thread_channel === 'email' && !args.thread_subject) throw new ToolError('MISSING_SUBJECT', 'Include the subject from the original email.');
      const id = newId('thr');
      run('INSERT INTO biz_message_threads (id,party_type,party_id,party_name,channel,sender,subject,body,logged_at) VALUES (?,?,?,?,?,?,?,?,?)', id,args.party_type,entry.id,entry.name,args.thread_channel,address.data,args.thread_subject || null,args.incoming_body,nowIso());
      return { data: { thread_id: id, party: entry.name, note: 'Original message recorded as supplied. No inbox was read or message sent.',
        undo: 'There is no delete for a saved message: it is a record of what the other person sent, kept so a reply can be checked against it. Nothing was sent, so there is nothing to take back outside the book.' } };
    },
  },
  {
    name: 'read_business_threads', title: 'Read saved supplier or customer threads', scope: 'R', status: 'ours', built: 'real', source,
    description: 'Finds saved messages and related reply drafts or delivery records. It does not read inboxes or claim that a message was delivered or read.',
    input: { ...party, limit: z.number().int().min(1).max(50).default(20) },
    handler: (args) => {
      findParty(args);
      const rows = all('SELECT * FROM biz_message_threads WHERE party_type = ? AND party_id = ? ORDER BY logged_at DESC, rowid DESC LIMIT ?',args.party_type,args.party_id,args.limit);
      return { data: { items: rows.map(row => ({ ...row, replies: all(`SELECT d.id AS draft_id,d.body,d.status AS draft_status,o.status AS delivery_status,o.created_at AS delivery_logged_at FROM biz_drafts d LEFT JOIN biz_outbox o ON o.draft_id = d.id WHERE d.kind = 'business_thread_reply' AND json_extract(d.payload_json,'$.thread_id') = ? ORDER BY d.created_at DESC`, row.id) })) } };
    },
  },
  {
    name: 'draft_business_thread_reply', title: 'Draft a reply to a saved business message', scope: 'D', status: 'ours', built: 'real', source,
    description: 'Saves the exact reply words against the recorded thread. Uses only the saved sender address and channel. Sending is a separate owner-approved action.',
    input: { thread_id: z.string().trim().min(1), reply_body: body },
    handler: ({ thread_id, reply_body }) => {
      const thread = get('SELECT * FROM biz_message_threads WHERE id = ?', thread_id);
      if (!thread) throw new ToolError('THREAD_NOT_FOUND','Use the ID of a saved customer or supplier message.');
      const label = thread.channel === 'email' ? (/^re:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`) : null;
      const draft = saveDraft({ kind: 'business_thread_reply', customerId: thread.party_type === 'customer' ? thread.party_id : null, channel: thread.channel, to: thread.sender, body: reply_body, payload: { subject: label, thread_id } });
      return { data: { draft_id: draft.id, thread_id, to: thread.sender, channel: thread.channel, subject: label, body: reply_body, note: 'Nothing was sent. Your saved thread remains in the book; the provider may show an email as a new message.' } };
    },
  },
];
