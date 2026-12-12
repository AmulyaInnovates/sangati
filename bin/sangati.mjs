#!/usr/bin/env node
// The command line for the repo. Everything the demo does from a terminal lives
// here: seed, look at the registry, run a rule, approve a request, read the audit
// log, flip a switch.

import '../src/shared/env.mjs';
import { ensureSeeded } from '../src/shared/db.mjs';
import { VERTICALS, VERTICALS_BY_ID, builtCounts, planCounts, totalTools } from '../src/shared/verticals.mjs';
import { catalog, dispatch, inputJsonSchema } from '../src/shared/registry.mjs';
import * as audit from '../src/shared/audit.mjs';
import * as approvals from '../src/shared/approval.mjs';
import { RULES, listRules, runDue, runRule, recentRuns, setRuleEnabled, isRuleEnabled } from '../src/shared/rules.mjs';
import { UPSTREAMS, upstreamStatus } from '../src/shared/upstream.mjs';
import { tableCounts, all } from '../src/shared/db.mjs';
import { inr } from '../src/shared/format.mjs';
import { nowHuman, nowIso } from '../src/shared/time.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const rest = argv.slice(1);

function flag(name, fallback = null) {
  const i = rest.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = rest[i + 1];
  return next && !next.startsWith('--') ? next : true;
}
function has(name) { return rest.includes(`--${name}`); }
function positional() { return rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--') && !rest[i - 1].includes('='))); }

// Colour, off when NO_COLOR is set (https://no-color.org) or the output is a pipe,
// so a captured or redirected run is plain text.
const COLOUR = !process.env.NO_COLOR && process.stdout.isTTY === true;
const paint = (code) => (s) => (COLOUR ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const C = {
  dim: paint(2),
  bold: paint(1),
  green: paint(32),
  yellow: paint(33),
  red: paint(31),
  cyan: paint(36),
  magenta: paint(35),
  grey: paint(90),
};

function scopeColour(scope) {
  if (scope === 'A' || scope.includes('A')) return C.red(scope.padEnd(3));
  if (scope === 'D' || scope.includes('D')) return C.yellow(scope.padEnd(3));
  return C.green(scope.padEnd(3));
}
function builtTag(built) {
  const map = { real: C.green('real'), partial: C.yellow('partial'), upstream: C.cyan('upstream'), stub: C.grey('stub') };
  return (map[built] || built) + ' '.repeat(Math.max(0, 9 - built.length));
}

function printRegistry(vertical = null) {
  const list = vertical ? [VERTICALS_BY_ID[vertical]] : VERTICALS;
  console.log('');
  console.log(C.bold(`Sangati MCP · ${totalTools()} tools across ${VERTICALS.length} servers`));
  for (const v of list) {
    console.log('');
    console.log(`${C.bold(v.name.toUpperCase())}  ${C.dim(v.mcpName)}  ${C.dim(`${v.tools.length} tools`)}`);
    for (const t of v.tools) {
      console.log(`  ${scopeColour(t.scope)} ${t.name.padEnd(34)} ${builtTag(t.built)} ${C.dim(t.title)}`);
    }
    const b = builtCounts(v.id);
    const p = planCounts(v.id);
    console.log(`  ${C.dim(`built: ${b.real} real · ${b.partial} partial · ${b.upstream} upstream · ${b.stub} stub   |   plan: ${p.usable} usable · ${p.close} close · ${p.ours} ours`)}`);
  }
  const b = builtCounts();
  const p = planCounts();
  console.log('');
  console.log(C.bold(`${totalTools()} tools`) + C.dim(` · built: ${b.real} real, ${b.partial} partial, ${b.upstream} upstream, ${b.stub} stub · plan said: ${p.usable} usable today, ${p.close} close, ${p.ours} ours to build`));
  console.log(C.dim(`23 automation rules · 6 servers · R/D/A on every tool · source and timestamp on every result`));
  console.log('');
}

function printRules(vertical = null) {
  const rules = listRules(vertical);
  console.log('');
  console.log(C.bold(`Automation lane · ${rules.length} rules`));
  for (const v of vertical ? [VERTICALS_BY_ID[vertical]] : VERTICALS) {
    const rs = rules.filter((r) => r.vertical === v.id);
    if (!rs.length) continue;
    console.log('');
    console.log(C.dim(v.name.toUpperCase()));
    for (const r of rs) {
      const kind = r.kind === 'ASK' ? C.red('ASK ') : C.green('AUTO');
      const on = isRuleEnabled(r.id) ? '' : C.red(' [off]');
      const when = (r.schedule_text || '').padEnd(24);
      const state = r.kind === 'ASK' ? C.yellow('asks    ') : r.run ? C.green('runnable') : C.grey('stub    ');
      console.log(`  ${kind} ${r.id.padEnd(22)} ${C.dim(when)} ${state}${on} ${C.dim(r.title.slice(0, 40))}`);
    }
  }
  console.log('');
}

async function main() {
  const seeded = await ensureSeeded();
  if (seeded && !['registry', 'serve'].includes(cmd)) console.log(C.dim('(seeded the demo shop into data/sangati.db)'));

  switch (cmd) {
    case 'seed': {
      const { reseed } = await import('../src/verticals/business/seed.mjs');
      const out = reseed();
      console.log(C.green('reseeded'), JSON.stringify(out));
      break;
    }

    case 'registry':
    case 'tools': {
      if (has('json')) {
        const rows = catalog(VERTICALS);
        console.log(JSON.stringify({ count: rows.length, tools: rows }, null, 2));
        break;
      }
      printRegistry(flag('vertical'));
      if (has('schemas')) {
        for (const v of VERTICALS) for (const t of v.tools) {
          console.log(C.bold(`${v.id}/${t.name}`) + ' ' + scopeColour(t.scope));
          console.log(JSON.stringify(inputJsonSchema(t), null, 2));
        }
      }
      break;
    }

    case 'audit': {
      const n = Number(flag('last', 15));
      const rows = audit.recent(n, flag('vertical'));
      if (has('json')) { console.log(JSON.stringify(rows, null, 2)); break; }
      console.log('');
      console.log(C.bold(`Audit log · last ${rows.length} of ${all('SELECT count(*) AS n FROM audit_log')[0].n} rows · ${audit.jsonlPath}`));
      for (const r of rows) for (const l of audit.lines(r, { width: 110 })) console.log(l);
      console.log('');
      break;
    }

    case 'pending': {
      const rows = approvals.pending(flag('vertical'));
      if (has('json')) { console.log(JSON.stringify(rows, null, 2)); break; }
      console.log('');
      console.log(C.bold(`Waiting on the owner · ${rows.length}`));
      for (const r of rows) {
        console.log(`  ${C.yellow(r.id)}  ${r.tool}  ${r.action}  ->  ${r.recipient}  ${C.dim(`expires ${r.expires_at}`)}`);
        console.log(C.dim(`    "${String(r.words).replace(/\n/g, ' ').slice(0, 100)}"`));
      }
      console.log('');
      break;
    }

    // One call, the way a client would make it, from the terminal. The gate is
    // the same gate: a call that acts stops and prints the id to approve.
    case 'call': {
      const [areaId, toolName] = positional();
      if (!areaId || !toolName) {
        console.error('usage: sangati call <area> <tool> --json \'{"op":"...", ...}\'');
        process.exit(2);
      }
      const vertical = VERTICALS_BY_ID[areaId];
      if (!vertical) { console.error(`No area ${areaId}. Try: ${VERTICALS.map((v) => v.id).join(', ')}`); process.exit(2); }
      const tool = vertical.tools.find((t) => t.name === toolName);
      if (!tool) { console.error(`No tool ${toolName} in ${areaId}. See: sangati registry --vertical ${areaId}`); process.exit(2); }
      let args = {};
      const raw = flag('json', null);
      if (raw && raw !== true) {
        try { args = JSON.parse(raw); } catch (err) { console.error(`--json is not JSON: ${err.message}`); process.exit(2); }
      }
      const { ScopeSet } = await import('../src/shared/scopes.mjs');
      const grants = new ScopeSet([`${areaId}:R`, `${areaId}:A`, `${areaId}:D`]);
      const env = await dispatch({ vertical, tool, args, grants, caller: 'cli' });
      console.log(JSON.stringify(env, null, 2));
      if (env && env.error && env.error.code === 'APPROVAL_REQUIRED' && env.approval) {
        console.error(C.yellow(`\nNothing was done. Approve it with: sangati approve ${env.approval.id}`));
      }
      break;
    }

    case 'approve':
    case 'deny': {
      const id = positional()[0];
      if (!id) { console.error('usage: sangati approve <approval_id>'); process.exit(2); }
      // The terminal is not the page. Anything that leaves the account or moves
      // money needs the owner's own tap on the signed-in account page, and this
      // command must not become the way around that.
      const row = approvals.getApproval(id);
      if (cmd === 'approve' && row && approvals.leavesTheAccount(row)) {
        console.log(C.red('PAGE_REQUIRED'), `${row.tool} (${row.action}) needs the owner's own tap on the signed-in account page, not an approval typed in a terminal. Approval ${id} is still waiting. Nothing ran.`);
        process.exit(1);
      }
      const res = approvals.decide(id, cmd === 'approve' ? 'approved' : 'denied', { by: 'owner', note: flag('note'), via: 'cli' });
      audit.record({
        vertical: res.ok ? res.approval.vertical : null, tool: 'gate_decide', scope: 'A', caller: 'owner',
        decision: res.ok ? (cmd === 'approve' ? 'executed' : 'denied') : 'denied',
        code: res.ok ? null : res.code, approval_id: id,
        summary: res.ok ? `owner ${cmd}d` : res.message, source: 'sangati.gate:gate_approvals (SQLite)',
      });
      if (!res.ok) { console.log(C.red(res.code), res.message); process.exit(1); }
      console.log(C.green(`owner ${cmd}d ${id}`), C.dim(`at ${res.approval.decided_at}`));
      break;
    }

    case 'rules': {
      const sub = positional()[0] || 'list';
      if (sub === 'list') { printRules(flag('vertical')); break; }
      if (sub === 'run') {
        const id = positional()[1];
        if (!id) { console.error('usage: sangati rules run <rule_id> [--dry-run]'); process.exit(2); }
        const res = await runRule(id, { dryRun: has('dry-run') });
        console.log(JSON.stringify(res, null, 2));
        break;
      }
      if (sub === 'run-due') {
        const res = await runDue({ force: has('force') });
        console.log(JSON.stringify(res.length ? res : [{ outcome: 'nothing_due', detail: 'No AUTO rule is due right now. Use --force to run them all.' }], null, 2));
        break;
      }
      if (sub === 'on' || sub === 'off') {
        const id = positional()[1];
        console.log(JSON.stringify(setRuleEnabled(id, sub === 'on')));
        break;
      }
      if (sub === 'runs') {
        console.log(JSON.stringify(recentRuns(Number(flag('last', 20))), null, 2));
        break;
      }
      console.error('usage: sangati rules [list|run <id>|run-due|on <id>|off <id>|runs]');
      process.exit(2);
      break;
    }

    case 'switch': {
      const target = positional()[0];
      const state = positional()[1];
      if (!target || !['on', 'off'].includes(state)) { console.error('usage: sangati switch <vertical>/<tool> on|off'); process.exit(2); }
      const [vertical, tool] = target.split('/');
      const res = audit.setSwitch(vertical, tool, state === 'on', flag('note'));
      console.log(JSON.stringify(res));
      break;
    }

    case 'standing-rule': {
      const sub = positional()[0] || 'list';
      if (sub === 'list') { console.log(JSON.stringify(approvals.listStandingRules(), null, 2)); break; }
      if (sub === 'create') {
        const rule = approvals.createStandingRule({
          vertical: flag('vertical') || 'business',
          action: flag('action'),
          recipient: flag('recipient'),
          limitPaise: flag('limit-paise') ? Number(flag('limit-paise')) : null,
          expiresAt: flag('expires-at'),
          note: flag('note'),
        });
        console.log(JSON.stringify(rule, null, 2));
        break;
      }
      if (sub === 'revoke') { console.log(JSON.stringify(approvals.revokeStandingRule(positional()[1]), null, 2)); break; }
      console.error('usage: sangati standing-rule [list|create|revoke]');
      process.exit(2);
      break;
    }

    case 'upstream': {
      for (const key of Object.keys(UPSTREAMS)) console.log(key.padEnd(10), JSON.stringify(upstreamStatus(key)));
      break;
    }

    case 'docs': {
      const { mkdirSync, writeFileSync } = await import('node:fs');
      mkdirSync('docs', { recursive: true });
      const { totalTools } = await import('../src/shared/verticals.mjs');
      const lines = [`# The ${totalTools()} tools, as declared`, '',
        'Generated from the registry (`sangati docs`), so it cannot drift from the code.', '',
        '`plan` is the status the plan gave the tool on 10 December 2026: usable today, close, or ours to build.',
        '`built` is what this repo actually does: **real** (runs against a real store), **partial** (runs, with a named gap),',
        '**upstream** (proxies Google\'s own MCP server), **stub** (declared, refuses to run, says what blocks it).',
        'Every tool below is real or upstream today: no tool is declared and unbuilt.', ''];
      for (const v of VERTICALS) {
        lines.push(`## ${v.name} · ${v.mcpName} · ${v.tools.length} tools`, '', v.summary, '');
        lines.push('| scope | tool | plan | built | source | what it does / what blocks it |');
        lines.push('|---|---|---|---|---|---|');
        for (const t of v.tools) {
          const src = t.built === 'stub' ? `none yet. planned: ${t.plannedSource || '-'}` : t.source;
          const what = t.built === 'stub' ? `**not built.** ${t.blockedOn}` : t.description;
          lines.push(`| ${t.scope} | \`${t.name}\` | ${t.status} | ${t.built} | ${src.replace(/\|/g, '/')} | ${what.replace(/\|/g, '/')} |`);
        }
        const b = builtCounts(v.id);
        lines.push('', `built: ${b.real} real, ${b.partial} partial, ${b.upstream} upstream, ${b.stub} stub.`, '');
      }
      writeFileSync('docs/tools.md', lines.join('\n'));

      const rl = ['# The 23 automation rules', '',
        'Generated from the registry (`sangati docs`).', '',
        '`AUTO` rules may run on a schedule or a trigger. `ASK` rules never run themselves: they name the thing that always',
        'stops for a yes. `state` is whether this build can run the rule or only declare it.', ''];
      for (const v of VERTICALS) {
        rl.push(`## ${v.name}`, '', '| kind | rule | when | tool | state | what happens |', '|---|---|---|---|---|---|');
        for (const r of listRules(v.id)) {
          const state = r.kind === 'ASK' ? 'asks only' : r.run ? 'runnable' : 'declared only';
          const what = r.kind === 'ASK' ? r.ask_note : (r.run ? r.title : `not built: ${r.notBuilt}`);
          rl.push(`| ${r.kind} | \`${r.id}\` | ${r.schedule_text} | \`${r.tool}\` | ${state} | ${String(what).replace(/\|/g, '/')} |`);
        }
        rl.push('');
      }
      writeFileSync('docs/rules.md', rl.join('\n'));
      console.log(C.green('wrote docs/tools.md and docs/rules.md'));
      break;
    }

    case 'web': {
      const { startWeb } = await import('../src/web/server.mjs');
      const auth = await import('../src/web/auth.mjs');
      if (has('set-password')) {
        const pw = flag('set-password');
        const owner = auth.ownerUser();
        if (!owner) { console.error('No owner login yet. Start the web tool once first.'); process.exit(1); }
        const { hashPassword } = auth;
        const { salt, hash } = hashPassword(String(pw));
        const { run } = await import('../src/shared/db.mjs');
        run('UPDATE auth_users SET password_hash = ?, salt = ? WHERE id = ?', hash, salt, owner.id);
        console.log(C.green(`password changed for ${owner.username}`));
        break;
      }
      const port = Number(flag('port', process.env.SANGATI_WEB_PORT || 7788));
      const started = await startWeb({ port, host: flag('host', process.env.SANGATI_WEB_HOST || '127.0.0.1') });
      if (has('login-link')) {
        console.log(C.bold('open this once to sign in:'));
        console.log(`  ${started.url}/login/link?token=${auth.loginToken()}`);
        console.log(C.dim('the link dies in 10 minutes'));
      }
      break;
    }

    case 'licence': {
      const licence = await import('../src/shared/licence.mjs');
      const auth = await import('../src/web/auth.mjs');
      const owner = auth.ownerUser();
      const account = owner ? owner.id : 'owner';
      const sub = positional()[0] || 'list';
      const area = positional()[1];
      if (sub === 'list') {
        const rows = licence.listFor(account);
        if (!rows.length) {
          console.log(C.dim('no licences on this account. The book runs open, as the demo.'));
          console.log(C.dim(`grant one: sangati licence grant <${licence.AREAS.join('|')}> --renews 2027-01-12`));
          break;
        }
        for (const r of rows) {
          const price = inr(r.price_paise);
          console.log(`${C.bold(r.area.padEnd(9))} ${r.status.padEnd(9)} ${price.padStart(8)}  renews ${r.renews_at || '-'}  ${C.dim(r.id)}`);
        }
        const sum = licence.summary(rows);
        console.log(C.dim(`${sum.areas} area(s) · ${inr(sum.price_paise)} a month` + (sum.past_due ? ` · ${sum.past_due} past due` : '')));
        break;
      }
      if (sub === 'grant') {
        if (!area) { console.error(`usage: sangati licence grant <${licence.AREAS.join('|')}> [--renews YYYY-MM-DD] [--price 99]`); process.exit(2); }
        const renews = flag('renews');
        const price = flag('price');
        // A grant that cannot be proved is not a grant: issue the key with it.
        const out = licence.issue({
          account, area,
          days: Number(flag('days', 365)),
          pricePaise: price && price !== true ? Math.round(Number(price) * 100) : null,
        });
        console.log(C.green(`granted ${area} · ${out.row.id}`) + C.dim(` renews ${out.row.renews_at} · key issued`));
        console.log(out.token);
        break;
      }
      if (sub === 'lapse' || sub === 'cancel') {
        if (!area) { console.error('usage: sangati licence lapse|cancel <area>'); process.exit(2); }
        const row = licence.setStatus(account, area, sub === 'lapse' ? 'past_due' : 'canceled');
        console.log(C.green(`${area} is now ${row.status}`));
        break;
      }
      if (sub === 'revoke') {
        if (!area) { console.error('usage: sangati licence revoke <area>'); process.exit(2); }
        const out = licence.revoke(account, area);
        console.log(C.green(out.removed ? `${area} removed` : `${area} had no licence`));
        break;
      }
      if (sub === 'issue') {
        if (!area) { console.error(`usage: sangati licence issue <${licence.AREAS.join('|')}> [--days 365] [--account id] [--status active]`); process.exit(2); }
        const days = Number(flag('days', 365));
        const acct = flag('account');
        try {
          const out = licence.issue({
            account: acct && acct !== true ? String(acct) : account,
            area, days,
            status: String(flag('status', 'active')),
          });
          console.log(C.green(`issued ${area} \u00b7 expires ${out.payload.exp.slice(0, 10)}`));
          console.log(out.token);
          console.log(C.dim('that token is the buyer key: it goes in SANGATI_LICENCE and nowhere else'));
        } catch (err) { console.error(C.red(err.message)); process.exit(1); }
        break;
      }
      if (sub === 'verify') {
        const token = positional()[1] || flag('token');
        const key = await import('../src/shared/licence-key.mjs');
        const out = key.verifyToken(typeof token === 'string' ? token : '');
        if (out.ok) console.log(C.green('valid') + ' ' + JSON.stringify(out.payload));
        else console.log(C.red('refused') + ' \u00b7 ' + out.reason);
        break;
      }
      if (sub === 'keygen') {
        const fs = await import('node:fs');
        const { generateKeyPairSync } = await import('node:crypto');
        const path = licence.KEY_PATH;
        if (fs.existsSync(path)) { console.log(C.dim(`an issuer key already exists at ${path}`)); break; }
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        fs.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true, mode: 0o700 });
        fs.writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
        const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
        console.log(C.green(`issuer key written to ${path}`) + C.dim(' (mode 600, never printed, never packaged)'));
        console.log('public key for src/shared/licence-key.mjs:');
        console.log(pub);
        break;
      }
      if (sub === 'entry') {
        if (!area) { console.error(`usage: sangati licence entry <${licence.AREAS.join('|')}>`); process.exit(2); }
        const row = licence.rowFor(account, area);
        console.log(licence.entryFor({ area, row }).text);
        break;
      }
      console.error('usage: sangati licence list|grant|issue|verify|keygen|lapse|cancel|revoke|entry [area]');
      process.exit(2);
      break;
    }

    case 'runner': {
      const { createRunner } = await import('../src/runner.mjs');
      const tickSec = Number(flag('tick', 30));
      const atClock = flag('at');
      const now = atClock
        ? () => { const d = new Date(); const [h, m] = String(atClock).split(':').map(Number); d.setHours(h, m, 0, 0); return d; }
        : () => new Date();
      const runner = createRunner({
        vertical: flag('vertical', 'all') === 'all' ? null : flag('vertical'),
        dryRun: !has('live'),
        tickMs: tickSec * 1000,
        now,
        clockNote: atClock ? `clock set to ${atClock} for the demo, the real clock is ${nowIso()}` : null,
      });
      const handle = runner.start();
      if (has('once')) { await runner.tick(); handle.stop(); break; }
      process.on('SIGINT', () => { handle.stop(); process.exit(0); });
      process.on('SIGTERM', () => { handle.stop(); process.exit(0); });
      await new Promise(() => {});
      break;
    }

    case 'import': {
      const { loadMapping, mappingPath, runImport } = await import('../src/connectors/importer.mjs');
      const sourceName = positional()[0] || 'vyapar';
      // The people vertical has its own two files: a contacts CSV and a thread log.
      // Same door as the shop's book, a different set of tables.
      if (sourceName === 'contacts' || sourceName === 'threads') {
        const people = await import('../src/verticals/people/store.mjs');
        const file = flag('file');
        if (!file) { console.error(`usage: sangati import ${sourceName} --file <csv>`); process.exit(2); }
        const out = sourceName === 'contacts' ? people.importContacts({ filePath: file }) : people.importThreads({ filePath: file });
        if (has('json')) { console.log(JSON.stringify(out, null, 2)); break; }
        console.log('');
        console.log(`${C.bold(sourceName)} from ${file}`);
        for (const [k, v] of Object.entries(out)) if (typeof v !== 'object') console.log(`  ${k}: ${v}`);
        console.log(C.dim('  read them back with the people tools: read_contacts, read_birthdays_and_dates, read_who_you_owe_a_reply'));
        break;
      }
      const entity = flag('entity', 'invoices');
      const map = loadMapping(flag('map', mappingPath(sourceName)));
      const mapping = map.entities?.[entity] || map;
      const file = flag('file', sourceName === 'tally' ? 'demo/data/tally-daybook.csv' : 'demo/data/vyapar-export.csv');
      const out = runImport({
        sourceKey: sourceName, sourceLabel: map.label || sourceName, entity, mapping, file,
        mode: has('commit') ? 'commit' : 'dry',
      });
      if (has('json')) { console.log(JSON.stringify(out, null, 2)); break; }
      const head = out.mode === 'commit' ? C.green('committed') : C.yellow('dry run, nothing written');
      console.log('');
      console.log(`${C.bold(`${out.entity} from ${out.source.label}`)}  ${head}`);
      console.log(C.dim(`  file ${out.source.file || '(rows)'} · ${out.rows_read} row(s) read · ${out.sync_at}`));
      console.log(`  would create ${out.would.create} · update ${out.would.update} · unchanged ${out.would.unchanged} · problems ${out.problems.length}`);
      for (const p of out.problems.slice(0, 6)) console.log(`  ${C.red('problem')} row ${p.row}: ${p.reason}`);
      for (const p of out.preview.slice(0, 10)) console.log(`  ${p.action.padEnd(9)} ${p.key}`);
      console.log('');
      if (out.mode !== 'commit') console.log(C.dim('  add --commit to write it'));
      break;
    }

    case 'connectors': {
      const { sources, recentImports } = await import('../src/connectors/importer.mjs');
      if (has('json')) { console.log(JSON.stringify({ sources: sources(), runs: recentImports(10) }, null, 2)); break; }
      const src = sources();
      console.log('');
      console.log(C.bold(`Sources · ${src.length}`));
      for (const s of src) console.log(`  ${s.key.padEnd(18)} ${String(s.kind).padEnd(7)} ${s.last_sync_at ? C.green(`synced ${s.last_sync_at}`) : C.dim('no sync yet')}  ${C.dim(s.label)}`);
      console.log('');
      console.log(C.bold('Recent imports'));
      for (const r of recentImports(8)) {
        const tag = r.mode === 'commit' ? C.green('commit') : C.yellow('dry   ');
        console.log(`  ${tag} ${r.started_at}  ${r.source_key.padEnd(16)} ${r.entity.padEnd(10)} +${r.created} ~${r.updated} =${r.unchanged} !${r.problems}`);
      }
      console.log('');
      break;
    }

    case 'sync': {
      const { loadMapping, mappingPath } = await import('../src/connectors/importer.mjs');
      const { runSheetImport } = await import('../src/connectors/sheets.mjs');
      const sheet = flag('sheet');
      if (!sheet) { console.error('usage: sangati sync --sheet <spreadsheet_id> [--range A1:Z2000] [--entity invoices] [--commit]'); process.exit(2); }
      const map = loadMapping(flag('map', mappingPath('vyapar')));
      const entity = flag('entity', 'invoices');
      const out = await runSheetImport({
        spreadsheetId: sheet, range: flag('range', 'A1:Z2000'), entity,
        mapping: map.entities?.[entity] || map, mode: has('commit') ? 'commit' : 'dry',
      });
      console.log(JSON.stringify(out, null, 2));
      if (!out.ok && out.code) process.exit(1);
      break;
    }

    case 'token': {
      const sub = positional()[0] || 'list';
      const tokens = await import('../src/shared/tokens.mjs');
      if (sub === 'create') {
        const owner = (await import('../src/web/auth.mjs')).ownerUser();
        const out = tokens.createToken({
          userId: owner?.id,
          label: flag('label', 'cli client'),
          scopes: flag('scopes', ''),
          ttlDays: Number(flag('ttl-days', tokens.DEFAULT_TTL_DAYS)),
        });
        if (!out.ok) { console.log(C.red(out.code), out.message); process.exit(1); }
        console.log(C.bold('token for ' + out.label), C.dim(`scopes: ${out.scopes.join(', ')} · expires ${out.expires_at || 'never'}`));
        console.log(out.token);
        console.log(C.dim('shown once. Send it as "Authorization: Bearer <token>" to /mcp/<vertical>.'));
        break;
      }
      if (sub === 'revoke') {
        const out = tokens.revokeToken(positional()[1]);
        console.log(JSON.stringify(out));
        if (!out.ok) process.exit(1);
        break;
      }
      console.log(JSON.stringify(tokens.listTokens(), null, 2));
      break;
    }

    case 'http': {
      const { startHttp } = await import('../src/http/server.mjs');
      const started = await startHttp({ port: Number(flag('port', process.env.SANGATI_HTTP_PORT || 7790)), host: flag('host', '127.0.0.1') });
      console.log(C.bold('MCP over HTTP on ' + started.url));
      console.log(C.dim('  POST /auth/token   {username, password, label, scopes} -> a token, shown once'));
      console.log(C.dim('  POST /mcp/<vertical>   Authorization: Bearer <token>'));
      console.log(C.dim('  GET  /healthz      no token needed'));
      break;
    }

    case 'stats': {
      console.log(JSON.stringify(tableCounts(), null, 2));
      break;
    }

    case 'serve': {
      const v = positional()[0];
      if (!VERTICALS_BY_ID[v]) { console.error(`usage: sangati serve <${VERTICALS.map((x) => x.id).join('|')}>`); process.exit(2); }
      const { serve } = await import('../src/servers/factory.mjs');
      await serve(v, { caller: process.env.SANGATI_CALLER || 'mcp-client' });
      return;
    }

    default: {
      console.log(`
${C.bold('sangati')} · the MCP tree for one small business

${C.bold('servers')}   (each speaks MCP over stdio)
  sangati serve business|finance|time|health|people|everyday
  node src/servers/business.mjs          same thing, one file

${C.bold('look')}
  sangati registry [--vertical business] [--schemas] [--json]
  sangati rules list [--vertical business]
  sangati audit --last 15
  sangati pending
  sangati upstream
  sangati stats

${C.bold('the gate')}
  sangati approve <approval_id> [--note "said yes on the phone"]
  sangati deny <approval_id>
  sangati standing-rule create --action send_whatsapp_message --recipient +91... --expires-at 2027-01-01T00:00:00+05:30

${C.bold('rules and switches')}
  sangati rules run biz-dues-15d [--dry-run]
  sangati rules run-due [--force]
  sangati rules off biz-dues-15d
  sangati switch business/send_whatsapp_message off

${C.bold('the billing tool')}
  sangati web [--port 7788] [--login-link]     the shop's own billing pages\n  sangati licence list                         what this account owns\n  sangati licence grant <area> [--renews YYYY-MM-DD]\n  sangati licence lapse|cancel|revoke <area>   move a licence out of active
  sangati web --set-password <new>             change the owner login

${C.bold('where the books come from')}
  sangati import vyapar [--entity invoices|customers] [--file path] [--commit]
  sangati import tally --map demo/maps/tally.json --file demo/data/tally-daybook.csv [--commit]
  sangati sync --sheet <spreadsheet_id> [--range A1:Z2000] [--commit]   Google Sheets, read only
  sangati connectors                                    what has synced, and when

${C.bold('automation')}
  sangati runner [--tick 30] [--live] [--at 08:00] [--once]   the clock for the AUTO rules (dry run by default)
  sangati rules on|off <rule_id>

${C.bold('over HTTP')}
  sangati http [--port 7790]                   the six servers over HTTP, tokens and scopes
  sangati token create --label laptop --scopes business:R,business:D
  sangati token list | revoke <token_id>

${C.bold('data')}
  sangati seed            reseed the demo shop
`);
    }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
