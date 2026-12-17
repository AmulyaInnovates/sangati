// A tiny MCP client for the video stories: it spawns one vertical's server over
// stdio, speaks the wire protocol, and hands back the envelope each tool returned.
// Nothing here is scripted: every number a video shows comes out of one of these calls.

import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translate } from '../legacy-names.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function freshBook(name) {
  const dir = resolve(ROOT, 'demo/video/books');
  mkdirSync(dir, { recursive: true });
  const book = resolve(dir, `${name}.db`);
  for (const f of [book, `${book}-wal`, `${book}-shm`]) rmSync(f, { force: true });
  return book;
}

export async function seedBook(book) {
  process.env.SANGATI_DB = book;
  process.env.SANGATI_OUTBOX = resolve(ROOT, 'demo/video/outbox');
  process.env.SANGATI_LOG_DIR = resolve(ROOT, 'demo/video/logs');
  process.env.SANGATI_HEALTH_DIR = resolve(ROOT, 'demo/video/health');
  mkdirSync(process.env.SANGATI_OUTBOX, { recursive: true });
  mkdirSync(process.env.SANGATI_LOG_DIR, { recursive: true });
  const db = await import('../../src/shared/db.mjs');
  await db.ensureSeeded();
  return db;
}

export class Session {
  constructor(vertical, book) {
    this.vertical = vertical;
    this.book = book;
    this.waiting = new Map();
    this.nextId = 1;
    this.buffer = '';
    this.env = {
      ...process.env,
      SANGATI_DB: book,
      SANGATI_OUTBOX: resolve(ROOT, 'demo/video/outbox'),
      SANGATI_LOG_DIR: resolve(ROOT, 'demo/video/logs'),
      SANGATI_HEALTH_DIR: resolve(ROOT, 'demo/video/health'),
      SANGATI_SCOPES: `${vertical}:R,${vertical}:D,${vertical}:A`,
      NODE_OPTIONS: '--disable-warning=ExperimentalWarning',
      NO_COLOR: '1',
    };
  }

  async start() {
    this.child = spawn(process.execPath, [`src/servers/${this.vertical}.mjs`], {
      cwd: ROOT, env: this.env, stdio: ['pipe', 'pipe', 'inherit'],
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let at;
      while ((at = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && this.waiting.has(msg.id)) {
          this.waiting.get(msg.id)(msg);
          this.waiting.delete(msg.id);
        }
      }
    });
    await this.send('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'sangati-video', version: '1.0.0' },
    });
    this.notify('notifications/initialized');
    return this;
  }

  send(method, params) {
    const msg = { jsonrpc: '2.0', id: this.nextId++, method, ...(params ? { params } : {}) };
    this.child.stdin.write(`${JSON.stringify(msg)}\n`);
    return new Promise((res, rej) => {
      this.waiting.set(msg.id, res);
      setTimeout(() => { if (this.waiting.has(msg.id)) { this.waiting.delete(msg.id); rej(new Error(`timeout ${method}`)); } }, 20000);
    });
  }

  notify(method, params) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) })}\n`);
  }

  // Call a tool and hand back the envelope, decoded.
  async call(name, args = {}) {
    // The stories were written when each op was its own tool. One place says what
    // an old name means now: demo/legacy-names.mjs.
    const t = translate(name, args);
    if (t.vertical && t.vertical !== this.vertical) throw new Error(`story for ${this.vertical} called ${name}, which is now ${t.vertical}.${t.tool}`);
    const msg = await this.send('tools/call', { name: t.tool, arguments: t.args });
    const text = msg.result?.content?.[0]?.text;
    if (!text) throw new Error(`${name} returned no text: ${JSON.stringify(msg).slice(0, 300)}`);
    const envelope = JSON.parse(text);
    if (envelope.status === 'error') {
      throw new Error(`${name} failed: ${envelope.error?.code} ${envelope.error?.message}`);
    }
    return envelope;
  }

  // The owner's yes from the CLI. Kept because a story sometimes has to show the
  // refusal: anything that leaves the book cannot be approved this way any more.
  approve(id) {
    const out = execFileSync(process.execPath, ['bin/sangati.mjs', 'approve', id], { cwd: ROOT, env: this.env, encoding: 'utf8' });
    return out.trim();
  }

  // The owner's yes on the account page. The page's own route calls exactly this
  // function with via 'page', so a story that shows the card and this tap is
  // showing the real path, not a shortcut around it.
  async approveOnPage(id, words = 'yes, go ahead') {
    const approvals = await import('../../src/shared/approval.mjs');
    const res = approvals.decide(id, 'approved', { by: 'owner', via: 'page', words });
    if (!res.ok) throw new Error(`page approve refused: ${res.code} ${res.message}`);
    return res.approval;
  }

  async close() {
    this.child.stdin.end();
    await new Promise((r) => setTimeout(r, 150));
    this.child.kill();
  }
}

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
