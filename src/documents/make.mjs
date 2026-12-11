// Make a document and file it, from any area.
//
// The same three steps every area needs: set the words in the house style, file
// the file in the owner's own store, hand back a link. The words are always the
// caller's: nothing here writes a sentence of its own.
//
// A deployment with no file store still made the file. It goes to the local
// documents folder and the answer says where, instead of throwing after the owner
// already said yes.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../shared/db.mjs';
import { putFile } from '../shared/file-store.mjs';
import { openLink } from '../shared/signed-link.mjs';
import { ymd } from '../shared/time.mjs';
import { documentPdf } from './generate.mjs';

const slug = (s) => String(s || 'document').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'document';

function keepLocally(name, bytes) {
  try {
    const dir = join(ROOT, 'data', 'documents');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${Date.now()}-${name}`);
    writeFileSync(path, bytes);
    return path;
  } catch (err) {
    process.stderr.write(`[sangati-docs] could not keep ${name}: ${err && err.message}\n`);
    return null;
  }
}

async function save(ctx, name, bytes) {
  let saved;
  try {
    saved = await putFile({ account: ctx.account, name, mime: 'application/pdf', bytes });
  } catch (err) {
    if (!(err && err.code === 'NO_FILE_STORE')) throw err;
    const kept = keepLocally(name, bytes);
    return {
      id: null, name, mime: 'application/pdf', byte_size: bytes.length, link: null, open_link: null, stored: kept,
      note: kept
        ? `No file store is configured on this deployment, so there is no download link. The file was made and kept at ${kept}.`
        : 'No file store is configured on this deployment and the file could not be kept here either. Nothing was handed back.',
    };
  }
  const open_link = openLink({ id: saved.id, account: ctx.account });
  return {
    ...saved,
    link: `/api/v1/files/${saved.id}`,
    open_link,
    ...(open_link ? {} : { open_link_note: 'No SANGATI_DOWNLOAD_SECRET is set on this deployment, so there is no keyless link. The gated link needs the licence key.' }),
  };
}

// Set the blocks, file the file, say where it went.
export async function makeAndFile(ctx, { title, subtitle = '', meta = [], blocks = [], kind = 'document', footerNote = '', notes = null }) {
  if (!String(title || '').trim()) throw new Error('A document needs a title.');
  const usable = (Array.isArray(blocks) ? blocks : []).filter((b) => b && b.type && (
    (b.type === 'heading' || b.type === 'paragraph') ? String(b.text || '').trim()
      : b.type === 'list' ? (Array.isArray(b.items) && b.items.some((i) => String(i || '').trim()))
        : b.type === 'table' ? (Array.isArray(b.columns) && b.columns.length)
          : b.type === 'image' ? Boolean(b.path || b.base64)
            : true));
  if (!usable.length) throw new Error('A document needs its content: a heading, a paragraph, a list, a table or an image.');
  const bytes = await documentPdf({ title, subtitle, meta, blocks: usable, footerNote });
  const name = `${slug(title)}-${ymd()}.pdf`;
  const everyday = await import('../verticals/everyday/store.mjs');
  const filed = everyday.fileMadeDocument({
    title, kind, name, bytes,
    notes: notes || `Made by ${kind}: ${usable.length} part(s). The words are the caller's; this build sets and files them.`,
  });
  const doc = await save(ctx, name, bytes);
  return {
    document: doc,
    filed: { id: filed.id, title: filed.title, kind: filed.kind, file: filed.file_path, sha256: filed.sha256 },
    parts: usable.length,
  };
}
