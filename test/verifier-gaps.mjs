#!/usr/bin/env node
// The three gaps a verifier could not reach from the outside, exercised here so
// they are proven rather than assumed:
//
//  1. NO_FILE_STORE — a deployment with no file store and nowhere to write must
//     refuse a document before the owner is asked for a yes, not after it.
//  2. A bill paid where the shop has a UPI id: the link names the shop's own
//     address and the exact amount, and with no UPI id it refuses instead.
//  3. The command line end to end: a rule runs, the request it makes is listed,
//     the owner approves it there, and the audit log shows it executed.
//
//   node test/verifier-gaps.mjs

import { mkdtempSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-gaps-'));
// A path under a regular file cannot be created, so the scratch directory is
// unwritable exactly as it is on a deployed function's read-only root.
const blocker = join(dir, 'blocker');
writeFileSync(blocker, 'not a directory');

process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
process.env.SANGATI_DOC_DIR = join(blocker, 'documents');
delete process.env.DATABASE_URL;

const { ensureSeeded, withAccount, all, setSetting } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const toolIn = (verticalId, toolName) => {
  const vertical = VERTICALS.find((v) => v.id === verticalId);
  const tool = vertical.tools.find((t) => t.name === toolName);
  if (!tool) throw new Error(`no tool ${verticalId}/${toolName}`);
  return { vertical, tool };
};
const call = async (verticalId, toolName, args) => {
  const { vertical, tool } = toolIn(verticalId, toolName);
  return dispatch({ vertical, tool, args, grants: new ScopeSet([`${verticalId}:R`, `${verticalId}:A`]), caller: 'test' });
};

console.log('\nthe gaps a verifier could not reach');

// 1. no file store, nowhere to write
await withAccount('gaps-file-store', async () => {
  const env = await call('everyday', 'documents', { op: 'make', title: 'Rent receipt', content: 'Rent paid for December.' });
  check('a document on a deployment with nowhere to keep it refuses with NO_FILE_STORE', () => {
    assert(env && env.error, 'the call did not refuse');
    assert(env.error.code === 'NO_FILE_STORE', `expected NO_FILE_STORE, got ${env.error.code}: ${env.error.message}`);
    assert(!env.approval, 'it asked for a yes before refusing');
    const pending = all('SELECT id FROM gate_approvals WHERE status = ?', 'pending');
    assert(pending.length === 0, `it left ${pending.length} approval(s) behind`);
  });
});

// 2. a bill paid where the shop has a UPI id
await withAccount('buyer-test', async () => {
  await ensureSeeded();
  const bills = all('SELECT * FROM fin_bills ORDER BY due_on LIMIT 1');
  assert(bills.length > 0, 'the demo book has no bill to pay');
  const bill = bills[0];
  const paid = await call('everyday', 'bills', { op: 'pay', bill_id: bill.id });
  check('a bill paid where shop_upi is set gives a link in the shop\'s own name and the exact amount', () => {
    assert(!paid.error, `refused: ${paid.error && paid.error.message}`);
    const link = paid.data.link;
    assert(typeof link === 'string' && link.startsWith('upi://pay?'), `no upi link: ${link}`);
    const q = new URLSearchParams(link.split('?')[1]);
    assert(q.get('pa') === 'sharma.general@okhdfcbank', `paid the wrong address: ${q.get('pa')}`);
    assert(q.get('am') === (bill.amount_paise / 100).toFixed(2), `wrong amount: ${q.get('am')} for ${bill.amount_paise}`);
    assert(paid.data.note.includes('does not move money'), 'the answer does not say nobody is paid');
  });
  setSetting('shop_upi', '');
  const noUpi = await call('everyday', 'bills', { op: 'pay', bill_id: bill.id });
  check('with no shop_upi it refuses with NO_UPI_ID instead of an empty link', () => {
    assert(noUpi.error, 'it answered without a UPI id');
    assert(noUpi.error.code === 'NO_UPI_ID', `expected NO_UPI_ID, got ${noUpi.error.code}`);
  });
});

// 3. the command line, end to end
const cli = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'bin/sangati.mjs', ...args], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    NO_COLOR: '1',
    SANGATI_DB: join(dir, 'cli.db'),
    SANGATI_ROOT: dir,
    SANGATI_OUTBOX: join(dir, 'cli-outbox'),
    SANGATI_LOG_DIR: join(dir, 'cli-logs'),
    SANGATI_DOC_DIR: join(dir, 'cli-documents'),
  },
  encoding: 'utf8',
});
const idOf = (r) => (/apr_[a-z0-9]+/.exec(`${r.stdout}${r.stderr}`) || [])[0] || null;
const syllabus = { op: 'add', subject: 'Physics', text: 'Unit 1: Motion. Unit 2: Ohm law.' };

const asked = cli('call', 'education', 'syllabus', '--json', JSON.stringify(syllabus));
const askedId = idOf(asked);
const listed = cli('pending');
const approved = askedId ? cli('approve', askedId) : null;
const done = askedId ? cli('call', 'education', 'syllabus', '--json', JSON.stringify({ ...syllabus, approval_token: askedId })) : null;
const audit = cli('audit', '--last', '6');

check('the command line calls a tool and the request it makes is listed and approved there', () => {
  assert(asked.status === 0, `call exited ${asked.status}: ${asked.stderr.slice(0, 200)}`);
  assert(askedId, `no approval id came back: ${asked.stdout.slice(0, 200)}`);
  assert(/Nothing was done/.test(asked.stderr), 'the call did not say it had done nothing yet');
  assert(new RegExp(askedId).test(`${listed.stdout}${listed.stderr}`), 'the request is not in the pending list');
  assert(approved && approved.status === 0, `approve exited ${approved && approved.status}`);
});
check('the approved call then runs from the command line and the audit log shows it', () => {
  assert(done, 'the call was never repeated');
  assert(done.status === 0, `the second call exited ${done.status}`);
  assert(/"ok": true/.test(done.stdout), `the second call did not run: ${done.stdout.slice(0, 200)}`);
  assert(/syl_/.test(done.stdout), 'no syllabus id came back');
  assert(audit.status === 0, `audit exited ${audit.status}`);
  assert(new RegExp(askedId).test(audit.stdout), 'the audit log does not show the approval');
  assert(/EXECUTED/.test(audit.stdout), 'the audit log does not show the call executed');
});
const pageOnly = cli('call', 'time', 'tasks', '--json', JSON.stringify({ op: 'add', title: 'Ring the plumber' }));
const pageId = idOf(pageOnly);
const refused = pageId ? cli('approve', pageId) : null;
check('a request that leaves the account is refused at the terminal, not approved there', () => {
  assert(pageId, 'no approval id came back for the task');
  assert(refused && refused.status === 1, `approve exited ${refused && refused.status} for a page-required request`);
  assert(/PAGE_REQUIRED/.test(`${refused.stdout}${refused.stderr}`), 'the refusal does not say PAGE_REQUIRED');
  const still = cli('pending');
  assert(new RegExp(pageId).test(`${still.stdout}${still.stderr}`), 'the page-required request was consumed anyway');
});

console.log(`\n${pass} passed, ${fail} failed  (3 gaps read)`);
process.exit(fail ? 1 : 0);
