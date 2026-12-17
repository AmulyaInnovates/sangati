#!/usr/bin/env node
// The whole business vertical, end to end, on a database that did not exist five
// seconds ago. One command: bash demo/run-demo.sh
//
// Every step is a real call through the same registry an MCP client uses, so the
// gate, the audit log and the scopes are all exercised exactly as they will be in
// the demo. Nothing here is a mock.

import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { translate } = await import('./legacy-names.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { loadMapping, mappingPath, runImport } = await import('../src/connectors/importer.mjs');
const { createRunner } = await import('../src/runner.mjs');
const store = await import('../src/verticals/business/store.mjs');

const V = VERTICALS_BY_ID.business;
const G = new ScopeSet(['business:R', 'business:D', 'business:A']);
// The script was written when each op was its own tool. demo/legacy-names.mjs says
// what an old name means now, in one place, so the mapping can be checked against
// the catalogue instead of being scattered through the calls.
const call = (n, args = {}) => {
  const t = translate(n, args);
  const vertical = t.vertical ? VERTICALS_BY_ID[t.vertical] : V;
  return dispatch({ vertical, tool: vertical.tools.find((x) => x.name === t.tool), args: t.args, grants: G, caller: 'demo' });
};

let step = 0;
const head = (t) => { step += 1; console.log(`\n\x1b[1m${String(step).padStart(2, '0')}  ${t}\x1b[0m`); };
const say = (s) => console.log(`    ${s}`);
const ok = (s) => console.log(`    \x1b[32m${s}\x1b[0m`);
const warn = (s) => console.log(`    \x1b[33m${s}\x1b[0m`);

console.log('\x1b[1mSangati · the business vertical, end to end\x1b[0m');
console.log(`database: ${process.env.SANGATI_DB}`);
console.log(`outbox:   ${process.env.SANGATI_OUTBOX}`);

head('A shop with its own book, seeded fresh');
await ensureSeeded();
const totals = store.shopTotals();
say(`${store.customers().length} customers, ${all('SELECT * FROM biz_invoices').length} invoices, ${store.stockRows().length} stock lines`);
ok(`outstanding ${totals.outstanding_display ?? `Rs ${(totals.outstanding_paise / 100).toFixed(2)}`}`);

head('The shop\'s existing books come in from Vyapar: a dry run first');
const map = loadMapping(mappingPath('vyapar'));
const dry = runImport({ sourceKey: 'vyapar', sourceLabel: 'Vyapar export', entity: 'invoices', mapping: map.entities.invoices, file: resolve('demo/data/vyapar-export.csv'), mode: 'dry' });
say(`read ${dry.rows_read} rows: would create ${dry.would.create}, update ${dry.would.update}, unchanged ${dry.would.unchanged}`);
for (const p of dry.problems) warn(`problem, row ${p.row}: ${p.reason}`);
ok(`nothing written: the book still has ${all('SELECT * FROM biz_invoices').length} invoices`);

head('Then the commit, and the party list so the missing customer exists');
runImport({ sourceKey: 'vyapar-parties', sourceLabel: 'Vyapar party list', entity: 'customers', mapping: map.entities.customers, file: resolve('demo/data/vyapar-parties.csv'), mode: 'commit' });
const commit = runImport({ sourceKey: 'vyapar', sourceLabel: 'Vyapar export', entity: 'invoices', mapping: map.entities.invoices, file: resolve('demo/data/vyapar-export.csv'), mode: 'commit' });
say(`committed: ${commit.would.create} created, ${commit.would.update} updated, ${commit.problems.length} problem(s)`);
const again = runImport({ sourceKey: 'vyapar', sourceLabel: 'Vyapar export', entity: 'invoices', mapping: map.entities.invoices, file: resolve('demo/data/vyapar-export.csv'), mode: 'commit' });
ok(`synced the same file again: ${again.would.create} created, ${again.would.update} updated (idempotent)`);

head('The runner owns the clock: the dues rule fires with nobody calling it');
const runner = createRunner({ now: () => new Date('2026-12-11T08:00:00+05:30'), dryRun: false, log: (l) => say(l) });
await runner.tick();
const drafts = store.pendingDrafts(10);
ok(`${drafts.length} reminder draft(s) written by the rule, 0 sent`);

head('A read says where the book came from');
const unpaid = await call('read_unpaid_invoices', { min_days_overdue: 15 });
say(unpaid.sync.note);
ok(`${unpaid.data.count} invoices open, ${unpaid.data.total_due_display} due`);

head('A WhatsApp send: the gate asks, and a script cannot answer it');
const waDraft = drafts[0];
const askWa = await call('send_whatsapp_message', { draft_id: waDraft.id });
say(`the gate stopped it: "${askWa.approval.words.split('\n')[0].slice(0, 70)}..." to ${askWa.approval.recipient}`);
say(`decide where: ${askWa.approval.decide_where || 'page'} - a message leaves the account, so only the owner's own tap on the signed-in page answers it`);
const waTry = await call('send_whatsapp_message', { draft_id: waDraft.id, approval_token: askWa.approval.id });
ok(`the token on its own is refused: ${waTry.error.code} - nothing left the book`);

head('The same gate for email, through Resend when there is a key');
const emailDraft = await call('draft_email', { to: 'anjali@example.com', purpose: 'dues_reminder', invoice_id: waDraft.invoice_id || unpaid.data.items[0].invoice_number });
say(`drafted: "${emailDraft.data.subject}" (transport ${emailDraft.data.transport})`);
const askMail = await call('send_email', { draft_id: emailDraft.data.draft_id });
say(`the gate stopped it, bound to ${askMail.approval.recipient}, decided on the page`);
const mailTry = await call('send_email', { draft_id: emailDraft.data.draft_id, approval_token: askMail.approval.id });
ok(`refused the same way: ${mailTry.error.code} - nothing sent`);

head('A form, filled from the answers on hand');
const fill = await call('fill_form', {
  form_name: 'Diwali workshop sign-up',
  fields: [
    { key: 'full_name', label: 'Full name', type: 'text', required: true },
    { key: 'phone', label: 'Phone', type: 'phone', required: true },
    { key: 'email', label: 'Email', type: 'email', required: true },
    { key: 'batch', label: 'Batch', type: 'choice', required: true, choices: ['morning', 'evening'] },
  ],
  answers: { full_name: 'Meena Kumari', phone: '919000000099', batch: 'evening' },
});
say(`filled ${Object.keys(fill.data.filled).length} of 4 fields; missing: ${fill.data.missing.map((m) => m.label).join(', ') || 'none'}`);
say(fill.data.text_to_submit.split('\n').slice(0, 5).join(' | '));
ok('nothing submitted');

head('A registration, with consent, behind the same gate');
const askReg = await call('register_person', {
  event: 'Diwali workshop', person_name: fill.data.filled.full_name, phone: fill.data.filled.phone,
  form_name: 'Diwali workshop sign-up', answers: fill.data.filled, consent: true,
});
say(`the gate stopped it: ${askReg.approval.words}`);
const regTry = await call('register_person', {
  event: 'Diwali workshop', person_name: fill.data.filled.full_name, phone: fill.data.filled.phone,
  form_name: 'Diwali workshop sign-up', answers: fill.data.filled, consent: true, approval_token: askReg.approval.id,
});
ok(`a registration reaches a person, so the token alone is refused: ${regTry.error.code}`);

head('A payment link, and the ceiling on money');
const link = await call('payment_link', { invoice_id: unpaid.data.items[0].invoice_number });
say(`${link.data.provider} link for ${link.data.amount_display}`);
ok(link.data.url);

head('The other domains, on the same book');
const finV = VERTICALS_BY_ID.finance;
const callFin = (n, args = {}) => { const t = translate(n, args); return dispatch({ vertical: finV, tool: finV.tools.find((x) => x.name === t.tool), args: t.args, grants: new ScopeSet(['finance:R', 'finance:D', 'finance:A']), caller: 'demo' }); };
const imported = await callFin('track_expenses_and_subscriptions', { op: 'import', statement_path: resolve('demo/data/statement-sample.csv') });
ok(`${imported.data.imported} statement line(s) imported, ${imported.data.skipped} already there`);
const subs = await callFin('track_expenses_and_subscriptions', { op: 'subscriptions' });
ok(`${subs.data.subscriptions.length} subscription(s) found: ${subs.data.subscriptions.slice(0, 3).map((x) => x.counterparty).join(', ')}`);
const forecast = await callFin('forecast_cash_flow', { months_back: 3, months_ahead: 3 });
say(`next month projected at ${forecast.data.forecast[0].expected_net_display} from ${forecast.data.basis.months_used.join(', ')}`);
say(forecast.data.assumptions[1]);

const evdV = VERTICALS_BY_ID.everyday;
const callEvd = (n, args = {}) => { const t = translate(n, args); return dispatch({ vertical: evdV, tool: evdV.tools.find((x) => x.name === t.tool), args: t.args, grants: new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A']), caller: 'demo' }); };
const bill = await callEvd('read_bill', { source: 'file', path: resolve('demo/data/bill-sample.txt') });
ok(`bill read from a file: ${bill.data.vendor}, ${bill.data.amount_display}, due ${bill.data.due_on}`);
// Filing a document is a write inside the owner's own book, so it does not ask.
// What it does do is say how to take it back, which is the line printed here.
const filed = await callEvd('file_document', { file_path: resolve('demo/data/rent-agreement.txt'), title: 'Shop rent agreement', kind: 'agreement', expires_on: '2027-11-30', tags: 'rent, shop' });
ok(`filed "${filed.data.document.title}" with ${String(filed.data.document.sha256).slice(0, 12)}...`);
if (filed.data.undo) say(filed.data.undo);
const indexed = await callEvd('index_documents', { op: 'all' });
ok(`indexed ${indexed.data.indexed} document(s); ${indexed.data.no_file} record(s) have no file to read`);
const found = await callEvd('index_documents', { op: 'search', query: 'renewal clause' });
say(`searching the words inside the files for "renewal clause": ${found.data.count} match(es)`);


head('What the demo left behind');
const counts = {
  audit_rows: all('SELECT count(*) AS n FROM audit_log')[0].n,
  rule_runs: all('SELECT count(*) AS n FROM rule_runs')[0].n,
  imports: all('SELECT count(*) AS n FROM conn_runs')[0].n,
  outbox_rows: all('SELECT * FROM biz_outbox').length,
  registrations: all('SELECT * FROM biz_registrations').length,
  approvals_decided: all("SELECT count(*) AS n FROM gate_approvals WHERE status != 'pending'")[0].n,
};
for (const [k, v] of Object.entries(counts)) say(`${k.padEnd(18)} ${v}`);
ok(`outbox files in ${process.env.SANGATI_OUTBOX}`);
console.log('\n\x1b[1mDone. Every step above is a real call through the registry.\x1b[0m\n');
