const inrFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

export function inr(paise) {
  return inrFmt.format((Number(paise) || 0) / 100);
}

export function pad(s, n) { return String(s ?? '').padEnd(n); }
export function padL(s, n) { return String(s ?? '').padStart(n); }

export function table(rows, columns) {
  const widths = columns.map((c) => Math.max(c.header.length, ...rows.map((r) => String(c.value(r) ?? '').length)));
  const head = columns.map((c, i) => pad(c.header, widths[i])).join('  ');
  const sep = widths.map((w) => '─'.repeat(w)).join('  ');
  const body = rows.map((r) => columns.map((c, i) => pad(c.value(r), widths[i])).join('  '));
  return [head, sep, ...body].join('\n');
}
