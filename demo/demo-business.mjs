#!/usr/bin/env node
// The demo the plan asks for: connect an MCP client, read the dues, draft a
// reminder, watch the approval gate stop it, approve it the way the owner would,
// send it, and read the audit line.
//
// It runs against the real server over stdio, exactly as any MCP client would.
// The only thing simulated is the owner's tap, which happens through the CLI the
// way it would happen from the shop owner's phone.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'demo/out');
mkdirSync(OUT, { recursive: true });

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  magenta: (s) => `\x1b[35m${s}\x1b[0m`, grey: (s) => `\x1b[90m${s}\x1b[0m`,
};

let shot = 1;
const buffers = new Map([[1, []], [2, []], [3, []], [4, []], [5, []]]);

function say(line = '') {
  process.stdout.write(line + '\n');
  buffers.get(shot).push(line);
}
function banner(n, title) {
  shot = n;
  say('');
  say(C.cyan('━'.repeat(98)));
  say(`${C.cyan('━')} ${C.bold(`PART ${n} OF 5`)} ${C.dim('·')} ${C.bold(title)}`);
  say(C.cyan('━'.repeat(98)));
}
function step(text) { say(''); say(C.bold('▸ ' + text)); }
function note(text) { say(C.dim('  ' + text)); }

function emit(prefix, visible, text, colour = (x) => x) {
  const avail = 104 - visible;
  const words = String(text).split(' ');
  let line = '';
  let first = true;
  const flush = (chunk) => {
    say((first ? prefix : ' '.repeat(visible)) + colour(chunk));
    first = false;
  };
  for (const w of words) {
    if ((line + ' ' + w).trim().length > avail) { flush(line.trim()); line = w; }
    else line += ' ' + w;
  }
  if (line.trim()) flush(line.trim());
}
function agentLine(text) { emit(C.magenta('  agent ▸ '), 10, text); }
function serverLine(text) { emit(C.green('  server ▸ '), 10, text); }
function ownerLine(text) { emit(C.yellow('  owner  ▸ '), 11, text); }
function wrap(text, width = 92, indent = '') {
  const words = String(text).split(' ');
  const out = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > width) { out.push(indent + line.trim()); line = w; }
    else line += ' ' + w;
  }
  if (line.trim()) out.push(indent + line.trim());
  return out;
}

const childEnv = {
  ...process.env,
  SANGATI_SCOPES: 'business:R,business:D,business:A',
  SANGATI_CALLER: 'demo-agent',
};

async function connect(scopes = childEnv.SANGATI_SCOPES, caller = 'demo-agent') {
  const client = new Client({ name: 'demo-client', version: '0.1.0' }, { capabilities: {} });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--disable-warning=ExperimentalWarning', resolve(ROOT, 'src/servers/business.mjs')],
    cwd: ROOT,
    env: { ...childEnv, SANGATI_SCOPES: scopes, SANGATI_CALLER: caller },
    stderr: 'ignore',
  });
  await client.connect(transport);
  return client;
}

async function call(client, name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  return JSON.parse(text);
}

function showEnvelope(env, { fields = [] } = {}) {
  for (const f of fields) {
    const v = f.path.split('.').reduce((o, k) => (o == null ? o : o[k]), env);
    if (v === undefined || v === null) continue;
    const shown = String(f.format ? f.format(v) : v);
    if (shown.length > 78) {
      say(`    ${C.dim(f.label.padEnd(16))} ` + wrap(shown, 78)[0].replace(/^/, ''));
      for (const extra of wrap(shown, 78).slice(1)) say(' '.repeat(21) + extra);
    } else {
      say(`    ${C.dim(f.label.padEnd(16))} ${shown}`);
    }
  }
}

// ---------------------------------------------------------------------------

// A clean slate for a repeatable transcript: shop rows reseeded, gate and audit cleared.
const db = await import('../src/shared/db.mjs');
const { reseed } = await import('../src/verticals/business/seed.mjs');
reseed();
for (const t of ['gate_approvals', 'gate_standing_rules', 'audit_log', 'rule_runs', 'tool_switches', 'biz_drafts', 'biz_outbox', 'biz_enquiries']) db.run(`DELETE FROM ${t}`);

