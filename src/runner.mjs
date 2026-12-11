// The automation runner: the process that owns the clock.
//
// Until now a rule only ran when someone called it. This is the piece that makes
// the automation lane automatic: it ticks, asks which AUTO rules are due right
// now, and runs them. Nobody calls anything.
//
// Three rules of behaviour, all of them the owner's:
//   dry run by default   a tick records that the rule was due and would have run,
//                        and writes nothing else. --live is the switch to real.
//   the owner's switch   a rule switched off is never run, whatever the clock says.
//   one run per window  a rule that already ran in the last 45 minutes is skipped,
//                        so a restart or a fast tick cannot double-fire it.
//
// Every tick that does something leaves two records: a rule_runs row (what the
// rule did) and a runner_log line (that the runner saw it and why it acted). The
// billing tool's /automation page reads both.

import { all, run } from './shared/db.mjs';
import { isRuleEnabled, listRules, matchesCron, minGapMs, recordDryRun, runRule } from './shared/rules.mjs';
import { nowIso } from './shared/time.mjs';

const RUN_WINDOW_MS = 45 * 60_000;

export function runnerLog(line, kind = 'info') {
  run('INSERT INTO runner_log (ts, kind, line) VALUES (?,?,?)', nowIso(), kind, String(line).slice(0, 500));
}

export function runnerLogTail(limit = 14) {
  return all('SELECT * FROM runner_log ORDER BY id DESC LIMIT ?', limit).reverse();
}

export function lastRunByRule() {
  const rows = all("SELECT rule_id, ran_at, outcome, detail FROM rule_runs ORDER BY id DESC");
  const out = new Map();
  for (const r of rows) if (!out.has(r.rule_id)) out.set(r.rule_id, r);
  return out;
}

function hhmm(d) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: process.env.SANGATI_TZ || 'Asia/Kolkata',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d);
}

export function createRunner({
  vertical = null,
  dryRun = true,
  tickMs = 30_000,
  now = () => new Date(),
  clockNote = null,
  log = null,
} = {}) {
  const state = { ticks: 0, started_at: nowIso(), last_tick_at: null, fired: [] };
  // What this process has already fired. The rule_runs check below covers a
  // restart; this covers two ticks inside the same window, which is the normal
  // case for a 30 second tick.
  const firedAt = new Map();
  const say = (line, kind = 'info') => {
    runnerLog(line, kind);
    if (log) log(line);
    else process.stderr.write(`[runner] ${line}\n`);
  };

  async function tick(at = now()) {
    state.ticks += 1;
    state.last_tick_at = nowIso();
    const rules = listRules(vertical).filter((r) => r.kind === 'AUTO' && r.schedule);
    const results = [];
    for (const rule of rules) {
      if (!isRuleEnabled(rule.id)) {
        results.push({ rule_id: rule.id, outcome: 'switched_off' });
        continue;
      }
      if (!matchesCron(rule.schedule, at)) continue;

      const gapMs = rule.minGapMinutes ? minGapMs(rule) : RUN_WINDOW_MS;
      const lastMem = firedAt.get(rule.id);
      if (lastMem && at.getTime() - lastMem < gapMs) {
        say(`${rule.id}: due at ${hhmm(at)} but this runner already fired it, skipping`, 'skip');
        results.push({ rule_id: rule.id, outcome: 'skipped' });
        continue;
      }
      const last = all("SELECT ran_at, outcome FROM rule_runs WHERE rule_id = ? AND outcome != 'dry_run' ORDER BY id DESC LIMIT 1", rule.id)[0];
      // Only a run in this clock's past can be inside the window. A row written by a
      // clock that is ahead of this one (a demo or a test with a set time) is not a
      // reason to skip: it cannot be the run this tick would duplicate.
      const gap = last ? at.getTime() - Date.parse(last.ran_at) : -1;
      if (last && gap >= 0 && gap < gapMs) {
        say(`${rule.id}: due at ${hhmm(at)} but already ran at ${hhmm(new Date(last.ran_at))}, skipping`, 'skip');
        results.push({ rule_id: rule.id, outcome: 'skipped' });
        continue;
      }

      if (dryRun) {
        const detail = `Would run ${rule.tool} (${rule.schedule_text}). Dry run: nothing was written.`;
        recordDryRun(rule.id, detail);
        say(`${rule.id}: DUE at ${hhmm(at)} (${rule.schedule}) -> dry run, would run ${rule.tool}, wrote nothing`, 'dry_run');
        state.fired.push({ rule_id: rule.id, at: hhmm(at), mode: 'dry_run' });
        firedAt.set(rule.id, at.getTime());
        results.push({ rule_id: rule.id, outcome: 'dry_run' });
      } else {
        const res = await runRule(rule.id);
        say(`${rule.id}: DUE at ${hhmm(at)} (${rule.schedule}) -> ran ${rule.tool}: ${res.outcome}${res.detail ? `, ${res.detail}` : ''}`, 'ran');
        state.fired.push({ rule_id: rule.id, at: hhmm(at), mode: 'live', outcome: res.outcome });
        firedAt.set(rule.id, at.getTime());
        results.push(res);
      }
    }
    return results;
  }

  function start() {
    say(`runner started for ${vertical || 'every vertical'}: every ${Math.round(tickMs / 1000)}s, ${dryRun ? 'dry run (nothing will be written)' : 'LIVE (rules will act)'}${clockNote ? `, ${clockNote}` : ''}`, 'start');
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      tick().catch((err) => say(`tick failed: ${err.message}`, 'error')).finally(() => { busy = false; });
    }, tickMs);
    return {
      stop: () => { clearInterval(timer); say('runner stopped', 'stop'); },
      tick,
      state,
    };
  }

  return { tick, start, state, dryRun, vertical, tickMs };
}
