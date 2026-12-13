// The owner's own controls, exercised in every area, not just the one the
// deeper gate tests use. The seven actions are one implementation each, but the
// inventory lists them per area, so this walks every area and checks the answer
// each action gives on a book with nothing in it.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-gate-areas-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { registerGateTools } = await import('../src/shared/registry.mjs');
const { VERTICALS } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

await ensureSeeded();

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };
const body = (out) => JSON.parse(out.content[0].text);

function toolsFor(vertical) {
  const handlers = {};
  const server = { registerTool: (name, _spec, handler) => { handlers[name] = handler; } };
  const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:A`, 'gate:read', 'gate:chat', 'gate:owner']);
  registerGateTools({ server, vertical, grants });
  return handlers;
}

const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();

for (const vertical of VERTICALS) {
  const h = toolsFor(vertical);
  const area = vertical.id;

  const pending = body(await h.gate_pending_approvals({}));
  ok(`${area}: the pending list answers with a count`, pending.ok === true && typeof pending.count === 'number', JSON.stringify(pending).slice(0, 120));

  const made = body(await h.gate_made({ limit: 5 }));
  ok(`${area}: the made list answers with a count`, made.ok === true && Array.isArray(made.made), JSON.stringify(made).slice(0, 120));

  const undone = body(await h.gate_undo({ made_id: 'made_nothere' }));
  ok(`${area}: an undo of nothing names the list it read`, undone.ok === false && undone.code === 'NOT_MADE', undone.code);

  const approve = body(await h.gate_decide({ approval_id: 'aprv_nothere', decision: 'approved', said: 'yes' }));
  ok(`${area}: approving an unknown request refuses and names why`, approve.status === 'error' && approve.error && approve.error.code === 'APPROVAL_NOT_FOUND', JSON.stringify(approve).slice(0, 140));

  const deny = body(await h.gate_decide({ approval_id: 'aprv_nothere', decision: 'denied', said: 'no' }));
  ok(`${area}: denying an unknown request refuses and names why`, deny.status === 'error' && deny.error && deny.error.code === 'APPROVAL_NOT_FOUND', JSON.stringify(deny).slice(0, 140));

  const rules = body(await h.gate_standing_rules({ op: 'list' }));
  ok(`${area}: the standing rules list answers`, rules.ok === true && Array.isArray(rules.data && rules.data.rules), JSON.stringify(rules).slice(0, 120));

  const created = body(await h.gate_standing_rules({ op: 'create', action: 'send_reminder', limit_paise: 100000, expires_at: expires }));
  const ruleId = created.data && created.data.rule ? created.data.rule.id : null;
  ok(`${area}: a rule with an action, a limit and an expiry is created`, created.ok === true && typeof ruleId === 'string', JSON.stringify(created).slice(0, 160));

  const revoked = ruleId
    ? body(await h.gate_standing_rules({ op: 'revoke', rule_id: ruleId }))
    : { ok: false, code: 'NO_RULE' };
  ok(`${area}: the rule it just made is revoked`, revoked.ok === true, JSON.stringify(revoked).slice(0, 160));
}

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