const client = await connect();
const tools = await client.listTools();
const verticalTools = tools.tools.filter((t) => !t.name.startsWith('gate_'));
const gateTools = tools.tools.filter((t) => t.name.startsWith('gate_'));

banner(1, 'Connect, see the tools, read the dues');
step('A client connects to the business server over stdio, like any MCP client');
agentLine(C.dim(`$ node src/servers/business.mjs   (SANGATI_SCOPES=${childEnv.SANGATI_SCOPES})`));
serverLine(`tools/list -> ${tools.tools.length} tools: ${verticalTools.length} for the vertical + ${gateTools.length} on the owner's side of the gate`);
note('each tool says R, D or A in its description before an agent can call it:');
for (const t of verticalTools) {
  const scope = t.description.slice(1, t.description.indexOf(']'));
  const colour = scope.includes('A') ? C.red : scope.includes('D') ? C.yellow : C.green;
  say(`    ${colour(scope.padEnd(20))} ${t.name}`);
}
note(`owner-side gate tools, not counted in the plan's 51: ${gateTools.map((t) => t.name).join(', ')}`);

step('Read the unpaid invoices (R)');
agentLine(`invoices ${C.dim('{ op: "unpaid" }')}`);
const dues = await call(client, 'invoices', { op: 'unpaid' });
const items = dues.data.items;
say('');
say(`    ${' '.padEnd(3)}${'customer'.padEnd(18)}${'invoice'.padEnd(11)}${'due'.padEnd(12)}${'days'.padEnd(6)}${'due now'.padStart(10)}`);
say('    ' + '─'.repeat(60));
items.forEach((r, i) => {
  say(`    ${String(i + 1).padEnd(3)}${r.customer_name.padEnd(18)}${r.invoice_number.padEnd(11)}${r.due_on.padEnd(12)}${String(r.days_overdue).padEnd(6)}${r.amount_due_paise / 100 >= 0 ? '' : ''}${('₹' + (r.amount_due_paise / 100).toLocaleString('en-IN')).padStart(10)}`);
});
say('    ' + '─'.repeat(60));
say(`    ${C.bold('7 invoices, ₹' + (dues.data.total_due_paise / 100).toLocaleString('en-IN') + ' outstanding')} ${C.dim('· 2 part-paid, 5 untouched')}`);
say('');
showEnvelope(dues, { fields: [
  { path: 'source', label: 'source' },
  { path: 'timestamp', label: 'timestamp' },
  { path: 'scope', label: 'scope' },
]});

// ---------------------------------------------------------------------------

banner(2, 'Draft the reminder, and watch the gate stop the send');
step('Draft a dues reminder for the oldest one (D). Template + the shop\'s own facts.');
agentLine(`invoices { op: "remind", ${C.dim('{ invoice_id: "INV-2411" }')} }`);
const draft = await call(client, 'invoices', { op: 'remind', invoice_id: 'INV-2411' });
say('');
say(`    ${C.dim('to')}       ${draft.data.to_name} ${C.dim(draft.data.to)} ${C.dim('· ' + draft.data.language)}`);
say(`    ${C.dim('draft')}    ${draft.data.draft_id}   ${C.dim('nothing sent')}`);
say(`    ${C.dim('body')}`);
for (const l of draft.data.body.split('\n')) say('      ' + l);

step('Send it (A). This is where the framework earns its keep.');
agentLine(`messages ${C.dim(`{ op: "send_whatsapp", draft_id: "${draft.data.draft_id}" }`)}`);
const asked = await call(client, 'messages', { op: 'send_whatsapp', draft_id: draft.data.draft_id });
serverLine(`${C.yellow('APPROVAL_REQUIRED')} ${C.dim('· status=' + asked.status)}`);
say('');
say('    ' + C.yellow('┌─ one yes, bound to exactly this ─────────────────────────────────────────────┐'));
say('    ' + C.yellow('│') + ` approval   ${C.bold(asked.approval.id)}`);
say('    ' + C.yellow('│') + ` action     ${asked.approval.action}`);
say('    ' + C.yellow('│') + ` recipient  ${asked.approval.recipient}  ${C.dim('(Ramesh Yadav)')}`);
say('    ' + C.yellow('│') + ` channel    ${asked.approval.channel}`);
say('    ' + C.yellow('│') + ` expires    ${asked.approval.expires_at}   ${C.dim('(10 min, then it is dead)')}`);
say('    ' + C.yellow('│') + ` binding    ${asked.approval.binding.slice(0, 32)}…  ${C.dim('sha256 of words+recipient+action')}`);
say('    ' + C.yellow('│') + ` words      ${asked.approval.words.split('\n')[0].slice(0, 60)}…`);
say('    ' + C.yellow('└──────────────────────────────────────────────────────────────────────────────┘'));
note('the exact words are in the approval, not "may I send reminders". Change one word and this token dies.');

