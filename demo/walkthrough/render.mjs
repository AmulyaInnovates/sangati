// Renders the walkthrough: the connect box, the tool list the agent gets, and the
// transcript of the real session. Everything on these pages comes from a running
// server: the tool lists are live tools/list results, and the transcript is
// session.json, which session.mjs wrote as the calls happened.
//
//   node demo/walkthrough/render.mjs

import { writeFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const BOOK = resolve(HERE, 'book.db');

const session = JSON.parse(readFileSync(resolve(HERE, 'session.json'), 'utf8'));
const { VERTICALS_BY_ID } = await import('../../src/shared/verticals.mjs');

// ---- the tool lists, live --------------------------------------------------
const SERVERS = [
  ['business', 'Business and entrepreneurship'], ['finance', 'Money and finance'],
  ['time', 'Time and attention'], ['health', 'Health and wellbeing'],
  ['people', 'People and relationships'], ['everyday', 'Everyday life'],
];
const live = [];
for (const [id, label] of SERVERS) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--disable-warning=ExperimentalWarning', resolve(ROOT, `src/servers/${id}.mjs`)],
    env: { ...process.env, SANGATI_DB: BOOK, SANGATI_CALLER: 'walkthrough-render' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'walkthrough-render', version: '1.0.0' }, { capabilities: {} });
  await client.connect(transport);
  const all = (await client.listTools()).tools;
  const gate = all.filter((t) => t.name.startsWith('gate_'));
  const tools = all.filter((t) => !t.name.startsWith('gate_'));
  live.push({ id, label, tools, gate });
  await client.close();
}
const total = live.reduce((n, s) => n + s.tools.length, 0);
const scopeOf = (vertical, name) => (VERTICALS_BY_ID[vertical]?.tools.find((t) => t.name === name)?.scope || '?');

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

const CSS = `
:root{--ink:#1c1a17;--muted:#6f6a60;--line:#e3ddd1;--bg:#faf7f1;--card:#fffdf8;--accent:#1f5d4c;--soft:#f2ede2;--warn:#8a3b1f}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 ui-sans-serif,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:34px 28px 60px}
h1{font-size:30px;letter-spacing:-.01em;margin:0 0 6px}
h2{font-size:19px;margin:34px 0 10px}
h3{font-size:15px;margin:0 0 6px}
p{margin:0 0 10px}
.sub{color:var(--muted);margin:0 0 22px;max-width:74ch}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px}
.pad{padding:16px 18px}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 -1px}
.tabs a{padding:9px 15px;border:1px solid var(--line);border-bottom:none;border-radius:10px 10px 0 0;background:var(--soft);color:var(--muted);text-decoration:none;font-size:14px}
.tabs a.on{background:var(--card);color:var(--ink);font-weight:600}
.panel{border-radius:0 12px 12px 12px}
ol{margin:0;padding-left:20px}ol li{margin:7px 0}
pre{margin:8px 0 0;background:#1d1c19;color:#f6f2e8;padding:12px 14px;border-radius:9px;font-size:12.5px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
.tag{display:inline-block;padding:2px 8px;border-radius:99px;font-size:11.5px;border:1px solid var(--line);background:var(--soft);color:var(--muted)}
.tag.yes{background:#e6f0ea;border-color:#cfe0d6;color:#1f5d4c}
.tag.no{background:#f7e9e2;border-color:#eed6c8;color:#8a3b1f}
table{width:100%;border-collapse:collapse;font-size:14px}
th{text-align:left;font-size:11.5px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);border-bottom:1px solid var(--line);padding:9px 10px}
td{border-bottom:1px solid var(--line);padding:9px 10px;vertical-align:top}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.note{color:var(--muted);font-size:13.5px}
.msg{display:flex;gap:12px;margin:0 0 14px}
.who{flex:0 0 62px;font-size:12px;color:var(--muted);padding-top:8px;text-transform:uppercase;letter-spacing:.05em}
.bubble{flex:1;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 15px}
.bubble.owner{background:#eef3ef;border-color:#d6e2da}
.call{flex:1;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--card)}
.call .head{display:flex;gap:10px;align-items:baseline;padding:9px 14px;background:var(--soft);border-bottom:1px solid var(--line);font-size:13px}
.call .head b{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
.call .body{padding:10px 14px}
.call pre{margin:6px 0 0;font-size:12px;max-height:280px}
.status-ok{color:#1f5d4c}.status-approval_required{color:#8a3b1f}
.k{color:var(--muted)}
.foot{margin-top:34px;border-top:1px solid var(--line);padding-top:14px;color:var(--muted);font-size:12.5px}
`;

