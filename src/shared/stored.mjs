// What the account's own book holds, in the words a person uses: the counts and
// the files, nothing else. This is what the page shows under "what the AI is
// working from", and it is read from the account's own book only.
import { all, get } from './db.mjs';
import { countFiles, listFiles } from './file-store.mjs';
import { fileLink } from './signed-link.mjs';

const COUNTED = [
  ['customers', 'customers', 'biz_customers'],
  ['invoices', 'invoices', 'biz_invoices'],
  ['stock', 'stock lines', 'biz_stock'],
  ['bills', 'bills', 'fin_bills'],
  ['transactions', 'bank transactions', 'fin_transactions'],
  ['medicines', 'medicines', 'hlt_medicines'],
  ['appointments', 'appointments', 'hlt_appointments'],
  ['contacts', 'people', 'ppl_people'],
  ['events', 'calendar entries', 'tim_events'],
  ['renewals', 'renewals', 'evd_renewals'],
  ['notices', 'notices', 'evd_notices'],
];

export async function storedFor(account) {
  const counts = [];
  for (const [key, label, table] of COUNTED) {
    try {
      const row = all(`SELECT count(*) AS n FROM ${table}`)[0];
      if (row && row.n) counts.push({ key, label, count: row.n });
    } catch { /* a book without that table simply has none of it */ }
  }
  let files = [];
  let filesTotal = 0;
  try {
    filesTotal = await countFiles(account);
  } catch { filesTotal = 0; }
  try {
    files = (await listFiles(account, 20)).map((f) => ({
      id: f.id, name: f.name, mime: f.mime, byte_size: f.byte_size, created_at: f.created_at,
      ...fileLink({ id: f.id, account }),
      health: f.name.endsWith('.sealed') || Boolean(get('SELECT 1 FROM hlt_records WHERE file_id = ? LIMIT 1', f.id)),
    }));
  } catch { files = []; }
  // files is the newest page of them; files_total is how many there are. The page
  // shows the first as the list and the second as the number, so a file made now
  // moves the number even when the list is already full.
  return { counts, files, files_total: filesTotal };
}
