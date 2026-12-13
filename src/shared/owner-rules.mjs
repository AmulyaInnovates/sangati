// Owner dashboard read and revoke only. Creating a rule that waives an external
// approval is not part of this surface.
import { get, all } from './db.mjs';
import { listStandingRules, revokeStandingRule } from './approval.mjs';
import { record, DECISION } from './audit.mjs';

export function ownerRules(areas, now = Date.now()) {
  return listStandingRules().filter(r => areas.includes(r.vertical)).map(rule => {
    const uses = get('SELECT COUNT(*) AS n FROM audit_log WHERE rule_id = ? AND decision = ?', rule.id, DECISION.AUTO);
    const recent = all('SELECT ts, tool, summary FROM audit_log WHERE rule_id = ? AND decision = ? ORDER BY id DESC LIMIT 10', rule.id, DECISION.AUTO);
    const until = Date.parse(rule.expires_at);
    const state = rule.revoked_at ? 'revoked' : !Number.isFinite(until) || until <= now ? 'expired' : !rule.recipient?.trim() || !rule.channel?.trim() ? 'incomplete' : 'active';
    return { ...rule, state, uses: uses.n, recent };
  });
}

export function ownerRevokeRule({ areas, ruleId, owner }) {
  const rule = get('SELECT id, vertical, revoked_at FROM gate_standing_rules WHERE id = ?', ruleId);
  if (!rule || !areas.includes(rule.vertical)) return false;
  if (!rule.revoked_at) {
    revokeStandingRule(rule.id);
    record({ vertical:rule.vertical, tool:'standing_rules', caller:`owner:${owner}`, decision:DECISION.EXECUTED, rule_id:rule.id, summary:'The owner turned off this standing rule.' });
  }
  return true;
}