const shell = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">${body}</div></body></html>`;

// ---- 1. the connect box ----------------------------------------------------
const CLIENT_TABS = [
  {
    id: 'chatgpt', name: 'ChatGPT',
    verdict: 'Remote only. ChatGPT adds an MCP server by public HTTPS URL, or through OpenAI\'s Secure MCP Tunnel when the server runs on your own machine.',
    steps: [
      'Open Settings, then Plugins (in a workspace: the workspace\'s Plugins settings), and choose Add custom MCP server.',
      'Under Connection, paste a public HTTPS MCP endpoint, or pick Tunnel and choose a Secure MCP Tunnel that points at your machine.',
      'Select Scan tools. ChatGPT reads the tool list, then asks for your yes on the risk warning.',
      'Start a new chat and type @ to pick the plugin, or just ask the question.',
    ],
    config: null,
    note: 'OpenAI\'s own help page answers "Can I connect to a local MCP server?" with "Not directly." A server that only speaks stdio on your laptop needs the tunnel.',
    source: 'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt',
  },
  {
    id: 'claude', name: 'Claude',
    verdict: 'Two ways. Custom connectors on claude.ai, Claude Desktop and mobile are remote HTTPS servers brokered from Anthropic\'s cloud. Claude Desktop can also run a local server from its config file.',
    steps: [
      'Remote: Settings, Connectors, Add custom connector, paste the public HTTPS MCP URL (port 443).',
      'Local: put the server in claude_desktop_config.json under mcpServers. Claude Desktop starts it on your own machine, over stdio.',
      'Restart Claude Desktop, then ask a question. The server\'s tools appear in the tool menu.',
    ],
    config: `{
  "mcpServers": {
    "sangati-business": {
      "command": "node",
      "args": ["/absolute/path/to/sangati-mcp/src/servers/business.mjs"]
    }
  }
}`,
    note: 'Anthropic\'s help page is explicit that a connector\'s connection comes from Anthropic\'s servers, not your device, so a connector cannot reach a server on your laptop. The desktop config file is the local route.',
    source: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
  },
  {
    id: 'cursor', name: 'Cursor',
    verdict: 'Local stdio is first class. Cursor starts the server itself, on your machine, with no tunnel and no public URL.',
    steps: [
      'Open Settings, then MCP, and choose Add new MCP server (or edit ~/.cursor/mcp.json directly).',
      'Pick the stdio type and give the command and arguments.',
      'Save. Cursor lists the server with its tools and a green dot once it connects.',
    ],
    config: `{
  "mcpServers": {
    "sangati-business": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/sangati-mcp/src/servers/business.mjs"]
    }
  }
}`,
    note: 'Cursor\'s MCP reference documents type, command and args for a stdio server, and env for anything the process needs.',
    source: 'https://cursor.com/docs/mcp',
  },
  {
    id: 'vscode', name: 'VS Code',
    verdict: 'Local stdio is supported in Copilot agent mode: add the server with a launch command, or commit it in the workspace file.',
    steps: [
      'Command Palette: MCP: Add Server, then choose Command (stdio) and paste the launch command.',
      'Or add it to .vscode/mcp.json in the workspace, so the whole team gets it with the repo.',
      'Open Copilot Chat in agent mode. The tools are offered to the agent; ask for the work.',
    ],
    config: `{
  "servers": {
    "sangati-business": {
      "type": "stdio",
      "command": "node",
      "args": ["\${workspaceFolder}/src/servers/business.mjs"]
    }
  }
}`,
    note: 'VS Code\'s docs say a local server runs as a process on your machine and that you choose Command (stdio) rather than HTTP for it.',
    source: 'https://code.visualstudio.com/docs/agent-customization/mcp-servers/',
  },
];

