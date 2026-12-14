// Notes: the small things worth keeping.
//
// The toolkit keeps every record it was told to keep and had nowhere to put a
// thought. This is that place: one line in, its tags, who or what it is about,
// and whether it is pinned. It is the cheapest tool in the tree and the one with
// the fewest moving parts: one table, no service, no key, and no network call
// anywhere in this file.
//
// Three rules hold it together. The words kept are the words given: nothing is
// summarised or tidied. Nothing is deleted: archive is the strongest thing an
// agent can do, so a wrong archive can be undone by hand. And a search that finds
// nothing says so, rather than handing back an empty list as if that were an
// answer.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { all, get, newId, run } from '../../shared/db.mjs';
import { nowIso, ymd, isRealDate } from '../../shared/time.mjs';

export const SOURCE = {
  notes: 'sangati.everyday.notes: evd_notes (SQLite, the owner\'s own notes)',
};

const MAX_TEXT = 2000;
const MAX_TAGS = 12;
const MAX_TAG = 24;

function cleanText(text) {
  const out = String(text ?? '').trim();
  if (!out) throw new ToolError('NOTHING_TO_KEEP', 'A note needs its words. Nothing was kept.');
  if (out.length > MAX_TEXT) throw new ToolError('NOTE_TOO_LONG', `A note is up to ${MAX_TEXT} characters and this one is ${out.length}. Nothing was kept. Split it into two notes, or cut it down.`);
  return out;
}

// Tags are one comma-joined lower-case list in one column, which is how
// evd_documents keeps its tags, so search and the sheet need no second table.
function cleanTags(tags) {
  const list = (Array.isArray(tags) ? tags : String(tags ?? '').split(','))
    .map((t) => String(t ?? '').trim().toLowerCase())
    .filter(Boolean);
  const unique = [...new Set(list)];
  if (unique.length > MAX_TAGS) throw new ToolError('TOO_MANY_TAGS', `A note takes up to ${MAX_TAGS} tags and this one has ${unique.length}. Nothing was kept.`);
  const long = unique.find((t) => t.length > MAX_TAG);
  if (long) throw new ToolError('TAG_TOO_LONG', `The tag "${long.slice(0, 40)}" is longer than ${MAX_TAG} characters. Nothing was kept.`);
  return unique.length ? unique.join(',') : null;
}

const tagsOf = (row) => (row?.tags ? String(row.tags).split(',').filter(Boolean) : []);

export function addNote({ text, tags = null, about = null, pinned = false }) {
  const body = cleanText(text);
  const id = newId('note');
  run('INSERT INTO evd_notes (id, text, tags, about, pinned, created_at, source) VALUES (?,?,?,?,?,?,?)',
    id, body, cleanTags(tags), about ? String(about).trim() || null : null, pinned ? 1 : 0, nowIso(), 'agent');
  return noteById(id);
}

export function noteById(id) {
  const row = get('SELECT * FROM evd_notes WHERE id = ?', id);
  if (!row) throw new ToolError('NO_SUCH_NOTE', `No note ${id}. Nothing was read.`);
  return { ...row, tags: tagsOf(row), pinned: Boolean(row.pinned) };
}

export function listNotes({ tag = null, pinned = false, from = null, to = null, includeArchived = false } = {}) {
  const rows = all('SELECT * FROM evd_notes ORDER BY created_at DESC');
  const wanted = tag ? String(tag).trim().toLowerCase() : null;
  return rows
    .filter((r) => includeArchived || !r.archived_at)
    .filter((r) => !pinned || r.pinned)
    .filter((r) => !wanted || tagsOf(r).includes(wanted))
    .filter((r) => (!from || String(r.created_at).slice(0, 10) >= from) && (!to || String(r.created_at).slice(0, 10) <= to))
    .map((r) => ({ ...r, tags: tagsOf(r), pinned: Boolean(r.pinned) }));
}

// A line around the first hit, cut at a word where it can be, so a result is
// readable in a chat without opening the note.
function lineAround(text, at, width = 90) {
  const start = Math.max(0, at - Math.floor(width / 2));
  const end = Math.min(text.length, start + width);
  const slice = text.slice(start, end);
  const cutLeft = start > 0 ? slice.replace(/^\S*\s/, '') : slice;
  const cut = start > 0 ? cutLeft : cutLeft.replace(/\s\S*$/, '');
  return `${start > 0 ? '…' : ''}${cut.trim()}${end < text.length ? '…' : ''}`;
}

