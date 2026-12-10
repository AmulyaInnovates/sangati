// A small CSV reader. No dependency, because the only file we read is a bank
// statement and the format is boring: quoted fields, commas, CRLF.

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') { quoted = true; continue; }
    if (c === ',') { row.push(field); field = ''; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    if (c === '\r') continue;
    field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => String(v).trim() !== ''));
}

export function findColumn(header, names) {
  const lower = header.map((h) => String(h).trim().toLowerCase().replace(/\s+/g, ' '));
  // A mapping file names columns the way the exporter writes them ("Invoice No"),
  // so both sides are normalised before they are compared.
  for (const name of names) {
    const needle = String(name).trim().toLowerCase().replace(/\s+/g, ' ');
    const i = lower.findIndex((h) => h === needle);
    if (i !== -1) return i;
  }
  for (const name of names) {
    const needle = String(name).trim().toLowerCase().replace(/\s+/g, ' ');
    const i = lower.findIndex((h) => h.includes(needle));
    if (i !== -1) return i;
  }
  return -1;
}

export function parseAmount(value) {
  const clean = String(value ?? '').replace(/[₹,\s]/g, '').replace(/[^\d.\-+]/g, '');
  if (!clean || clean === '-' || clean === '.') return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

// DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD. Anything else is refused rather than
// guessed, because a wrong date in a cash-flow view is worse than a missing row.
export function parseDate(value) {
  const s = String(value ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
