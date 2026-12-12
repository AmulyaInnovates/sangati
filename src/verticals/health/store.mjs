// Health, in our own store and nowhere else. Records, medicines, a schedule, the
// reminders that come from it, appointments and follow-ups. No hospital system is
// involved and none is planned: this is the owner's own file, kept on his machine.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { all, get, newId, run, ROOT } from '../../shared/db.mjs';
import { ToolError } from '../../shared/tool-error.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import { fileInfo } from '../../shared/files.mjs';
import { encryptionState, openBytes, sealBytes, sealFile, healthKey } from '../../shared/sealed.mjs';

// Where a filed report's bytes are kept. The repo's own data/health/ unless
// SANGATI_HEALTH_DIR points somewhere else (the walkthrough keeps its own).
const HEALTH_DIR = process.env.SANGATI_HEALTH_DIR ? resolve(process.env.SANGATI_HEALTH_DIR) : resolve(ROOT, 'data/health');
const healthDirLabel = () => {
  const rel = relative(ROOT, HEALTH_DIR);
  return !rel || rel.startsWith('..') || isAbsolute(rel) ? `${HEALTH_DIR}/` : `${rel}/`;
};

export const SOURCE = {
  records: `sangati.health.store: hlt_records + ${healthDirLabel()} (SQLite and files on this machine)`,
  medicines: 'sangati.health.store: hlt_medicines (SQLite)',
  schedule: 'sangati.health.store: hlt_schedules + hlt_reminders (SQLite)',
  appointments: 'sangati.health.store: hlt_appointments + hlt_followups (SQLite)',
};

export function records({ kind = 'any', recordId = null, limit = 20 } = {}) {
  let rows = all('SELECT * FROM hlt_records ORDER BY filed_at DESC LIMIT ?', limit);
  if (recordId) rows = rows.filter((r) => r.id === recordId);
  if (kind && kind !== 'any') rows = rows.filter((r) => r.kind === kind);
  return rows;
}

export function recordById(id) { return get('SELECT * FROM hlt_records WHERE id = ?', id); }

// The text behind one record: the other half of filing it. A sealed file is opened
// here with the same passphrase that sealed it, and a file that is not text (a scan
// or a PDF) is named as such instead of being handed back as garbage.
export function recordText({ recordId, limit = 4000, bytes: given = null } = {}) {
  const rec = recordById(recordId);
  if (!rec) {
    const e = new Error(`No record ${recordId} in the store.`);
    e.code = 'RECORD_NOT_FOUND';
    throw e;
  }
  if (!given && !rec.file_path && !rec.file_id) {
    return { record: rec, sealed: false, text: null, note: 'This record has no file: it was filed as notes only.' };
  }
  let bytes = given;
  if (!bytes) {
    if (!rec.file_path) {
      return { record: rec, sealed: false, text: null, note: 'The file behind this record is kept in the file store, and it could not be read here. The hash on the record is what it was when it was filed.' };
    }
    const abs = isAbsolute(rec.file_path) ? rec.file_path : resolve(ROOT, rec.file_path);
    if (!existsSync(abs)) {
      return { record: rec, sealed: false, text: null, note: `The file is not at ${rec.file_path} on this machine any more. The hash on the record is what it was when it was filed.` };
    }
    bytes = readFileSync(abs);
  }
  const sealed = bytes.subarray(0, 4).toString('latin1') === 'SGL1';
  let raw;
  try {
    raw = openBytes(bytes);
  } catch (err) {
    if (/SANGATI_HEALTH_KEY/.test(err.message)) {
      const e = new Error(`The file behind ${rec.id} is sealed and SANGATI_HEALTH_KEY is not set, so it cannot be opened. Nothing was read.`);
      e.code = 'SEALED_NO_KEY';
      throw e;
    }
    throw err;
  }
  const binary = raw.includes(0);
  return {
    record: rec,
    sealed,
    bytes: bytes.length,
    text: binary ? null : raw.toString('utf8').slice(0, limit),
    note: binary ? 'The file is not text (a scan or a PDF), so its words are not read out here. The bytes and the hash are on the record.' : null,
  };
}

