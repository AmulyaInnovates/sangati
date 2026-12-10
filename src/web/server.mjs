// The shop's billing tool: plain node:http, server-rendered pages, one SQLite
// file. No framework, no build step, no client-side router. It reads and writes
// through src/verticals/business/store.mjs, which is the same module the MCP
// business tools call, so the page and the tool can never drift apart.
//
// It is a local tool for one person: bind to 127.0.0.1 unless told otherwise.

import { createServer } from 'node:http';
import { ensureSeeded, setting } from '../shared/db.mjs';
import * as store from '../verticals/business/store.mjs';
import { shop as shopInfo } from '../verticals/business/seed.mjs';
import { inr } from '../shared/format.mjs';
import { daysBetween } from '../shared/time.mjs';
import * as auth from './auth.mjs';
import * as views from './views.mjs';
import { isRuleEnabled, listRules, recentRuns, runRule, setRuleEnabled } from '../shared/rules.mjs';
import * as approvals from '../shared/approval.mjs';
import { ScopeSet } from '../shared/scopes.mjs';
import { VERTICALS_BY_ID } from '../shared/verticals.mjs';
import { dispatch } from '../shared/registry.mjs';
import { lastRunByRule, runnerLogTail } from '../runner.mjs';
import { loadMapping, mappingPath, recentImports, runImport, sources } from '../connectors/importer.mjs';
import { readdirSync } from 'node:fs';

const MAX_BODY = 1_000_000;

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Body too large.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

function send(res, status, body, headers = {}) {
  const buf = Buffer.from(body);
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store', ...headers });
  res.end(buf);
}
function redirect(res, to, headers = {}) {
  res.writeHead(303, { location: to, ...headers });
  res.end();
}

function flashFrom(url) {
  const ok = url.searchParams.get('ok');
  const err = url.searchParams.get('err');
  if (err) return { text: err, err: true };
  if (ok) return { text: ok };
  return null;
}
const q = (s) => encodeURIComponent(String(s));

function customerRows() {
  return store.customers().map((c) => {
    const ledger = store.customerLedger(c.id);
    const open = ledger.invoices.filter((i) => i.amount_paise - i.paid_paise > 0);
    return {
      ...c,
      outstanding_paise: open.reduce((s, i) => s + (i.amount_paise - i.paid_paise), 0),
      open_invoices: open.length,
    };
  });
}