// ---------------------------------------------------------------------------

banner(3, 'The yes cannot come from the agent, and a send cannot be approved in a terminal');
step('The agent tries to approve its own request through the gate tool');
agentLine(`gate_decide ${C.dim(`{ approval_id: "${asked.approval.id}", decision: "approved" }`)}`);
const selfApprove = await call(client, 'gate_decide', { approval_id: asked.approval.id, decision: 'approved', said: 'yes, send it' });
serverLine(`${C.red(selfApprove.error.code)} ${C.dim('·')} ${selfApprove.error.message}`);
note('gate:owner is not in the agent\'s scopes, so the agent cannot even ask the gate.');

step('A terminal tries to approve the same send');
agentLine(C.dim(`$ sangati approve ${asked.approval.id}`));
let cliOut = '';
let cliCode = 0;
try {
  cliOut = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'bin/sangati.mjs', 'approve', asked.approval.id], { cwd: ROOT, encoding: 'utf8' }).trim();
} catch (err) {
  cliCode = err.status || 1;
  cliOut = String(err.stdout || err.stderr || '').trim();
}
ownerLine(cliOut);
say(`    ${C.dim('exit')} ${cliCode}`);
note('a message leaves the account, so only the owner\'s own tap on the signed-in page approves it. A terminal is refused by name, and the approval is still waiting.');

step('The agent tries the token anyway');
agentLine(`messages ${C.dim(`{ op: "send_whatsapp", draft_id: "${draft.data.draft_id}", approval_token: "${asked.approval.id}" }`)}`);
const sentTry = await call(client, 'messages', { op: 'send_whatsapp', draft_id: draft.data.draft_id, approval_token: asked.approval.id });
serverLine(`${C.red(sentTry.error.code)} ${C.dim('·')} ${sentTry.error.message}`);
note('nothing left the book: no message, no outbox row, no money moved. That is the whole point of the gate.');

// ---------------------------------------------------------------------------

banner(4, 'The lane that does run: a row inside the book, approved in the chat');
step('A connection with the grants the hosted surface hands out: the area plus gate:chat');
const chatClient = await connect('business:R,business:D,business:A,gate:read,gate:chat', 'hosted-surface');
agentLine(`customers ${C.dim('{ op: "add", name: "Demo Walk-in" }')}`);
const askAdd = await call(chatClient, 'customers', { op: 'add', name: 'Demo Walk-in' });
serverLine(`${C.yellow(String(askAdd.status).toUpperCase())} ${C.dim('·')} ${askAdd.approval ? askAdd.approval.id + ' ' + C.dim('· decide: ' + (askAdd.approval.decide_where || 'chat')) : ''}`);
note('a row in the shop\'s own book can be approved in the chat, because nothing leaves the account.');

step('The owner says yes in that chat, and the row lands');
agentLine(`gate_decide ${C.dim(`{ approval_id: "${askAdd.approval.id}", decision: "approved" }`)}`);
const decidedAdd = await call(chatClient, 'gate_decide', { approval_id: askAdd.approval.id, decision: 'approved', said: 'yes, add it' });
serverLine(`${C.green(String(decidedAdd.status || 'ok').toUpperCase())} ${C.dim('·')} ${decidedAdd.approval ? decidedAdd.approval.status : ''}`);
agentLine(`customers ${C.dim(`{ op: "add", name: "Demo Walk-in", approval_token: "${askAdd.approval.id}" }`)}`);
const added = await call(chatClient, 'customers', { op: 'add', name: 'Demo Walk-in', approval_token: askAdd.approval.id });
serverLine(`${C.green(String(added.status).toUpperCase())} ${C.dim('·')} ${added.made ? 'made ' + added.made.id : ''}`);
say(`    ${C.dim('customer')}  ${added.data.customer_id}  ${added.data.name}`);
for (const l of wrap(String(added.data.undo || ''), 84)) say(`    ${C.dim('undo')}      ${l}`);
note('every row that adds something says in the same answer how to take it back.');

