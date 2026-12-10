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

export function tz() { return TZ; }
