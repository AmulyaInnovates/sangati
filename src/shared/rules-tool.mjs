// The rules lane, reachable from the toolkit.
//
// The site has had a page that lists every rule, switches one off and runs one by
// hand since the beginning. The toolkit had nothing, so a client that never opens
// the site could not see what watches its own book, could not stop it, and could
// not make it run now. One tool per area, three ops: read, switch, run.
//
// A run is a dry run unless the caller asks for a live one, because a rule's own
// body decides what it writes and some of them draft messages. A live run asks for
// one yes first, bound to that rule.

import { z } from 'zod';
import { ToolError } from './tool-error.mjs';
import { listRules, isRuleEnabled, setRuleEnabled, runRule, recentRuns } from './rules.mjs';
import { dbLabel } from './db.mjs';

export function rulesTool(vertical, areaName) {
  const source = `sangati.${vertical}.rules: the rule table (SQLite, ${dbLabel}; the rules the plan lists for this area, the switch on each, and every run recorded against it)`;
  const mine = () => listRules(vertical);
  const needRule = (id) => {
    if (!id || typeof id !== 'string') {
      throw new ToolError('RULE_ID_REQUIRED', `Name the rule with rule_id, exactly as op read lists it. ${areaName} owns ${mine().length} rule${mine().length === 1 ? '' : 's'}; nothing was changed.`);
    }
    const rule = mine().find((r) => r.id === id);
    if (!rule) {
      throw new ToolError('RULE_NOT_IN_THIS_AREA', `No rule ${id} belongs to ${areaName}. Op read lists the rules this area owns; nothing was changed.`);
    }
    return rule;
  };
  const lastByRule = () => {
    const seen = new Map();
    for (const r of recentRuns(200)) if (!seen.has(r.rule_id)) seen.set(r.rule_id, r);
    return seen;
  };

  return {
    name: 'rules',
    title: `The automations that watch ${areaName}, and the switch on each`,
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: `The automations the plan lists for ${areaName}, each with what it watches, when it would fire, whether it is on, and how its last run went. Switch one off without deleting it, or make it run now. A run is a dry run unless live is true, and a live run asks for one yes bound to that rule.`,
    source,
    input: {
      op: z.enum(['read', 'switch', 'run']).describe('read lists this area\'s rules with their switches and last run; switch turns one on or off; run tries one now.'),
      rule_id: z.string().optional().describe('The rule to switch or run, exactly as op read lists it, such as biz-dues-15d.'),
      enabled: z.boolean().optional().describe('For op switch: true leaves the rule on, false switches it off.'),
      live: z.boolean().optional().describe('For op run: false, the default, is a dry run that writes nothing. True runs it for real and asks for one yes first.'),
    },
    requiresApproval: (a) => a.op === 'run' && a.live === true,
    approvalSpec: (a) => {
      const rule = needRule(a.rule_id);
      return {
        action: a.op,
        recipient: 'your own book',
        channel: 'own-store',
        words: `Run the rule ${rule.id} now, for real: ${rule.title}.`,
        payload: { rule_id: rule.id, live: true },
      };
    },
    handler: async (a) => {
      if (a.op === 'read') {
        const last = lastByRule();
        const rows = mine().map((r) => {
          const seen = last.get(r.id);
          return {
            rule_id: r.id,
            title: r.title,
            kind: r.kind,
            what_it_does: r.tool || null,
            when: r.schedule_text || (r.kind === 'ASK' ? 'Never runs itself; it names the thing that always stops for a yes.' : null),
            on: isRuleEnabled(r.id),
            last_run: seen ? { at: seen.ran_at, outcome: seen.outcome, detail: seen.detail || null } : null,
          };
        });
        return {
          data: {
            area: areaName,
            rules: rows,
            count: rows.length,
            switched_off: rows.filter((r) => !r.on).length,
            how_to_run: 'Call this tool with op run and the rule_id. Without live true it is a dry run that writes nothing; a live run asks for one yes bound to that rule.',
            nothing_yet: rows.length ? undefined : `No rule in the plan watches ${areaName} yet, so there is nothing here to switch.`,
          },
        };
      }
      if (a.op === 'switch') {
        const rule = needRule(a.rule_id);
        if (typeof a.enabled !== 'boolean') {
          throw new ToolError('ENABLED_REQUIRED', 'Say enabled true to leave the rule on, or enabled false to switch it off. Nothing was changed.');
        }
        setRuleEnabled(rule.id, a.enabled, `Switched ${a.enabled ? 'on' : 'off'} from the toolkit.`);
        return {
          data: {
            rule_id: rule.id,
            title: rule.title,
            enabled: a.enabled,
            read_back: isRuleEnabled(rule.id),
            note: a.enabled
              ? 'The rule is on again. It fires on its own schedule or trigger from now on.'
              : 'The rule is off. Nothing was deleted: its history stays, and switching it on again restores it.',
          },
        };
      }
      if (a.op === 'run') {
        const rule = needRule(a.rule_id);
        const live = a.live === true;
        const out = await runRule(rule.id, { dryRun: !live });
        return {
          data: {
            rule_id: rule.id,
            title: rule.title,
            live,
            outcome: out.outcome,
            detail: out.detail || null,
            note: live
              ? 'The rule ran for real. Whatever it wrote is in the book and in the audit log.'
              : 'Dry run: nothing was written. Call again with live true, and one yes, to run it for real.',
          },
        };
      }
      throw new ToolError('BAD_OP', `op must be read, switch or run. Nothing was done.`);
    },
    summary: (a, env) => {
      const d = env?.data || {};
      if (a.op === 'read') return `${d.count || 0} rules for ${areaName}, ${d.switched_off || 0} switched off`;
      if (a.op === 'switch') return `rule ${d.rule_id} ${d.enabled ? 'on' : 'off'}`;
      return `rule ${d.rule_id} ${d.live ? 'ran' : 'dry run'}: ${d.outcome || ''}`.trim();
    },
  };
}