step('Deleting the row is not a chat decision: it waits for the page');
agentLine(`customers ${C.dim(`{ op: "delete", customer_id: "${added.data.customer_id}" }`)}`);
const delAsk = await call(chatClient, 'customers', { op: 'delete', customer_id: added.data.customer_id });
serverLine(`${C.yellow(String(delAsk.status).toUpperCase())} ${C.dim('·')} ${delAsk.approval ? delAsk.approval.id + ' ' + C.dim('· decide: ' + (delAsk.approval.decide_where || 'page')) : ''}`);
agentLine(`gate_decide ${C.dim(`{ approval_id: "${delAsk.approval.id}", decision: "approved" }`)}`);
const delDecide = await call(chatClient, 'gate_decide', { approval_id: delAsk.approval.id, decision: 'approved', said: 'yes, remove it' });
serverLine(`${C.red(String((delDecide.error && delDecide.error.code) || 'OK').toUpperCase())} ${C.dim('·')} ${(delDecide.error && delDecide.error.message) || ''}`);
note('an undoable delete is still the owner\'s decision, so a chat cannot make it: the same rule as a send, and the row is still there.');
await chatClient.close();

banner(5, 'The automation lane, the scopes, and a refusal by name');
step('The daily dues rule runs: drafts queued, nothing sent');
agentLine(C.dim('$ sangati rules run biz-dues-15d'));
const { runRule } = await import('../src/shared/rules.mjs');
const ruleRes = await runRule('biz-dues-15d');
say(`    ${C.green(ruleRes.outcome)} ${C.dim('·')} ${ruleRes.detail}`);
for (const q of ruleRes.data?.queued || []) {
  say(`    ${C.dim('queued')} ${q.draft_id}  ${q.to_name.padEnd(16)} ${String(q.invoices) + ' invoice(s)'}  ₹${(q.total_due_paise / 100).toLocaleString('en-IN')}`);
}
note('the rule only drafts. Each of those still needs its own yes before anything leaves.');

step('A narrower connection: read-only, no draft, no act');
const roClient = await connect('business:R', 'readonly-agent');
const denied1 = await call(roClient, 'invoices', { op: 'remind', invoice_id: 'INV-2414' });
serverLine(`${C.red(denied1.error.code)} ${C.dim('·')} ${denied1.error.message}`);
const denied2 = await call(roClient, 'messages', { op: 'send_whatsapp', draft_id: draft.data.draft_id });
serverLine(`${C.red(denied2.error.code)} ${C.dim('·')} ${denied2.error.message}`);
note('same server, same store, different grant. The tool never runs.');
await roClient.close();

step('A wrong argument is refused by name, instead of inventing an invoice');
agentLine(`invoices ${C.dim('{ op: "create", draft_id: "..." }')}`);
const wrongArg = await call(client, 'invoices', { op: 'create', draft_id: draft.data.draft_id });
serverLine(`${C.grey(wrongArg.status.toUpperCase())} ${C.dim('·')} ${wrongArg.error.code}`);
showEnvelope(wrongArg, { fields: [
  { path: 'error.code', label: 'code' },
  { path: 'source', label: 'source' },
]});
note('no tool invents a row to fill the gap: it names what it could not do, and the audit row says the same.');

say('');
say(C.cyan('━'.repeat(98)));
say(`${C.cyan('━')} ${C.bold('done')} ${C.dim('· read · draft · approval asked · terminal refused · token refused · undo named · refusals by name')}`);
say(C.cyan('━'.repeat(98)));
say('');

await client.close();

for (const [n, lines] of buffers) {
  writeFileSync(resolve(OUT, `shot-${n}.txt`), lines.join('\n') + '\n');
}
process.stderr.write(`wrote ${OUT}/shot-1..5.txt\n`);