export function searchNotes({ query, includeArchived = false, limit = 20 }) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).map((w) => w.trim()).filter(Boolean);
  if (!words.length) throw new ToolError('NOTHING_TO_SEARCH', 'A search needs a word. Nothing was searched.');
  const rows = listNotes({ includeArchived });
  const hits = [];
  for (const row of rows) {
    const haystack = `${row.text} ${row.tags.join(' ')} ${row.about || ''}`.toLowerCase();
    if (!words.every((w) => haystack.includes(w))) continue;
    const first = words.map((w) => row.text.toLowerCase().indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
    const inText = first !== undefined;
    hits.push({
      id: row.id,
      line: inText ? lineAround(row.text, first) : row.text.slice(0, 90) + (row.text.length > 90 ? '…' : ''),
      tags: row.tags,
      about: row.about,
      pinned: row.pinned,
      created_at: row.created_at,
      archived: Boolean(row.archived_at),
      // A word in the note itself beats a word in a tag, and a newer note beats
      // an older one, so the list is useful before it is complete.
      _score: (inText ? 2 : 1) * 1000 + Date.parse(row.created_at || 0) / 1e9,
    });
  }
  if (!hits.length) throw new ToolError('NOTHING_MATCHES', `No note matches "${String(query).trim()}". Nothing was found, and nothing is offered in its place.`);
  hits.sort((a, b) => b._score - a._score);
  return hits.slice(0, Math.max(1, Math.min(100, limit))).map(({ _score, ...rest }) => rest);
}

export function updateNote({ id, text = null, tags = null, pinned = null, about = null }) {
  const row = noteById(id);
  const body = text === null ? row.text : cleanText(text);
  const nextTags = tags === null ? (row.tags.length ? row.tags.join(',') : null) : cleanTags(tags);
  const nextAbout = about === null ? row.about : (String(about).trim() || null);
  const nextPinned = pinned === null ? (row.pinned ? 1 : 0) : (pinned ? 1 : 0);
  run('UPDATE evd_notes SET text = ?, tags = ?, about = ?, pinned = ?, updated_at = ? WHERE id = ?',
    body, nextTags, nextAbout, nextPinned, nowIso(), id);
  return noteById(id);
}

export function archiveNote({ id, reason = null }) {
  const row = noteById(id);
  if (row.archived_at) throw new ToolError('ALREADY_ARCHIVED', `Note ${id} was already archived on ${String(row.archived_at).slice(0, 10)}. Nothing was changed.`);
  run('UPDATE evd_notes SET archived_at = ?, archived_reason = ? WHERE id = ?', nowIso(), reason ? String(reason).trim() : null, id);
  return noteById(id);
}

// The sheet is a payload for the document maker, the same way education hands a
// revision sheet over: this build writes none of the words and files nothing here.
export function notesSheet({ tag = null, from = null, to = null }) {
  if (from && !isRealDate(from)) throw new ToolError('BAD_DATE', 'A date has to be a real day as YYYY-MM-DD. Nothing was set.');
  if (to && !isRealDate(to)) throw new ToolError('BAD_DATE', 'A date has to be a real day as YYYY-MM-DD. Nothing was set.');
  const rows = listNotes({ tag, from, to });
  if (!rows.length) throw new ToolError('NOTHING_TO_SET', 'There is no note in that range or under that tag, so there is nothing to set into a file.');
  const title = tag ? `Notes: ${tag}` : 'Notes';
  const meta = [
    from || to ? `From ${from || 'the first note'} to ${to || ymd()}` : `Kept up to ${ymd()}`,
    `${rows.length} note${rows.length === 1 ? '' : 's'}`,
  ];
  return {
    title,
    subtitle: null,
    meta,
    kind: 'notes',
    footer_note: 'These are the owner\'s own words, kept as they were written.',
    blocks: rows.map((r) => ({
      type: 'paragraph',
      text: `${String(r.created_at).slice(0, 10)} · ${r.text}${r.tags.length ? `  (${r.tags.join(', ')})` : ''}`,
    })),
  };
}