export function createWebApp() {
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const cookies = parseCookies(req.headers.cookie);
    const shop = shopInfo();
    const session = auth.sessionFromCookie(cookies[auth.COOKIE]);
    const flash = flashFrom(url);

    // ---- open routes ------------------------------------------------------
    if (path === '/healthz') return send(res, 200, 'ok');

    if (path === '/login' && req.method === 'GET') {
      return send(res, 200, views.loginPage({ shop }));
    }
    if (path === '/login' && req.method === 'POST') {
      const form = await readBody(req);
      const user = auth.verifyLogin(form.get('username'), form.get('password'));
      if (!user) return send(res, 401, views.loginPage({ shop, error: 'That username and password do not match.' }));
      const s = auth.createSession(user.id);
      return redirect(res, '/dashboard', { 'set-cookie': `${auth.COOKIE}=${s.cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${auth.SESSION_TTL_MIN * 60}` });
    }
    if (path === '/login/link' && req.method === 'GET') {
      if (!auth.checkLoginToken(url.searchParams.get('token'))) return send(res, 403, views.loginPage({ shop, error: 'That sign-in link is not valid or has expired.' }));
      const owner = auth.ownerUser();
      const s = auth.createSession(owner.id);
      return redirect(res, '/dashboard', { 'set-cookie': `${auth.COOKIE}=${s.cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${auth.SESSION_TTL_MIN * 60}` });
    }

    // ---- everything below needs the session ------------------------------
    if (!session) return redirect(res, '/login');
    const user = { name: session.user.display_name, csrf: session.session.csrf, id: session.user.id };
    const page = { shop, user };

    if (path === '/' ) return redirect(res, '/dashboard');
    if (path === '/logout' && req.method === 'POST') {
      auth.destroySession(session.session.id);
      return redirect(res, '/login', { 'set-cookie': `${auth.COOKIE}=; Path=/; HttpOnly; Max-Age=0` });
    }

    const form = (req.method === 'POST') ? await readBody(req) : null;
    if (form && form.get('_csrf') !== user.csrf) return send(res, 403, views.layout({ ...page, title: 'Nope', body: '<h1>That form had no valid token.</h1><p class="sub">Reload the page and try again.</p>' }));

    // ---- dashboard -------------------------------------------------------
    if (path === '/dashboard') {
      const overdue = store.unpaidInvoices({ minDaysOverdue: 15 });
      return send(res, 200, views.dashboard({
        ...page, flash,
        totals: store.shopTotals(),
        overdue,
        payments: store.recentPayments(6),
        lowStock: store.stockRows({ belowReorderOnly: true }),
        enquiries: store.enquiries(5),
      }));
    }

    // ---- invoices --------------------------------------------------------
    if (path === '/invoices' && req.method === 'GET') {
      const status = url.searchParams.get('status') || 'open';
      return send(res, 200, views.invoicesPage({ ...page, flash, status, invoices: store.allInvoices({ status }) }));
    }
    if (path === '/invoices/new') {
      return send(res, 200, views.newInvoicePage({ ...page, flash, customers: store.customers() }));
    }
    if (path === '/invoices' && req.method === 'POST') {
      const lines = [];
      for (let n = 1; n <= 8; n += 1) {
        const d = form.get(`description_${n}`);
        if (!d || !String(d).trim()) continue;
        lines.push({
          description: d,
          qty: Number(form.get(`qty_${n}`) || 0),
          unit_price_paise: Math.round(Number(form.get(`price_${n}`) || 0) * 100),
        });
      }
      try {
        const dueDays = Number(form.get('due_days') || 14);
        const out = store.createInvoice({
          customerId: form.get('customer_id'),
          lines,
          note: form.get('note') || null,
          dueOn: new Date(Date.now() + dueDays * 86_400_000).toISOString().slice(0, 10),
          createdBy: 'web',
        });
        return redirect(res, `/invoices/${out.invoice.number}?ok=${q(`Invoice ${out.invoice.number} created for ${inr(out.invoice.amount_paise)}.`)}`);
      } catch (err) {
        return redirect(res, `/invoices/new?err=${q(err.message)}`);
      }
    }
    const invMatch = /^\/invoices\/([^/]+)$/.exec(path);
    if (invMatch && req.method === 'GET') {
      const inv = store.invoiceById(decodeURIComponent(invMatch[1]));
      if (!inv) return send(res, 404, views.layout({ ...page, title: 'Not found', body: '<h1>No such invoice</h1>' }));
      return send(res, 200, views.invoicePage({
        ...page, flash, invoice: { ...inv, customer_name: inv.customer_name },
        lines: store.invoiceLines(inv.id),
        payments: store.customerLedger(inv.customer_id).payments.filter((p) => p.invoice_id === inv.id),
      }));
    }
    const payMatch = /^\/invoices\/([^/]+)\/payments$/.exec(path);
    if (payMatch && req.method === 'POST') {
      try {
        const amount = Math.round(Number(form.get('amount')) * 100);
        const out = store.recordPayment({
          invoiceId: decodeURIComponent(payMatch[1]),
          amountPaise: amount,
          mode: form.get('mode') || 'cash',
          paidOn: form.get('paid_on') || null,
        });
        return redirect(res, `/invoices/${out.invoice.number}?ok=${q(`${inr(amount)} recorded. Invoice is now ${out.status.replace('_', ' ')}.`)}`);
      } catch (err) {
        return redirect(res, `/invoices/${payMatch[1]}?err=${q(err.message)}`);
      }
    }

    // ---- customers -------------------------------------------------------
    if (path === '/customers' && req.method === 'GET') {
      return send(res, 200, views.customersPage({ ...page, flash, rows: customerRows() }));
    }
    if (path === '/customers' && req.method === 'POST') {
      try {
        const c = store.addCustomer({
          name: form.get('name'), phone: form.get('phone') || null,
          language: form.get('language') || 'en', kind: form.get('kind') || 'regular',
          notes: form.get('notes') || null,
        });
        return redirect(res, `/customers/${c.id}?ok=${q(`${c.name} added.`)}`);
      } catch (err) {
        return redirect(res, `/customers?err=${q(err.message)}`);
      }
    }
    const custMatch = /^\/customers\/([^/]+)$/.exec(path);
    if (custMatch && req.method === 'GET') {
      const c = store.customerById(decodeURIComponent(custMatch[1]));
      if (!c) return send(res, 404, views.layout({ ...page, title: 'Not found', body: '<h1>No such customer</h1>' }));
      const ledger = store.customerLedger(c.id);
      return send(res, 200, views.customerPage({
        ...page, flash, customer: c, invoices: ledger.invoices, payments: ledger.payments, drafts: ledger.drafts,
      }));
    }

    // ---- stock -----------------------------------------------------------
    if (path === '/stock' && req.method === 'GET') {
      return send(res, 200, views.stockPage({ ...page, flash, rows: store.stockRows() }));
    }
    if (path === '/stock' && req.method === 'POST') {
      try {
        store.addStockLine({
          sku: form.get('sku'), name: form.get('name'), unit: form.get('unit') || 'piece',
          qty: Number(form.get('qty') || 0), reorderPoint: Number(form.get('reorder_point') || 0),
          costPaise: Math.round(Number(form.get('cost') || 0) * 100),
        });
        return redirect(res, `/stock?ok=${q('Stock line added.')}`);
      } catch (err) {
        return redirect(res, `/stock?err=${q(err.message)}`);
      }
    }
    const qtyMatch = /^\/stock\/([^/]+)\/qty$/.exec(path);
    if (qtyMatch && req.method === 'POST') {
      try {
        const row = store.setStockQty({ sku: decodeURIComponent(qtyMatch[1]), qty: Number(form.get('qty')) });
        return redirect(res, `/stock?ok=${q(`${row.name} set to ${row.qty} ${row.unit || ''}.`)}`);
      } catch (err) {
        return redirect(res, `/stock?err=${q(err.message)}`);
      }
    }

    // ---- suppliers -------------------------------------------------------
    if (path === '/suppliers' && req.method === 'GET') {
      return send(res, 200, views.suppliersPage({ ...page, flash, suppliers: store.suppliers(), rates: store.supplierRates() }));
    }
    if (path === '/suppliers' && req.method === 'POST') {
      try {
        store.addSupplier({ name: form.get('name'), phone: form.get('phone') || null, notes: form.get('notes') || null });
        return redirect(res, `/suppliers?ok=${q('Supplier added.')}`);
      } catch (err) {
        return redirect(res, `/suppliers?err=${q(err.message)}`);
      }
    }
    if (path === '/suppliers/rates' && req.method === 'POST') {
      try {
        const r = store.setSupplierRate({
          supplierId: form.get('supplier_id'), sku: form.get('sku'),
          ratePaise: Math.round(Number(form.get('rate')) * 100), quotedOn: form.get('quoted_on') || null,
        });
        return redirect(res, `/suppliers?ok=${q(`Rate for ${r.sku} saved at ${inr(r.rate_paise)}.`)}`);
      } catch (err) {
        return redirect(res, `/suppliers?err=${q(err.message)}`);
      }
    }

    // ---- messages --------------------------------------------------------
    if (path === '/messages') {
      return send(res, 200, views.messagesPage({
        ...page, flash, drafts: store.pendingDrafts(20),
        fills: store.formFills(6), regs: store.registrations(6),
        outbox: store.outboxRows(25), enquiries: store.enquiries(10), purchaseOrders: store.purchaseOrders(10),
      }));
    }
    // The owner's tap on a draft. It goes through the same gate an agent meets:
    // the tool stops with APPROVAL_REQUIRED, the owner's click is the approval,
    // then the tool is called again with that approval id. Nothing bypasses it.
    if (path === '/messages/send' && req.method === 'POST') {
      const draftId = form.get('draft_id');
      const biz = VERTICALS_BY_ID.business;
      const tool = biz.tools.find((t) => t.name === 'send_whatsapp_message');
      const grants = new ScopeSet(['business:R', 'business:D', 'business:A']);
      const asked = await dispatch({ vertical: biz, tool, args: { draft_id: draftId }, grants, caller: 'owner-web' });
      if (asked.status !== 'approval_required') {
        return redirect(res, `/messages?err=${q(asked.error?.message || 'The draft could not be sent.')}`);
      }
      approvals.decide(asked.approval.id, 'approved', { by: user.name, note: 'approved in the billing tool' });
      const sent = await dispatch({ vertical: biz, tool, args: { draft_id: draftId, approval_token: asked.approval.id }, grants, caller: 'owner-web' });
      if (sent.status !== 'ok') return redirect(res, `/messages?err=${q(sent.error?.message || 'The send failed.')}`);
      return redirect(res, `/messages?ok=${q(`Sent to the outbox. ${sent.data?.transport_note || 'Nothing left this machine.'}`)}`);
    }

    // ---- connectors ------------------------------------------------------
    if (path === '/connectors' && req.method === 'GET') {
      const runs = recentImports(10);
      let lastRun = null;
      if (runs[0]?.detail_json) { try { lastRun = JSON.parse(runs[0].detail_json); } catch { lastRun = null; } }
      const files = readdirSync('demo/data').filter((f) => /\.(csv|xlsx)$/i.test(f))
        .sort((a, b) => (b.includes('vyapar-export') ? 1 : 0) - (a.includes('vyapar-export') ? 1 : 0) || a.localeCompare(b))
        .map((f) => `demo/data/${f}`);
      return send(res, 200, views.connectorsPage({
        ...page, flash, sources: sources(), runs, lastRun, files,
        entities: ['invoices', 'customers', 'payments', 'stock', 'suppliers'],
      }));
    }
    if (path === '/connectors/run' && req.method === 'POST') {
      const mapName = form.get('mapping') || 'vyapar';
      const entity = form.get('entity') || 'invoices';
      const map = loadMapping(mappingPath(mapName));
      const mode = form.get('mode') === 'commit' ? 'commit' : 'dry';
      try {
        const out = runImport({
          sourceKey: mapName, sourceLabel: map.label || mapName, entity,
          mapping: map.entities?.[entity] || map, file: form.get('file'), mode,
        });
        const summary = `${mode === 'commit' ? 'Committed' : 'Dry run'}: ${out.rows_read} row(s) read, ${out.would.create} to create, ${out.would.update} to update, ${out.would.unchanged} unchanged, ${out.problems.length} problem(s).`;
        return redirect(res, `/connectors?ok=${q(summary)}`);
      } catch (err) {
        return redirect(res, `/connectors?err=${q(err.message)}`);
      }
    }

    // ---- automation ------------------------------------------------------
    if (path === '/automation' && req.method === 'GET') {
      const last = lastRunByRule();
      const log = runnerLogTail(16);
      const rules = listRules('business').filter((r) => r.kind === 'AUTO').map((r) => ({
        id: r.id, title: r.title, schedule_text: r.schedule_text, tool: r.tool, on_clock: Boolean(r.schedule),
        enabled: isRuleEnabled(r.id), last: last.get(r.id) || null,
      }));
      const runnerSeen = log.length ? log[log.length - 1].ts : null;
      const lastStart = [...log].reverse().find((l) => l.kind === 'start');
      const liveSeen = lastStart ? String(lastStart.line).includes('LIVE') : false;
      return send(res, 200, views.automationPage({
        ...page, flash, rules, runs: recentRuns(12), log,
        mode: liveSeen ? 'live (rules act)' : 'dry run (rules write nothing)',
        runnerSeen,
      }));
    }
    if (path === '/automation/toggle' && req.method === 'POST') {
      const id = form.get('rule_id');
      const on = form.get('enabled') === '1';
      setRuleEnabled(id, on);
      return redirect(res, `/automation?ok=${q(`${id} switched ${on ? 'on' : 'off'}.`)}`);
    }
    if (path === '/automation/run' && req.method === 'POST') {
      const live = form.get('mode') === 'live';
      const due = listRules('business').filter((r) => r.kind === 'AUTO' && r.schedule && isRuleEnabled(r.id));
      const done = [];
      for (const rule of due) {
        if (!live) {
          const { recordDryRun } = await import('../shared/rules.mjs');
          recordDryRun(rule.id, `Run by hand from the billing tool as a dry run: would call ${rule.tool}.`);
          done.push(`${rule.id}: dry run`);
        } else {
          const res = await runRule(rule.id);
          done.push(`${rule.id}: ${res.outcome}`);
        }
      }
      return redirect(res, `/automation?ok=${q(done.length ? done.join(' · ') : 'No rule is due right now.')}`);
    }

    return send(res, 404, views.layout({ ...page, title: 'Not found', body: `<h1>No page at ${views.esc(path)}</h1>` }));
  };
}

export async function startWeb({ port = Number(process.env.SANGATI_WEB_PORT || 7788), host = process.env.SANGATI_WEB_HOST || '127.0.0.1', log = console.log } = {}) {
  await ensureSeeded();
  const owner = auth.ensureOwnerUser();
  if (owner.created) {
    log(`[web] first run: created the owner login "${owner.username}"`);
    if (owner.password) log(`[web] one-time password: ${owner.password}  (change it with: sangati web --set-password)`);
  }
  const server = createServer(createWebApp());
  await new Promise((resolve) => server.listen(port, host, resolve));
  log(`[web] ${setting('shop_name')} billing on http://${host}:${port}  (login: ${owner.username || auth.ownerUser()?.username})`);
  return { server, port, host, url: `http://${host}:${port}` };
}

export { inr, daysBetween };
