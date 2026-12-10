// The audit log. Every tool call writes exactly one row here, whatever it did:
// read, denied, stub, approval requested, executed. Rule 05 of the plan: every
// run is logged with what it did, its source and its time, and every tool has a
// switch that turns it off.
//
// Rows go to SQLite (audit_log) and are mirrored as JSONL in logs/audit.jsonl so
// they can be tailed or shipped without opening the database.

import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { all, get, run, ROOT } from './db.mjs';
import { nowIso, nowHuman } from './time.mjs';

const LOG_DIR = resolve(process.env.SANGATI_LOG_DIR || resolve(ROOT, 'logs'));
mkdirSync(LOG_DIR, { recursive: true });
export const jsonlPath = resolve(LOG_DIR, 'audit.jsonl');

export const DECISION = {
  ALLOWED: 'allowed',
  DENIED: 'denied',
  APPROVAL_REQUIRED: 'approval_required',
  EXECUTED: 'executed',
  AUTO: 'auto_standing_rule',
  STUB: 'stub',
  ERROR: 'error',
  RULE_RUN: 'rule_run',
  SWITCHED_OFF: 'switched_off',
};

export function record(entry) {
  const row = {
    ts: entry.ts || nowIso(),
    vertical: entry.vertical || null,
    tool: entry.tool || null,
    scope: entry.scope || null,
    caller: entry.caller || 'mcp-client',
    decision: entry.decision,
    code: entry.code || null,
    source: entry.source || null,
    approval_id: entry.approval_id || null,
    rule_id: entry.rule_id || null,
    summary: entry.summary || null,
    payload_hash: entry.payload_hash || null,
  };
  const res = run(
    `INSERT INTO audit_log (ts, vertical, tool, scope, caller, decision, code, source, approval_id, rule_id, summary, payload_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.ts, row.vertical, row.tool, row.scope, row.caller, row.decision, row.code,
    row.source, row.approval_id, row.rule_id, row.summary, row.payload_hash,
  );
  row.id = Number(res.lastInsertRowid);
  try {
    appendFileSync(jsonlPath, JSON.stringify(row) + '\n');
  } catch { /* the log file is a mirror; the database row is the record */ }
  return row;
}

export function recent(limit = 10, vertical = null) {
  const sql = vertical
    ? 'SELECT * FROM audit_log WHERE vertical = ? ORDER BY id DESC LIMIT ?'
    : 'SELECT * FROM audit_log ORDER BY id DESC LIMIT ?';
  return (vertical ? all(sql, vertical, limit) : all(sql, limit)).reverse();
}

export function forApproval(approvalId) {
  return all('SELECT * FROM audit_log WHERE approval_id = ? ORDER BY id ASC', approvalId);
}

export function lines(row, { width = 110 } = {}) {
  const ts = String(row.ts).replace('T', ' ').replace(/([+-]\d\d:\d\d)$/, ' $1');
  const tag = [row.approval_id ? `approval=${row.approval_id}` : null, row.rule_id ? `rule=${row.rule_id}` : null]
    .filter(Boolean).join(' ');
  const head = `${ts}  ${String(row.vertical || '-').padEnd(9)} ${String(row.tool || '-').padEnd(22)} ${String(row.scope || '-').padEnd(3)} ${String(row.decision || '-').toUpperCase().padEnd(18)} ${tag}`.trimEnd();
  const tail = [row.code || null, row.summary || null].filter(Boolean).join(' ');
  if (!tail) return [head];
  const one = `${head}  ${tail}`;
  if (one.length <= width) return [one];
  const out = [head];
  let cur = '';
  for (const w of tail.split(' ')) {
    if ((cur + ' ' + w).trim().length > width - 4) { out.push('    ' + cur.trim()); cur = w; }
    else cur += ' ' + w;
  }
  if (cur.trim()) out.push('    ' + cur.trim());
  return out;
}

// Kept for one-line callers that want a hard trim.
export function line(row, { width = 0 } = {}) {
  const l = lines(row, { width: width || 100000 });
  return width > 0 ? l.join(' ').slice(0, width) : l[0];
}

// ---- per-tool switches (rule 05) -------------------------------------------

export function toolKey(vertical, tool) { return `${vertical}/${tool}`; }

export function isEnabled(vertical, tool) {
  const row = get('SELECT enabled FROM tool_switches WHERE tool_key = ?', toolKey(vertical, tool));
  return row ? Boolean(row.enabled) : true;
}

export function setSwitch(vertical, tool, enabled, note = null) {
  run(
    `INSERT INTO tool_switches (tool_key, enabled, updated_at, note) VALUES (?, ?, ?, ?)
     ON CONFLICT(tool_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at, note = excluded.note`,
    toolKey(vertical, tool), enabled ? 1 : 0, nowIso(), note,
  );
  return { tool_key: toolKey(vertical, tool), enabled: Boolean(enabled), note };
}

export function listSwitches() {
  return all('SELECT * FROM tool_switches ORDER BY tool_key').map((r) => ({ ...r, enabled: Boolean(r.enabled) }));
}

export { nowHuman };