// One tool per action before the merge, the way every other area is built: each
// carries its own scope, so a read is a read and only a write stops for a yes.
export const notesTools = [
  {
    name: 'keep_note',
    title: 'Keep one note',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Keeps one note exactly as it was written, with up to twelve tags, who or what it is about, and whether it is pinned. An empty note, a thirteenth tag, a tag over 24 characters or a note over 2,000 characters is refused by name, and nothing is written. Nothing leaves this machine.',
    source: SOURCE.notes,
    input: {
      text: z.string().describe('The words to keep, exactly as given.'),
      tags: z.array(z.string()).optional().describe('Up to 12 tags, each up to 24 characters.'),
      about: z.string().optional().describe('Who or what the note is about, in words.'),
      pinned: z.boolean().optional().describe('Keep it at the top.'),
    },
    // Refuse before asking: the owner is never asked to approve a note that
    // cannot be kept, and the words the yes is bound to are the words kept.
    approvalSpec: (args) => {
      const text = cleanText(args.text);
      cleanTags(args.tags);
      return {
        action: 'keep_note',
        recipient: 'notes:this book',
        channel: 'own-store',
        words: `Keep this note: ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`,
        payload: { text, tags: args.tags || [], about: args.about || null, pinned: args.pinned === true },
      };
    },
    handler: (args) => {
      const note = addNote({ text: args.text, tags: args.tags, about: args.about, pinned: args.pinned === true });
      return { data: { note, next: 'To set a range of notes into a file, call notes with op sheet and pass the payload to documents with op make.' } };
    },
    summary: () => 'note kept',
  },
  {
    name: 'read_notes',
    title: 'Read the notes back',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'One note by its id, or the notes under a tag, in a date range, or the pinned ones, newest first. Archived notes stay out of the way unless they are asked for. When there is no note in that range it says so rather than offering something else.',
    source: SOURCE.notes,
    input: {
      id: z.string().optional().describe('One note, by its id.'),
      tag: z.string().optional().describe('Only the notes under this tag.'),
      pinned: z.boolean().optional().describe('Only the pinned notes.'),
      from: z.string().optional().describe('The first day, YYYY-MM-DD.'),
      to: z.string().optional().describe('The last day, YYYY-MM-DD.'),
      include_archived: z.boolean().optional().describe('Include the notes already archived.'),
    },
    handler: (args) => {
      if (args.id) return { data: { note: noteById(args.id) } };
      const rows = listNotes({ tag: args.tag, pinned: args.pinned === true, from: args.from, to: args.to, includeArchived: args.include_archived === true });
      return { data: { notes: rows, count: rows.length, note: rows.length ? undefined : 'There is no note in that range. Nothing is offered in its place.' } };
    },
    summary: (a, env) => `${env?.data?.count ?? 1} note(s)`,
  },
  {
    name: 'search_notes',
    title: 'Search the notes',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every note whose words, tags or subject contain every word of the query, newest and closest first, each with the line around the hit. A search that finds nothing says NOTHING_MATCHES rather than handing back an empty list as an answer.',
    source: SOURCE.notes,
    input: {
      query: z.string().describe('The words to look for.'),
      include_archived: z.boolean().optional().describe('Include the notes already archived.'),
      limit: z.number().int().min(1).max(100).optional().describe('How many hits, default 20.'),
    },
    handler: (args) => {
      const hits = searchNotes({ query: args.query, includeArchived: args.include_archived === true, limit: args.limit });
      return { data: { hits, count: hits.length, query: args.query } };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} note(s) matched`,
  },
  {
    name: 'update_note',
    title: 'Change one note',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Changes the words, the tags, the subject or the pin on a note that already exists, and stamps the day it changed. The note is not rewritten for style: only the fields given are replaced.',
    source: SOURCE.notes,
    input: {
      id: z.string().describe('The note to change.'),
      text: z.string().optional().describe('The new words, exactly as given.'),
      tags: z.array(z.string()).optional().describe('The new tags, replacing the old ones.'),
      about: z.string().optional().describe('Who or what the note is about.'),
      pinned: z.boolean().optional().describe('Keep it at the top, or stop.'),
    },
    approvalSpec: (args) => {
      const current = noteById(args.id);
      const text = args.text === undefined || args.text === null ? current.text : cleanText(args.text);
      if (args.tags !== undefined && args.tags !== null) cleanTags(args.tags);
      return {
        action: 'update_note',
        recipient: `notes:${args.id}`,
        channel: 'own-store',
        words: `Change note ${args.id} to: ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`,
        payload: { id: args.id, text, tags: args.tags ?? null, about: args.about ?? null, pinned: args.pinned ?? null },
      };
    },
    handler: (args) => ({ data: { note: updateNote({ id: args.id, text: args.text ?? null, tags: args.tags ?? null, pinned: args.pinned ?? null, about: args.about ?? null }) } }),
    summary: () => 'note changed',
  },
  {
    name: 'archive_note',
    title: 'Archive one note',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Takes a note out of the way without deleting it: the row stays in the book, out of the searches and the lists, and can be brought back by hand. There is no delete.',
    source: SOURCE.notes,
    input: {
      id: z.string().describe('The note to archive.'),
      reason: z.string().optional().describe('Why, in words.'),
    },
    approvalSpec: (args) => {
      const current = noteById(args.id);
      if (current.archived_at) throw new ToolError('ALREADY_ARCHIVED', `Note ${args.id} was already archived on ${String(current.archived_at).slice(0, 10)}. Nothing was changed.`);
      return {
        action: 'archive_note',
        recipient: `notes:${args.id}`,
        channel: 'own-store',
        words: `Archive note ${args.id}${args.reason ? `: ${args.reason}` : ''}`,
        payload: { id: args.id, reason: args.reason || null },
      };
    },
    handler: (args) => ({ data: { note: archiveNote({ id: args.id, reason: args.reason }), note_said: 'The note is out of the way, not deleted. The row stays in the book.' } }),
    summary: () => 'note archived',
  },
  {
    name: 'notes_sheet',
    title: 'A range of notes as a sheet',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Sets the notes under a tag, or in a date range, into the payload this area\'s document maker takes, so they can be printed or filed. It writes no file itself and files nothing: the words are the owner\'s own, kept as they were written.',
    source: SOURCE.notes,
    input: {
      tag: z.string().optional().describe('Only the notes under this tag.'),
      from: z.string().optional().describe('The first day, YYYY-MM-DD.'),
      to: z.string().optional().describe('The last day, YYYY-MM-DD.'),
    },
    handler: (args) => ({ data: { document_payload: notesSheet({ tag: args.tag, from: args.from, to: args.to }), next: 'Nothing was written. Pass document_payload to this area\'s documents tool with op make.' } }),
    summary: (a, env) => `${env?.data?.document_payload?.blocks?.length ?? 0} note(s) set`,
  },
];
