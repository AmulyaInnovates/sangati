#!/usr/bin/env node
// Sangati, local mode: one stdio MCP server for a person's own machine.
//
// What it is:
//   - all seven areas' tools and the approval gate in one server, spoken over stdio
//     to a local AI client (Claude Desktop, Claude Code, Cursor, anything that
//     speaks MCP);
//   - the book is a SQLite file on this machine, at ~/.sangati/book.db unless
//     SANGATI_BOOK says otherwise. Documents go to ~/.sangati/documents;
//   - no sign-in, no key, no licence call, nothing of ours in the path.
//
// What it never does:
//   - it never reads the hosted book and never writes to it. The hosted database
//     variables are removed from the environment before anything opens a book, so a
//     machine that also has a deployment's .env cannot silently merge the two. A
//     local book and a hosted book are two different books, and moving rows between
//     them is a decision a person makes, not something that happens on start;
//   - it never reaches the internet except through the switch in ./network.mjs.
//
// stdout is the MCP transport. Everything printed for a human goes to stderr.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

// ---- 1. a local book, and only a local book ---------------------------------
const ignored = [];
for (const key of ['SANGATI_DB_URL', 'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'POSTGRES_URL_NON_POOLING']) {
  if (process.env[key]) { ignored.push(key); delete process.env[key]; }
}
const home = process.env.SANGATI_HOME || join(homedir(), '.sangati');
mkdirSync(home, { recursive: true });
process.env.SANGATI_DB = process.env.SANGATI_DB || join(home, 'book.db');
process.env.SANGATI_DOC_DIR = process.env.SANGATI_DOC_DIR || join(home, 'documents');
mkdirSync(process.env.SANGATI_DOC_DIR, { recursive: true });

// ---- 2. the network switch, installed before any tool can reach out ----------
const { installNetwork, beginCall, takeBlocked, describePolicy, policy } = await import('./network.mjs');
const net = installNetwork();

// ---- 3. the server ----------------------------------------------------------
const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
const { VERTICALS, VERTICALS_BY_ID, totalTools } = await import('../src/shared/verticals.mjs');
const { registerVerticalTools, registerGateTools } = await import('../src/shared/registry.mjs');
const { resolveGrants } = await import('../src/shared/scopes.mjs');
const { dbLabel, dbPath, ensureSeeded } = await import('../src/shared/db.mjs');

const ACCOUNT = process.env.SANGATI_LOCAL_ACCOUNT || 'local';
const log = (m) => process.stderr.write(`[sangati-local] ${m}\n`);

const server = new McpServer(
  { name: 'sangati-local', version: '0.1.0' },
  {
    instructions: [
      'Sangati, running on this machine. Your book is a file here; nothing is sent anywhere unless the person turned the network on.',
      'Every tool is marked R (read), D (draft) or A (act). An A tool stops and returns APPROVAL_REQUIRED with the exact words and recipient it is bound to.',
      'Every result carries source and timestamp. A tool that cannot reach its source refuses by name and says what is missing; no tool invents data.',
      describePolicy(policy()),
    ].join(' '),
  },
);

// A tool that reaches the internet and swallows the refusal (a connector with its
// own try/catch) would otherwise tell the person "the service did not answer",
// which is true but useless. This wrapper asks the switch after every call and puts
// the real sentence into the result.
function annotate(result, blocked) {
  const content = Array.isArray(result?.content) ? result.content.map((c) => ({ ...c })) : result?.content;
  if (!Array.isArray(content) || !content.length) return result;
  const first = content[0];
  if (first.type !== 'text' || typeof first.text !== 'string') return result;
  let env;
  try { env = JSON.parse(first.text); } catch { return result; }
  let touched = false;
  if (blocked && env && env.error && typeof env.error === 'object') {
    env.error.code = blocked.code;
    env.error.message = blocked.message;
    env.network = { mode: policy().mode, refused: true };
    touched = true;
  } else if (blocked) {
    env.network = { mode: policy().mode, refused: true, message: blocked.message };
    touched = true;
  }
  // A document made here is a file on this machine, not an upload. The hosted
  // sentence talks about a deployment and a download link; on a person's own
  // laptop the honest sentence is where the file is.
  const doc = env && env.data && (env.data.document || env.data.file || env.data.saved);
  if (doc && typeof doc.note === 'string' && /file store|download link/i.test(doc.note) && doc.stored) {
    doc.path = join(process.env.SANGATI_DOC_DIR, doc.stored);
    doc.note = `Saved on this machine at ${doc.path}. Nothing was uploaded anywhere.`;
    touched = true;
  }
  if (!touched) return result;
  first.text = JSON.stringify(env);
  return { ...result, content };
}

// Every tool is named for its area, exactly as the hosted account connection names
// them (business_invoices, everyday_documents), because two areas each have a tool
// called "documents" and one server cannot hold both names.
function areaProxy(area) {
  return new Proxy(server, {
    get(target, prop, receiver) {
      if (prop === 'registerTool') {
        return (name, config, handler) => target.registerTool(`${area}_${name}`, config, async (...args) => {
          beginCall();
          const out = await handler(...args);
          return annotate(out, takeBlocked());
        });
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

const counts = {};
for (const vertical of VERTICALS) {
  const { grants } = resolveGrants(vertical.id);
  registerVerticalTools({ server: areaProxy(vertical.id), vertical, grants, caller: 'local-ai', account: ACCOUNT, log });
  counts[vertical.id] = vertical.tools.length;
}
const { grants: gateGrants } = resolveGrants('business');
registerGateTools({ server, vertical: VERTICALS_BY_ID.business, grants: gateGrants, caller: 'local-ai', account: ACCOUNT });

const seeded = await ensureSeeded();
if (seeded) log(`first run: put the demo shop into ${dbLabel} so there is something to read`);

log(`local mode · book ${dbPath} · ${totalTools()} tools in ${VERTICALS.length} areas + the gate · ${describePolicy(policy())}`);
if (ignored.length) log(`ignored ${ignored.join(', ')}: this server keeps its book on this machine and never reads or writes a hosted one`);
log('ready on stdio');

await server.connect(new StdioServerTransport());
