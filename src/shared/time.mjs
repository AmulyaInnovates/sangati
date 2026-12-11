// Time helpers. Every tool result carries a timestamp in the shop's own timezone,
// not UTC, because the person reading it is in Faridabad, not Greenwich.

const TZ = process.env.SANGATI_TZ || 'Asia/Kolkata';

const partsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
const offsetFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' });

function offsetFor(d) {
  const s = offsetFmt.formatToParts(d).find((p) => p.type === 'timeZoneName')?.value || 'GMT+00:00';
  const m = s.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  return m ? `${m[1]}${m[2]}:${m[3] || '00'}` : '+00:00';
}

export function nowIso(d = new Date()) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${offsetFor(d)}`;
}

export function nowHuman(d = new Date()) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} ${offsetFor(d)}`;
}

export function plusMinutes(min, from = new Date()) {
  return new Date(from.getTime() + min * 60_000);
}

export function addDays(days, from = new Date()) {
  return new Date(from.getTime() + days * 86_400_000);
}

export function ymd(d = new Date()) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

export function daysBetween(fromYmd, toYmd = ymd()) {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

// A date that exists. The shape being right is not enough: 1980-02-31 is the right
// shape and not a day, and a form that accepts it has accepted a lie. Every date
// a tool takes is checked with this, not with a regex.
export function isRealDate(value) {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [y, m, d] = text.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
