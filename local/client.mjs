#!/usr/bin/env node
// A real MCP client, the same kind a desktop AI uses: it spawns the local server as
// a child process, speaks MCP over the child's stdin/stdout, lists the tools, makes
// a real read, and makes a real document.
//
//   node local/client.mjs            (uses ./server.mjs beside it)
//   node local/client.mjs --server /path/to/server.mjs
//
// It prints what came back, so a run is evidence rather than a claim.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, statSync, readFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const serverPath = arg('server', join(here, 'server.mjs'));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['--disable-warning=ExperimentalWarning', serverPath],
  env: { ...process.env },
  stderr: 'pipe',
});
transport.stderr?.on('data', (d) => process.stderr.write(`[server] ${d}`));

const client = new Client({ name: 'sangati-local-check', version: '1.0.0' }, { capabilities: {} });
await client.connect(transport);

const call = async (name, args) => {
  const res = await client.callTool({ name, arguments: args });
  const text = res?.content?.find((c) => c.type === 'text')?.text ?? JSON.stringify(res);
  try { return JSON.parse(text); } catch { return { raw: text }; }
};

// 1. the tool list, as a client sees it
const list = await client.listTools();
const names = list.tools.map((t) => t.name);
console.log(`1. tools/list: ${names.length} tools`);
console.log(`   first five: ${names.slice(0, 5).join(', ')}`);

// 2. a real read out of the local book
const read = await call('business_invoices', { op: 'unpaid' });
const items = read?.data?.items || [];
console.log(`2. business_invoices unpaid: ${read.status} · ${items.length} invoices · source: ${read.source}`);
if (items[0]) console.log(`   first: ${JSON.stringify(items[0]).slice(0, 200)}`);

// 3. a real document, made through the same tool a person's AI would call
const made = await call('everyday_documents', {
  op: 'make',
  title: 'Local mode check',
  blocks: [
    { type: 'heading', text: 'Made on this machine' },
    { type: 'paragraph', text: 'This document was made by the local Sangati server over stdio, with no sign-in, no key and no call to any server of ours.' },
  ],
});
const doc = made?.data?.document || {};
console.log(`3. everyday_documents make: ${made.status} · ${doc.name || '(no name)'} · ${doc.byte_size || 0} bytes`);
const path = doc.path || doc.file || null;
if (path && existsSync(path)) {
  const head = readFileSync(path).subarray(0, 5).toString('latin1');
  console.log(`   file on disk: ${path} · ${statSync(path).size} bytes · starts ${JSON.stringify(head)}`);
} else if (path) {
  console.log(`   file path reported but missing: ${path}`);
} else {
  console.log(`   document says: ${doc.note || Object.keys(doc).join(', ')}`);
}

// 4. the switch, as the person's AI would see it: a tool that needs the internet
const net = await call('time_connect', { op: 'fetch_page', url: 'https://example.com/', max_chars: 300 });
console.log(`4. time_connect op fetch_page (needs the internet): ${net.status}`);
if (net?.error) console.log(`   ${net.error.code}: ${net.error.message}`);
else if (!net?.status) console.log(`   raw: ${JSON.stringify(net).slice(0, 700)}`);
if (net?.data?.text) console.log(`   read: ${String(net.data.text).replace(/\s+/g, ' ').slice(0, 120)}`);
if (net?.network) console.log(`   network: ${net.network.mode}${net.network.refused ? ' · refused' : ''}`);

// 5. a tool that never needs the internet, right after the refusal
const local = await call('business_stock', { op: 'check' });
const stock = local?.data?.items || [];
console.log(`5. business_stock check (local only): ${local.status} · ${stock.length} items`);

await client.close();
console.log('done');