// Files a report: the row keeps the hash of what was filed, so a later change is
// visible, and the bytes themselves are kept in the durable file store under the
// licence's own account. `fileId` is that store's id, put there by the caller that
// had the bytes in hand. A copy inside the deployment is still attempted for a
// clone on a laptop, and a copy that cannot be written never fails the filing:
// the deployment's own directory is read-only, and a record that exists only
// because a disk was writable would be a record a buyer cannot make.
export function fileRecord({ kind, title, takenOn = null, fromPath = null, doctor = null, clinic = null, notes = null, memberId = null, fileId = null, storedPath: givenPath = null }) {
  if (!['lab_report', 'prescription', 'discharge', 'visit_note'].includes(kind)) throw new Error(`Unknown record kind ${kind}.`);
  if (!String(title || '').trim()) throw new Error('A record needs a title.');
  const id = newId('rec');
  let storedPath = givenPath || null;
  let sha = null;
  if (fromPath) {
    const info = fileInfo(fromPath);
    sha = info.sha256;
    if (!storedPath && !fileId) {
      try {
        const dir = HEALTH_DIR;
        mkdirSync(dir, { recursive: true });
        const target = resolve(dir, `${info.sha256.slice(0, 8)}-${info.name}${process.env.SANGATI_HEALTH_KEY ? '.sealed' : ''}`);
        sealFile({ from: info.path, to: target });
        storedPath = `${healthDirLabel()}${info.sha256.slice(0, 8)}-${info.name}${process.env.SANGATI_HEALTH_KEY ? '.sealed' : ''}`;
      } catch (err) {
        // A read-only deployment directory: the store is the copy that matters.
        storedPath = null;
      }
    }
  }
  run('INSERT INTO hlt_records (id, kind, title, taken_on, filed_at, file_path, sha256, doctor, clinic, notes, member_id, file_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id, kind, title, takenOn, nowIso(), storedPath, sha, doctor, clinic, notes, memberId, fileId);
  return { record: recordById(id), encryption: encryptionState() };
}

// Sealing what was filed before a passphrase existed. A report filed while
// SANGATI_HEALTH_KEY was unset sits in the store as it was; this seals it in place
// and points the row at the sealed bytes. It is safe to run again: a file that
// already starts with the sealed marker is left alone.
export async function resealRecords({ account = null } = {}) {
  const { getFile, putFile } = await import('../../shared/file-store.mjs');
  const rows = all('SELECT id, file_id, file_path FROM hlt_records WHERE file_id IS NOT NULL OR file_path IS NOT NULL');
  let sealed = 0;
  let already = 0;
  let missing = 0;
  for (const row of rows) {
    if (!row.file_id) { missing += 1; continue; }
    const kept = await getFile(row.file_id, account);
    if (!kept) { missing += 1; continue; }
    if (kept.buffer.subarray(0, 4).toString('latin1') === 'SGL1') { already += 1; continue; }
    if (!healthKey()) {
      throw new ToolError('SEAL_NO_KEY', 'SANGATI_HEALTH_KEY is not set on this deployment, so these files cannot be sealed. Nothing was changed.');
    }
    const fresh = await putFile({ account, name: `${kept.name}.sealed`, mime: 'application/octet-stream', bytes: sealBytes(kept.buffer) });
    run('UPDATE hlt_records SET file_id = ?, file_path = NULL WHERE id = ?', fresh.id, row.id);
    sealed += 1;
  }
  return { sealed, already_sealed: already, no_stored_file: missing, encryption: encryptionState() };
}

export function medicines({ activeOnly = false } = {}) {
  const rows = all('SELECT * FROM hlt_medicines ORDER BY started_on DESC, name');
  if (!activeOnly) return rows;
  return rows.filter((m) => !m.until_on || daysBetween(m.until_on) <= 0);
}

export function addMedicine({ name, dose, timing, prescriber = null, startedOn = null, untilOn = null, notes = null }) {
  if (!String(name || '').trim()) throw new Error('A medicine needs a name.');
  const id = newId('med');
  run('INSERT INTO hlt_medicines (id, name, dose, timing, prescriber, started_on, until_on, notes) VALUES (?,?,?,?,?,?,?,?)',
    id, name, dose, timing, prescriber, startedOn || ymd(), untilOn, notes);
  return get('SELECT * FROM hlt_medicines WHERE id = ?', id);
}

// A medicine stops on a day, with the reason kept: stopping is a record, not a
// deletion, so what was taken and when is still on file.
// The symptoms as counts, not as prose: how often each came back in the window,
// the average severity where one was recorded, and the last day it was logged.
export function symptomSummary({ days = 90, member = null } = {}) {
  const from = ymd(addDays(-Math.abs(days), new Date()));
  const rows = all(`SELECT * FROM hlt_symptoms WHERE started_on >= ? ORDER BY started_on DESC`, from)
    .filter((r) => !member || String(r.member_name || '').toLowerCase() === String(member).toLowerCase());
  const bySymptom = new Map();
  for (const r of rows) {
    const key = String(r.symptom || '').toLowerCase();
    const cur = bySymptom.get(key) || { symptom: r.symptom, times: 0, severities: [], last_on: null };
    cur.times += 1;
    if (r.severity !== null && r.severity !== undefined) cur.severities.push(Number(r.severity));
    if (!cur.last_on || String(r.started_on) > cur.last_on) cur.last_on = String(r.started_on);
    bySymptom.set(key, cur);
  }
  return {
    window: { from, days },
    count: rows.length,
    symptoms: [...bySymptom.values()].map((c) => ({
      symptom: c.symptom,
      times: c.times,
      severity_average: c.severities.length ? Math.round((c.severities.reduce((n, v) => n + v, 0) / c.severities.length) * 10) / 10 : null,
      last_on: c.last_on,
    })).sort((a, b) => b.times - a.times),
  };
}

// One medicine by id, then by its whole name, then by the part of the name that was
// typed. The same order the dose logger uses, so "Metformin" finds
// "Metformin 500 mg" in both places.
export function resolveMedicine(ref) {
  const meds = medicines({ activeOnly: false });
  const key = String(ref).toLowerCase();
  return meds.find((m) => m.id === ref)
    || meds.find((m) => String(m.name).toLowerCase() === key)
    || meds.find((m) => String(m.name).toLowerCase().includes(key))
    || null;
}

export function stopMedicine({ ref, on = null, reason = null } = {}) {
  const row = resolveMedicine(ref);
  if (!row) throw new ToolError('NO_MEDICINE', `No medicine matching "${ref}" on the list. Nothing was changed.`);
  const day = on || ymd();
  if (row.until_on && String(row.until_on) <= String(day)) {
    throw new ToolError('ALREADY_STOPPED', `${row.name} already stops on ${row.until_on}. Nothing was changed.`);
  }
  const note = [`stopped ${day}${reason ? `: ${reason}` : ''}`, row.notes].filter(Boolean).join(' · ');
  run('UPDATE hlt_medicines SET until_on = ?, notes = ? WHERE id = ?', day, note, row.id);
  return get('SELECT * FROM hlt_medicines WHERE id = ?', row.id);
}

export function buildSchedule({ medicineId = null, times = ['09:00', '21:00'], days = 30, startOn = null }) {
  const meds = medicineId ? [get('SELECT * FROM hlt_medicines WHERE id = ?', medicineId)].filter(Boolean) : medicines({ activeOnly: true });
  if (!meds.length) {
    throw new ToolError('NO_MEDICINES', 'No medicine is on file, so there is no schedule to build. Add the medicine first with medicines (op add); nothing was drafted.');
  }
  const start = startOn || ymd();
  const created = [];
  for (const m of meds) {
    const id = newId('sch');
    run('INSERT INTO hlt_schedules (id, medicine_id, medicine_name, times_csv, days, start_on, end_on, created_at, status) VALUES (?,?,?,?,?,?,?,?,?)',
      id, m.id, m.name, times.join(','), days, start, ymd(addDays(days, new Date(Date.parse(`${start}T00:00:00Z`)))), nowIso(), 'draft');
    created.push(get('SELECT * FROM hlt_schedules WHERE id = ?', id));
  }
  return created;
}

export function schedules({ status = null } = {}) {
  return status ? all('SELECT * FROM hlt_schedules WHERE status = ? ORDER BY created_at DESC', status) : all('SELECT * FROM hlt_schedules ORDER BY created_at DESC');
}

export function scheduleById(id) { return get('SELECT * FROM hlt_schedules WHERE id = ?', id); }

// Turns a draft schedule into reminders. Local rows always; calendar events too
// when a calendar backend is configured.
export function setReminders({ scheduleId }) {
  const s = scheduleById(scheduleId);
  if (!s) throw new Error(`No schedule ${scheduleId}.`);
  const times = String(s.times_csv).split(',').map((t) => t.trim()).filter(Boolean);
  const created = [];
  for (const t of times) {
    const id = newId('rem');
    run('INSERT INTO hlt_reminders (id, schedule_id, medicine_name, at_time, starts_on, ends_on, channel, created_at) VALUES (?,?,?,?,?,?,?,?)',
      id, s.id, s.medicine_name, t, s.start_on, s.end_on, 'local', nowIso());
    created.push(get('SELECT * FROM hlt_reminders WHERE id = ?', id));
  }
  run("UPDATE hlt_schedules SET status = 'active' WHERE id = ?", s.id);
  return { schedule: scheduleById(s.id), reminders: created };
}

export function reminders({ from = null } = {}) {
  const start = from || ymd();
  return all('SELECT * FROM hlt_reminders WHERE starts_on >= ? OR starts_on IS NULL ORDER BY at_time', start);
}

export function appointments({ daysAhead = 30, includePast = false } = {}) {
  const rows = all('SELECT * FROM hlt_appointments ORDER BY at_time ASC');
  return rows
    .map((a) => ({ ...a, days_away: -daysBetween(String(a.at_time).slice(0, 10)) }))
    .filter((a) => (includePast ? true : a.days_away >= -1 && a.days_away <= daysAhead));
}

export function addAppointment({ doctor, clinic = null, atTime, reason = null, source = 'phone_call', notes = null, status = 'planned' }) {
  if (!String(doctor || '').trim()) throw new Error('An appointment needs a doctor.');
  if (!String(atTime || '').trim()) throw new Error('An appointment needs a time.');
  const id = newId('apt');
  run('INSERT INTO hlt_appointments (id, doctor, clinic, at_time, reason, status, created_at, source, notes) VALUES (?,?,?,?,?,?,?,?,?)',
    id, doctor, clinic, atTime, reason, status, nowIso(), source, notes);
  return get('SELECT * FROM hlt_appointments WHERE id = ?', id);
}

export function followups({ status = 'open' } = {}) {
  return all('SELECT * FROM hlt_followups WHERE status = ? ORDER BY due_on ASC', status)
    .map((f) => ({ ...f, days_away: -daysBetween(f.due_on) }));
}

export function nextFollowup() {
  return followups({ status: 'open' })[0] || null;
}

// Days from today to a follow-up: positive is ahead, negative is already past.
export function followupDaysAway(followup) {
  if (!followup || !followup.due_on) return null;
  return -daysBetween(followup.due_on);
}

export function addFollowup({ doctor = null, dueOn, reason = null }) {
  const id = newId('fu');
  run('INSERT INTO hlt_followups (id, doctor, due_on, reason, status, created_at) VALUES (?,?,?,?,?,?)',
    id, doctor, dueOn, reason, 'open', nowIso());
  return get('SELECT * FROM hlt_followups WHERE id = ?', id);
}

// The latest record of a visit, and what it says. A summary is only ever made from
// stored text: a summary of a visit that is not in the store would be invention.
export function latestVisitNotes({ doctor = null } = {}) {
  const rows = all("SELECT * FROM hlt_records WHERE kind IN ('visit_note','prescription','lab_report') ORDER BY filed_at DESC");
  const filtered = doctor ? rows.filter((r) => (r.doctor || '').toLowerCase().includes(String(doctor).toLowerCase())) : rows;
  return filtered[0] || null;
}

// ---- the numbers in a lab report ------------------------------------------
//
// A report's notes carry the values the owner typed or pasted, one per line, in
// the shape "HbA1c 6.4 % (4.0-5.6)" or "Vitamin D 18 ng/mL (30-100)". This reads
// that shape and nothing else: a line it cannot read is listed as unread, never
// guessed at.
const LAB_LINE = /^\s*([A-Za-z][A-Za-z0-9 %()./-]{1,40}?)\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*([A-Za-z%/µ]+)?\s*(?:\(\s*(-?\d+(?:\.\d+)?)\s*[-–to]+\s*(-?\d+(?:\.\d+)?)\s*\))?\s*$/;

export function labValues({ recordId }) {
  const rec = recordById(recordId);
  if (!rec) throw new Error(`No record ${recordId}.`);
  const values = [];
  const unread = [];
  for (const raw of String(rec.notes || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = LAB_LINE.exec(line);
    if (!m) { unread.push(line); continue; }
    const value = Number(m[2]);
    const low = m[4] === undefined ? null : Number(m[4]);
    const high = m[5] === undefined ? null : Number(m[5]);
    values.push({
      name: m[1].trim(), value, unit: m[3] || null, low, high,
      out_of_range: low !== null && high !== null ? (value < low || value > high) : null,
    });
  }
  return { record: { id: rec.id, title: rec.title, kind: rec.kind, taken_on: rec.taken_on, doctor: rec.doctor }, values, unread };
}

// Two reports, side by side: what moved, by how much, and whether the newer value
// is inside its range.
export function compareLabValues({ olderId, newerId }) {
  const a = labValues({ recordId: olderId });
  const b = labValues({ recordId: newerId });
  const byName = new Map(a.values.map((v) => [v.name.toLowerCase(), v]));
  const changes = [];
  for (const v of b.values) {
    const before = byName.get(v.name.toLowerCase());
    if (!before) { changes.push({ name: v.name, was: null, now: v.value, unit: v.unit, change: null, out_of_range: v.out_of_range, note: 'not in the older report' }); continue; }
    changes.push({
      name: v.name, was: before.value, now: v.value, unit: v.unit,
      change: Math.round((v.value - before.value) * 1000) / 1000,
      direction: v.value > before.value ? 'up' : v.value < before.value ? 'down' : 'same',
      out_of_range: v.out_of_range, range: v.low === null ? null : `${v.low}-${v.high}`,
    });
  }
  const gone = a.values.filter((v) => !b.values.some((n) => n.name.toLowerCase() === v.name.toLowerCase())).map((v) => v.name);
  return { older: a.record, newer: b.record, changes, only_in_the_older_report: gone, unread_lines: { older: a.unread, newer: b.unread } };
}

export function countReports() {
  return Number(get("SELECT count(*) AS n FROM hlt_records WHERE kind = 'lab_report'")?.n || 0);
}

export function reportsNewestFirst({ limit = 10 } = {}) {
  return all("SELECT * FROM hlt_records WHERE kind = 'lab_report' ORDER BY COALESCE(taken_on, filed_at) DESC LIMIT ?", limit);
}