const connectBodyFor = (activeTab) => `
<h1>Adding Sangati to your AI agent</h1>
<p class="sub">Sangati is six MCP servers, one per area of a shop owner's life: business, money, time, health, people, everyday.
${total} tools in all, plus the three gate tools on each server. Each server is one Node process that reads and writes the owner's own SQLite book and nothing else.
This page is the connect step, then what the agent actually gets.</p>

<div class="grid">
  <div class="card pad"><h3>What you need</h3><p class="note" style="margin:0">Node 22.13 or newer, the repo on the machine, and the path to <span class="mono">src/servers/&lt;area&gt;.mjs</span>. No account, no key, no cloud.</p></div>
  <div class="card pad"><h3>What the agent gets</h3><p class="note" style="margin:0">${total} tools across six servers, each marked <b>R</b> read, <b>D</b> draft or <b>A</b> act. Every result carries its source and a timestamp.</p></div>
</div>

<h2>Which clients can add a custom MCP</h2>
<table>
  <thead><tr><th>Client</th><th>Adds a custom MCP?</th><th>Local stdio server?</th><th>What it needs</th></tr></thead>
  <tbody>
    <tr><td><b>ChatGPT</b></td><td><span class="tag yes">yes</span></td><td><span class="tag no">no, not directly</span></td><td>A public HTTPS endpoint, or OpenAI's Secure MCP Tunnel to reach a machine</td></tr>
    <tr><td><b>Claude</b> (web, desktop, mobile)</td><td><span class="tag yes">yes</span></td><td><span class="tag yes">yes, via claude_desktop_config.json</span></td><td>Custom connectors want a public HTTPS URL on port 443; the desktop config file runs a local server</td></tr>
    <tr><td><b>Cursor</b></td><td><span class="tag yes">yes</span></td><td><span class="tag yes">yes</span></td><td>The launch command, in mcp.json</td></tr>
    <tr><td><b>VS Code</b> (Copilot agent mode)</td><td><span class="tag yes">yes</span></td><td><span class="tag yes">yes</span></td><td>The launch command, in .vscode/mcp.json</td></tr>
  </tbody>
</table>
<p class="note">Read from each vendor's own documentation on 11 December 2026: OpenAI's help page, Anthropic's custom-connector page, Cursor's MCP reference, VS Code's MCP page. Clients change; check the page before you promise a customer it works.</p>

<h2>The connect step</h2>
<div class="tabs">${CLIENT_TABS.map((t) => `<a href="?tab=${t.id}" class="${t.id === activeTab ? 'on' : ''}">${esc(t.name)}</a>`).join('')}</div>
${CLIENT_TABS.filter((t) => t.id === activeTab).map((t) => `
<div class="card pad panel">
  <h3>${esc(t.name)}</h3>
  <p style="margin:0 0 10px">${esc(t.verdict)}</p>
  <ol>${t.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
  ${t.config ? `<pre>${esc(t.config)}</pre>` : ''}
  <p class="note" style="margin:10px 0 0">${esc(t.note)} <span class="mono" style="font-size:11.5px">${esc(t.source)}</span></p>
</div>`).join('')}

<h2>What it looks like once it is connected</h2>
<div class="card pad">
  <p style="margin:0">The agent sees the six servers as tool sets. On connect it calls <span class="mono">tools/list</span> on each one and gets this back:</p>
  <table style="margin-top:10px">
    <thead><tr><th>Server</th><th>Area</th><th>Tools</th></tr></thead>
    <tbody>${live.map((s) => `<tr><td class="mono">sangati-${esc(s.id)}</td><td>${esc(s.label)}</td><td>${s.tools.length} <span class="k">+ ${s.gate.length} gate</span></td></tr>`).join('')}
      <tr><td></td><td><b>all six</b></td><td><b>${total}</b> <span class="k">+ ${live.reduce((n, s) => n + s.gate.length, 0)} gate</span></td></tr></tbody>
  </table>
</div>

<h2>The boundary, said plainly</h2>
<div class="card pad">
  <p style="margin:0 0 8px">Everything runs on the owner's own book, on their machine. Nothing is sent to a Sangati server, because there isn't one.</p>
  <p style="margin:0 0 8px">The outside services are optional leaves. Without a key they refuse with <span class="mono">NOT_CONFIGURED</span> and name the key they need. Nothing is paid for and nothing is faked.</p>
  <p style="margin:0">Nothing sends, shares or pays without the owner's yes: an <b>A</b> tool stops with <span class="mono">APPROVAL_REQUIRED</span>, bound to the exact words and recipient, and writes only after that yes.</p>
</div>
<div class="foot">Sangati MCP · the tool counts on this page are live <span class="mono">tools/list</span> results from the six servers, read when this page was rendered.</div>`;

// One file per tab, so a screenshot is a real page and not a query the static file
// cannot answer.
for (const tab of CLIENT_TABS) {
  writeFileSync(resolve(HERE, `connect-${tab.id}.html`), shell(`Connect Sangati · ${tab.name}`, connectBodyFor(tab.id)));
}
writeFileSync(resolve(HERE, 'connect.html'), shell('Connect Sangati to your agent', connectBodyFor('chatgpt')));

// ---- 2. the tool list ------------------------------------------------------
const toolsBody = `
<h1>What the agent sees on connect</h1>
<p class="sub">This is the real <span class="mono">tools/list</span> answer from the six servers, grouped by area: ${total} tools, live from the servers.
Every tool is marked <b>R</b> (read), <b>D</b> (draft) or <b>A</b> (act, needs a yes). The description is the one the model reads.</p>
${live.map((s) => `
<h2>${esc(s.label)} <span class="tag">sangati-${esc(s.id)}</span> <span class="tag">${s.tools.length} tools</span></h2>
<div class="card">
  <table>
    <thead><tr><th style="width:34px">#</th><th style="width:250px">Tool</th><th>What the model reads</th></tr></thead>
    <tbody>${s.tools.map((t, i) => {
      const d = String(t.description || '');
      const scope = scopeOf(s.id, t.name);
      return `<tr><td class="mono k">${i + 1}</td><td class="mono">${esc(t.name)} <span class="tag ${scope === 'A' ? 'no' : scope === 'D' ? '' : 'yes'}">${esc(scope)}</span></td><td>${esc(d.length > 190 ? `${d.slice(0, 190)}…` : d)}</td></tr>`;
    }).join('')}</tbody>
  </table>
</div>
<p class="note">Plus three gate tools on every server: <span class="mono">gate_pending_approvals</span>, <span class="mono">gate_decide</span>, <span class="mono">gate_standing_rules</span>. They are the owner's console, not something the model is asked to use; a tool that acts returns the approval request itself.</p>`).join('')}
<div class="foot">Read from the running servers at render time. Counts: ${live.map((s) => `${s.id} ${s.tools.length}`).join(' · ')} · total ${total} tools, plus three gate tools per server.</div>`;

writeFileSync(resolve(HERE, 'tools.html'), shell('What the agent sees', toolsBody));

// ---- 3. the transcript -----------------------------------------------------
const steps = session.log;
function renderStep(step) {
  if (step.kind === 'say') {
    const owner = step.who === 'owner';
    return `<div class="msg"><div class="who">${owner ? 'Owner' : 'Agent'}</div><div class="bubble ${owner ? 'owner' : ''}">${esc(step.text)}</div></div>`;
  }
  if (step.kind === 'call') {
    const status = step.error ? 'error' : (step.body?.status || '?');
    const args = Object.keys(step.args || {}).length ? JSON.stringify(step.args, null, 2) : '{}';
    const out = step.error ? JSON.stringify(step.error, null, 2) : JSON.stringify(step.body?.data ?? step.body, null, 2);
    return `<div class="msg"><div class="who">Tool</div><div class="call">
      <div class="head"><b>${esc(step.tool)}</b> <span class="tag">${esc(step.vertical)}</span> <span class="status-${esc(status)}">${esc(status)}</span> <span class="k">${step.ms} ms</span></div>
      <div class="body"><div class="k" style="font-size:12px">the agent sent</div><pre>${esc(args)}</pre>
      <div class="k" style="font-size:12px;margin-top:8px">the server answered</div><pre>${esc(out.length > 1400 ? `${out.slice(0, 1400)}\n…` : out)}</pre></div>
    </div></div>`;
  }
  return '';
}

const healthStart = steps.findIndex((x) => x.kind === 'tools' && x.vertical === 'health');
const businessSteps = steps.slice(0, healthStart);
const healthSteps = steps.slice(healthStart);
const START_SUB = 'A shop owner who has just signed up: their shop is Verma Kirana Store, and the book holds no customers, no stock and no invoices. Everything below is added inside this session.';
const PART_A_SUB = 'A shop owner who has just signed up: their shop is Verma Kirana Store, and the book holds no customers, no stock and no invoices. Everything on this page is added inside this session.';
const PART_B_SUB = 'The same session, continued on the same book: part 1 added the customer and the stock line through the server, so this page starts with a customer who exists and a shelf that has been counted.';
const sessionBodyFor = (list, part = null, sub = START_SUB) => `
<h1>A first session, on a fresh book${part ? ` <span class="tag">${esc(part)}</span>` : ''}</h1>
<p class="sub">${esc(sub)}
The MCP server is running over stdio and the client is the official MCP SDK, the same one Cursor and Claude Desktop use.
Every tool call and every result below is recorded as it happened. ${list.filter((s) => s.kind === 'call').length} tool calls, ${list.filter((s) => s.kind === 'say' && s.who === 'owner').length} messages from the owner.</p>
${list.map(renderStep).join('')}
<div class="foot">Book: ${esc(session.book)}${part ? ' · at the end of the whole session' : ''} · ${session.counts.invoices} invoice, ${session.counts.records} health record, ${session.counts.audit_rows} audit rows, ${session.counts.approvals} approvals.
The owner's messages are the prompts; the agent's replies were written from the results above, with no language model in this script, so every number in them is the server's.</div>`;

// The business half is long: split it where the invoice starts, so each page is
// one readable capture rather than one very tall strip.
const invoiceAt = businessSteps.findIndex((x) => x.kind === 'say' && x.who === 'owner' && /took 2 bags/.test(x.text));
const businessA = invoiceAt > 0 ? businessSteps.slice(0, invoiceAt) : businessSteps;
const businessB = invoiceAt > 0 ? businessSteps.slice(invoiceAt) : [];

writeFileSync(resolve(HERE, 'session.html'), shell('A first session', sessionBodyFor(steps)));
writeFileSync(resolve(HERE, 'session-business-a.html'), shell('A first session · business, part 1', sessionBodyFor(businessA, 'part 1: the empty book, a customer, a stock line', PART_A_SUB)));
writeFileSync(resolve(HERE, 'session-business-b.html'), shell('A first session · business, part 2', sessionBodyFor(businessB, 'part 2: the first invoice, and the book after it', PART_B_SUB)));
writeFileSync(resolve(HERE, 'session-business.html'), shell('A first session · business', sessionBodyFor(businessSteps)));
writeFileSync(resolve(HERE, 'session-health.html'), shell('A first session · health', sessionBodyFor(healthSteps)));

// ---- 4. the transcript file ------------------------------------------------
const md = [];
md.push('# A first session on the Sangati MCP, recorded');
md.push('');
md.push(`Recorded ${session.generated_at} by demo/walkthrough/session.mjs. Book: \`${session.book}\` (a fresh database: the shop's own name and nothing else; every customer, stock line and invoice below is written in this session).`);
md.push('');
md.push(`The client is the official MCP SDK over stdio, the same client Cursor and Claude Desktop use. Server: \`src/servers/business.mjs\`, then \`src/servers/health.mjs\`. Every request and every response below was written down as it happened; nothing here was typed in afterwards.`);
md.push('');
md.push('The owner\'s lines are the prompts. The agent\'s lines were written from the results above them; there is no language model in the recording script, so the wording is ours and every number in it is the server\'s.');
md.push('');
md.push('## What the agent got on connect');
md.push('');
for (const step of session.log.filter((x) => x.kind === 'tools')) {
  const gate = step.tools.filter((t) => t.name.startsWith('gate_')).length;
  md.push(`- \`sangati-${step.vertical}\`: ${step.count - gate} tools, plus ${gate} gate tools (\`${step.tools.filter((t) => t.name.startsWith('gate_')).map((t) => t.name).join('\`, \`')}\`)`);
}
md.push('');
md.push('## The session');
md.push('');
for (const step of session.log) {
  if (step.kind === 'say') {
    md.push(`**${step.who === 'owner' ? 'Owner' : 'Agent'}:** ${step.text}`);
    md.push('');
  } else if (step.kind === 'call') {
    const status = step.error ? 'error' : step.body?.status;
    md.push(`<details><summary><code>${step.tool}</code> · ${step.vertical} · ${status} · ${step.ms} ms</summary>`);
    md.push('');
    md.push('Arguments the agent sent:');
    md.push('');
    md.push('```json');
    md.push(JSON.stringify(step.args, null, 2));
    md.push('```');
    md.push('');
    md.push('Answer from the server:');
    md.push('');
    md.push('```json');
    md.push(JSON.stringify(step.error ? { error: step.error } : (step.body?.data ?? step.body), null, 2).slice(0, 3000));
    md.push('```');
    md.push('');
    md.push('</details>');
    md.push('');
  }
}
md.push('## What the book holds at the end');
md.push('');
for (const [k, v] of Object.entries(session.counts)) md.push(`- ${k.replace(/_/g, ' ')}: ${v}`);
md.push('');
md.push('## The boundary');
md.push('');
md.push('- Everything above ran on this machine, against `demo/walkthrough/book.db`. There is no Sangati server to send anything to.');
md.push('- Every write stopped at the gate first (`APPROVAL_REQUIRED`, bound to the exact words and recipient) and was written only after the owner\'s yes: the customer, the stock line, the invoice and the health record.');
md.push('- The external leaves (Google, Resend, Notion or Airtable, Zapier) are not used here; without a key each refuses with `NOT_CONFIGURED` and names the key.');
md.push('- The health record was filed unencrypted because `SANGATI_HEALTH_KEY` is not set, and the tool said so in its own answer.');
md.push('- The customer, the stock line and the invoice were each added through the MCP server itself (`add_customer`, `add_stock_line`, `create_invoice_in_billing`), on a book that started with no customers at all. Nothing in this session was typed into a page by hand.');
writeFileSync(resolve(HERE, 'transcript.md'), `${md.join('\n')}\n`);

console.log(`connect.html, tools.html, session.html written · ${total} tools across ${live.length} servers`);
