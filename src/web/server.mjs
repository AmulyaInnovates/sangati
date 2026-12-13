// The shop's billing tool: plain node:http, server-rendered pages, one SQLite
// file. No framework, no build step, no client-side router. It reads and writes
// through src/verticals/business/store.mjs, which is the same module the MCP
// business tools call, so the page and the tool can never drift apart.
//
// It is a local tool for one person: bind to 127.0.0.1 unless told otherwise.

import { createServer } from 'node:http';
import { ensureSeeded, ROOT, setting } from '../shared/db.mjs';
import * as store from '../verticals/business/store.mjs';
import { shop as shopInfo } from '../verticals/business/seed.mjs';
import { inr } from '../shared/format.mjs';
import { daysBetween, ymd } from '../shared/time.mjs';
import * as auth from './auth.mjs';
import * as views from './views.mjs';
import * as dv from './domain-views.mjs';
import * as finStore from '../verticals/finance/store.mjs';
import * as evdStore from '../verticals/everyday/store.mjs';
import * as pplStore from '../verticals/people/store.mjs';
import * as timStore from '../verticals/time/store.mjs';
import * as hltStore from '../verticals/health/store.mjs';
import { isRuleEnabled, listRules, recentRuns, runRule, setRuleEnabled } from '../shared/rules.mjs';
import * as approvals from '../shared/approval.mjs';
import { ScopeSet } from '../shared/scopes.mjs';
import { VERTICALS, VERTICALS_BY_ID } from '../shared/verticals.mjs';
import { resolveOld } from '../shared/merge.mjs';
import { dispatch } from '../shared/registry.mjs';
import { lastRunByRule, runnerLogTail } from '../runner.mjs';
import { loadMapping, mappingPath, recentImports, runImport, sources } from '../connectors/importer.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import * as licence from '../shared/licence.mjs';
import { accountPayload } from '../shared/account-payload.mjs';
import { calendarTestFlow } from '../shared/calendar-test-flow.mjs';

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
function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store' });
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
const toMinutesOf = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };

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

export function createWebApp({ calendarTest = null } = {}) {
  const calendar = calendarTest && calendarTestFlow({ ...calendarTest, authenticate: async ({ session }) => session ? {
    owner: session.user.id,
    account: `local-calendar-${session.user.id}`,
    browserBinding: session.session.id,
  } : null });
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const cookies = parseCookies(req.headers.cookie);
    const shop = shopInfo();
    const session = auth.sessionFromCookie(cookies[auth.COOKIE]);
    const flash = flashFrom(url);

    // ---- open routes ------------------------------------------------------
    if (path === '/healthz') return send(res, 200, 'ok');

    // The account page is not secret; the key is. It reads whichever key the
    // visitor holds, exactly as the deployed copy does.
    if (path === '/account' && req.method === 'GET') {
      return send(res, 200, readFileSync(resolve(ROOT, 'web/landing/02-account.html'), 'utf8'));
    }

    // The contract the deployed site uses: a key the visitor holds, checked with
    // the public half only. No session, no database, nothing to steal.
    if (path === '/api/account' && req.method === 'GET' && url.searchParams.has('key')) {
      return sendJson(res, 200, accountPayload(url.searchParams.get('key')));
    }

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

    // The Google test client accepts only localhost:7790. This route is off by
    // default and does not exist in the hosted account dashboard.
    if (calendar && /^\/api\/google-calendar(?:\/callback|\/start|\/disconnect)?$/.test(path)) {
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cache-Control', 'no-store');
      if (path.endsWith('/callback') && req.method === 'GET') {
        if (url.searchParams.get('error')) return redirect(res, '/api/google-calendar?result=declined');
        const result = await calendar({ method:'POST', action:'finish', request:{ session }, body:{ state:url.searchParams.get('state'), code:url.searchParams.get('code') } });
        return redirect(res, `/api/google-calendar?result=${result.status === 200 ? 'connected' : 'not-connected'}`);
      }
      if (path === '/api/google-calendar' && req.method === 'GET') {
        const result = await calendar({ method:'GET', action:'status', request:{ session } });
        if (result.status !== 200) return send(res, 503, 'Calendar test setup is unavailable.');
        const linked = result.body.authorized;
        const message = new Map([['declined','Google consent was declined.'],['connected','Test grant saved. No calendar was selected or synced.'],['not-connected','No new grant was saved.']]).get(url.searchParams.get('result')) || '';
        const action = linked ? 'disconnect' : 'start';
        return send(res, 200, views.layout({ ...page, title:'Calendar connection test', body:`<h1>Calendar connection test</h1><p>${message}</p><p>${linked ? 'The test grant is saved. This does not select or sync a calendar.' : 'Not connected. Continue only with the separately approved test identity and consent.'}</p><form method="post" action="/api/google-calendar/${action}"><input type="hidden" name="_csrf" value="${views.esc(user.csrf)}"><button>${linked ? 'Disconnect' : 'Continue to Google'}</button></form>` }));
      }
      if (req.method !== 'POST' || !['/api/google-calendar/start','/api/google-calendar/disconnect'].includes(path)) return send(res, 405, 'Use the Calendar test page.');
      const body = await readBody(req);
      if (body.get('_csrf') !== user.csrf) return send(res, 403, 'Reload the Calendar test page and try again.');
      const action = path.endsWith('/start') ? 'start' : 'disconnect';
      const result = await calendar({ method:'POST', action, request:{ session } });
      if (result.status !== 200) return send(res, 503, 'Calendar setup could not finish. Check its status before trying again.');
      if (action === 'start') return redirect(res, result.body.url);
      return send(res, 200, result.body.providerRevoke === 'unconfirmed' ? 'Disconnected here. Google did not confirm revocation.' : 'Disconnected. No existing events were removed.');
    }

    // ---- what the account page reads -------------------------------------
    // Public product facts: the six areas and their real tool counts, straight
    // from the registry the servers are built from.
    if (path === '/api/areas' && req.method === 'GET') {
      return sendJson(res, 200, {
        areas: VERTICALS.map((v) => ({ id: v.id, name: v.name, tools: v.tools.length })),
        total_tools: VERTICALS.reduce((n, v) => n + v.tools.length, 0),
        price_paise: licence.PAISE,
      });
    }

    // The signed-in account: what it owns, the licence state and date of each
    // area, and the connect entry built from this install's own paths.
    if (path === '/api/account' && req.method === 'GET') {
      const rows = licence.listFor(user.id);
      const byArea = new Map(rows.map((r) => [r.area, r]));
      const areas = VERTICALS.map((v) => {
        const row = byArea.get(v.id);
        if (!row) return null;
        return {
          id: v.id, name: v.name, tools: v.tools.length,
          licence_id: row.id, status: row.status, renews_at: row.renews_at,
          started_at: row.started_at, price_paise: row.price_paise,
          entry: licence.entryFor({ area: v.id, row }),
          refusal: row.status === 'active' ? null : licence.checkFor(v.id).message,
        };
      }).filter(Boolean);
      return sendJson(res, 200, {
        signed_in: true,
        account: { id: user.id, name: user.name },
        areas,
        summary: licence.summary(rows),
        catalogue: VERTICALS.map((v) => ({ id: v.id, name: v.name, tools: v.tools.length })),
        price_paise: licence.PAISE,
        licence_enforced: licence.anyRows(),
      });
    }

    // The design page itself, served from here so it can read the API above
    // same-origin. It holds no data of its own.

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
          dueOn: ymd(new Date(Date.now() + dueDays * 86_400_000)),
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
      const tool = biz.tools.find((t) => t.name === 'messages');
      const args = { op: 'send_whatsapp', draft_id: draftId };
      const grants = new ScopeSet(['business:R', 'business:D', 'business:A']);
      const asked = await dispatch({ vertical: biz, tool, args, grants, caller: 'owner-web' });
      if (asked.status !== 'approval_required') {
        return redirect(res, `/messages?err=${q(asked.error?.message || 'The draft could not be sent.')}`);
      }
      approvals.decide(asked.approval.id, 'approved', { by: user.name, note: 'approved in the billing tool' });
      const sent = await dispatch({ vertical: biz, tool, args: { ...args, approval_token: asked.approval.id }, grants, caller: 'owner-web' });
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
      const rules = listRules().filter((r) => r.kind === 'AUTO').map((r) => ({
        id: r.id, title: r.title, vertical: r.vertical, schedule_text: r.schedule_text, tool: r.tool, on_clock: Boolean(r.schedule),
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
      const due = listRules().filter((r) => r.kind === 'AUTO' && r.schedule && isRuleEnabled(r.id));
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


    // ---- finance ---------------------------------------------------------
    if (path === '/finance' && req.method === 'GET') {
      const G = new ScopeSet(['finance:R', 'finance:D', 'finance:A']);
      const fin = VERTICALS_BY_ID.finance;
      // The finance page was written when every action had its own name. A name
      // that is now an op of a merged tool is resolved through the merge index,
      // so the page keeps calling the same thing.
      const callFin = (name, args = {}) => {
        const hit = resolveOld(fin, name);
        const tool = hit ? hit.tool : fin.tools.find((t) => t.name === name);
        return dispatch({ vertical: fin, tool, args: hit ? { op: hit.op, ...args } : args, grants: G, caller: 'web:finance' });
      };
      const bills = await callFin('manage_bills_and_payments', { op: 'list', status: 'due' });
      const subs = await callFin('track_expenses_and_subscriptions', { op: 'subscriptions' });
      const txn = await callFin('track_expenses_and_subscriptions', { op: 'transactions' });
      const flow = await callFin('understand_cash_flow_and_budgets', { months: 6 });
      const forecast = await callFin('forecast_cash_flow', { months_back: 3, months_ahead: 3 }).catch((e) => ({ error: { message: e.message } }));
      let tariffs = { data: { tariffs: [] } };
      try { tariffs = await callFin('compare_service_providers', {}); } catch (e) { tariffs = { data: { tariffs: [], note: e.message } }; }
      const nextMonth = forecast.data?.forecast?.[0];
      const dueTotal = bills.data.items.reduce((s, b) => s + b.amount_paise, 0);
      const sections = [
        dv.table({
          heading: 'Bills due',
          note: 'Recorded bills only. Nothing on this page pays anything: a payment link is a link a person taps.',
          columns: [{ label: 'Vendor' }, { label: 'For' }, { label: 'Due' }, { label: 'Days', num: true }, { label: 'Amount', num: true }],
          rows: bills.data.items.map((b) => [dv.esc(b.vendor), dv.esc(b.description || ''), dv.esc(b.due_on),
            b.days_to_due < 0 ? dv.tag(`${Math.abs(b.days_to_due)} late`, 'open') : String(b.days_to_due), dv.money(b.amount_paise)]),
          empty: 'No bill is on file. Add one below, or read one from a file in Everyday.',
        }),
        dv.table({
          heading: 'Subscriptions found in the statement',
          note: 'A counterparty charged in two or more months at a similar amount. A single charge is never called a subscription.',
          columns: [{ label: 'Who' }, { label: 'Category' }, { label: 'Months', num: true }, { label: 'Last paid' }, { label: 'Amount', num: true }, { label: 'Price' }],
          rows: subs.data.subscriptions.map((x) => [dv.esc(x.counterparty), dv.esc(x.category), String(x.months.length), dv.esc(x.last_paid_on), dv.money(x.amount_paise),
            x.price_rise ? dv.tag(`up ${dv.money(x.price_rise_paise)}`, 'open') : dv.tag('steady')]),
          empty: 'No statement imported yet. Import one with the finance tools, then this fills in.',
        }),
        dv.table({
          heading: 'This month, line by line',
          columns: [{ label: 'Date' }, { label: 'What' }, { label: 'Category' }, { label: 'Out', num: true }, { label: 'In', num: true }],
          rows: txn.data.items.map((t) => [dv.esc(t.posted_on), dv.esc(t.description), t.category === 'Uncategorised' ? dv.tag('Uncategorised') : dv.esc(t.category), t.direction === 'out' ? dv.esc(t.amount_display) : '', t.direction === 'in' ? dv.esc(t.amount_display) : '']),
          empty: 'Nothing on file for this month.',
        }),
        dv.table({
          heading: 'Cash flow, and the next three months',
          note: forecast.error ? forecast.error.message : (forecast.data?.caveat || ''),
          columns: [{ label: 'Month' }, { label: 'In', num: true }, { label: 'Out', num: true }, { label: 'Net', num: true }, { label: '' }],
          rows: [
            ...flow.data.months.map((m) => [dv.esc(m.month), dv.esc(m.in_display), dv.esc(m.out_display), dv.esc(m.net_display), dv.tag('on file')]),
            ...(forecast.data?.forecast || []).map((f) => [dv.esc(f.month), dv.esc(f.expected_in_display), dv.esc(f.expected_out_display), dv.esc(f.expected_net_display), dv.tag('projected', 'part_paid')]),
          ],
          empty: 'No months on file.',
        }),
        dv.table({
          heading: 'Provider tariffs on file',
          note: tariffs.data?.caveat || tariffs.data?.note || '',
          columns: [{ label: 'Category' }, { label: 'Provider' }, { label: 'Plan' }, { label: 'City' }, { label: 'Read on' }, { label: 'Price', num: true }],
          rows: (tariffs.data?.tariffs || []).map((t) => [dv.esc(t.category), dv.esc(t.provider), dv.esc(t.plan), dv.esc(t.city || ''), dv.esc(t.read_on), dv.esc(t.price_display)]),
          empty: 'No tariff typed in. This page will not invent a price.',
        }),
      ];
      const forms = [dv.form({
        action: '/finance/bill',
        title: 'Record a bill',
        note: 'A bill is a record of what is owed. Recording it pays nothing.',
        submit: 'Record the bill',
        fields: [
          { name: 'vendor', label: 'Vendor', required: true, placeholder: 'BSES Electricity' },
          { name: 'description', label: 'For', width: 'half', placeholder: 'November bill' },
          { name: 'amount', label: 'Amount (₹)', type: 'number', step: '0.01', width: 'half', required: true, placeholder: '1870.00' },
          { name: 'due_on', label: 'Due on', type: 'date', width: 'half', required: true },
        ],
      })];
      return send(res, 200, dv.domainPage({
        ...page, active: '/finance', title: 'Finance',
        subtitle: 'What the statements say, what is owed, and what the next months look like. Every number comes from the shop\'s own SQLite book. No tool on this page moves money.',
        cardItems: [
          { k: 'Bills due', v: dv.money(dueTotal), sub: `${bills.data.items.length} bill(s)` },
          { k: 'Subscriptions', v: dv.money(subs.data.subscriptions.reduce((s, x) => s + x.amount_paise, 0)), sub: `${subs.data.subscriptions.length} found` },
          { k: 'Next month, projected', v: nextMonth ? nextMonth.expected_net_display : '-', sub: 'arithmetic on history' },
          { k: 'This month out', v: flow.data.months.at(-1)?.out_display || '-', sub: 'statement rows only' },
        ],
        sections, forms,
        foot: 'Prices and amounts are what someone typed in or what a statement said, with the date attached. A provider nobody typed in is absent, not expensive.',
      }));
    }
    if (path === '/finance/bill' && req.method === 'POST') {
      const body = form; // already read for the token check; reading the stream twice would hang
      try {
        const rupees = Number(body.get('amount'));
        if (!(rupees > 0)) throw new Error('Give the amount in rupees, for example 1870.00.');
        const bill = finStore.addBill({
          vendor: body.get('vendor'), description: body.get('description') || null,
          amountPaise: Math.round(rupees * 100), dueOn: body.get('due_on'), source: 'typed',
        });
        return redirect(res, `/finance?ok=${q(`Recorded the ${bill.vendor} bill for ${inr(bill.amount_paise)}. Nothing was paid.`)}`);
      } catch (err) {
        return redirect(res, `/finance?err=${q(err.message)}`);
      }
    }


    // ---- everyday --------------------------------------------------------
    if (path === '/everyday' && req.method === 'GET') {
      const docs = evdStore.documents({ limit: 100 });
      const soon = evdStore.expiringSoon({ days: 30 });
      const vendors = evdStore.vendors();
      const requests = evdStore.requestHistory({ limit: 20 });
      const visits = evdStore.visits({ limit: 20 });
      const index = evdStore.indexRows();
      const indexed = new Map(index.map((r) => [r.document_id, r]));
      const silent = evdStore.silentRequests({ days: 2 });
      const sections = [
        dv.table({
          heading: 'Documents on file, and when they expire',
          note: 'Expiry is the date written on the document itself. Nothing here guesses one.',
          columns: [{ label: 'Document' }, { label: 'Kind' }, { label: 'Expires' }, { label: 'Days', num: true }, { label: 'Words indexed' }],
          rows: docs.map((d) => [dv.esc(d.title), dv.esc(d.kind || ''), d.expires_on ? dv.esc(d.expires_on) : dv.tag('no expiry'),
            d.expires_on ? String(-daysBetween(d.expires_on)) : '', indexed.has(d.id) ? `${indexed.get(d.id).chars} (${indexed.get(d.id).method})` : dv.tag('not indexed')]),
          empty: 'No document has been filed yet.',
        }),
        dv.table({
          heading: 'The words inside the files',
          note: 'Read out of each file: text and CSV directly, a PDF through pdftotext. A record with no file has nothing to read.',
          columns: [{ label: 'Document' }, { label: 'Read by' }, { label: 'Keywords' }],
          rows: index.map((r) => [dv.esc((docs.find((d) => d.id === r.document_id) || {}).title || r.document_id), dv.esc(r.method), dv.esc(String(r.keywords || '').split(' ').slice(0, 8).join(', '))]),
          empty: 'Nothing indexed yet. Use index_documents, or file a document with its file attached.',
        }),
        dv.table({
          heading: 'The vendor register',
          columns: [{ label: 'Who' }, { label: 'Trade' }, { label: 'Phone' }, { label: 'Area' }, { label: 'Last used' }, { label: 'Rate' }],
          rows: vendors.map((v) => [dv.esc(v.name), dv.esc(v.trade), dv.esc(v.phone || ''), dv.esc(v.area || ''), dv.esc(v.last_used_on || ''), dv.esc(v.rate_note || '')]),
          empty: 'Nobody in the register yet.',
        }),
        dv.table({
          heading: 'Requests and what came back',
          note: 'A request that went out with no visit booked after it is the one worth a follow-up.',
          columns: [{ label: 'Vendor' }, { label: 'The problem' }, { label: 'Status' }, { label: 'Sent' }, { label: 'Waiting', num: true }, { label: 'Visit booked' }],
          rows: requests.map((r) => [dv.esc(r.vendor_name), dv.esc(r.problem), dv.tag(r.status, r.status === 'sent' ? 'open' : ''),
            dv.esc(String(r.created_at).slice(0, 10)), String(daysBetween(String(r.created_at).slice(0, 10))),
            r.visits.length ? dv.esc(r.visits.map((v) => v.when_at).join(', ')) : dv.tag('none')]),
          empty: 'No request has been drafted yet.',
        }),
        dv.table({
          heading: 'Visits',
          columns: [{ label: 'Who' }, { label: 'When' }, { label: 'Note' }],
          rows: visits.map((v) => [dv.esc(v.vendor_name), dv.esc(v.when_at), dv.esc(v.note || '')]),
          empty: 'No visit has been recorded.',
        }),
      ];
      const forms = [
        dv.form({
          action: '/everyday/document', title: 'File a document',
          note: 'Give the file on this machine and the date written on it. Filing copies the file into data/documents and reads its words.',
          submit: 'File it',
          fields: [
            { name: 'title', label: 'What it is', required: true, placeholder: 'Shop insurance policy' },
            { name: 'kind', label: 'Kind', width: 'half', placeholder: 'insurance, licence, warranty' },
            { name: 'expires_on', label: 'Expires on', type: 'date', width: 'half' },
            { name: 'path', label: 'File on this machine', placeholder: '/home/rajesh/insurance-2027.pdf' },
            { name: 'tags', label: 'Tags', width: 'half', placeholder: 'fire, stock' },
          ],
        }),
        dv.form({
          action: '/everyday/vendor', title: 'Add a vendor',
          note: 'The register of people who fix things. Adding one sends nothing.',
          submit: 'Add to the register',
          fields: [
            { name: 'name', label: 'Who', required: true, placeholder: 'Ramesh the plumber' },
            { name: 'trade', label: 'Trade', required: true, width: 'half', placeholder: 'plumber' },
            { name: 'phone', label: 'Phone', width: 'half', placeholder: '+919000000041' },
            { name: 'area', label: 'Area', width: 'half', placeholder: 'Sector 15' },
            { name: 'rate_note', label: 'Rate, in his words', width: 'half', placeholder: '300 per visit' },
          ],
        }),
      ];
      return send(res, 200, dv.domainPage({
        ...page, active: '/everyday', title: 'Everyday',
        subtitle: 'Papers that expire, bills read from a file, the people who fix things, and what came back after a request. Every row comes from our own store; a document with no file says so.',
        cardItems: [
          { k: 'Documents', v: String(docs.length), sub: `${index.length} indexed` },
          { k: 'Expiring in 30 days', v: String(soon.length), warn: soon.length > 0, sub: soon[0] ? soon[0].title : 'nothing due' },
          { k: 'Vendors', v: String(vendors.length), sub: 'in the register' },
          { k: 'Waiting on a vendor', v: String(silent.length), warn: silent.length > 0, sub: 'no answer after 2 days' },
        ],
        sections, forms,
        foot: 'Reading a photograph of a bill needs an OCR engine this build does not carry, and it says so rather than guessing. Nothing on this page moves money.',
      }));
    }
    if (path === '/everyday/document' && req.method === 'POST') {
      const body = form;
      try {
        const doc = evdStore.fileDocument({
          title: body.get('title'), kind: body.get('kind') || null,
          fromPath: body.get('path') || null, expiresOn: body.get('expires_on') || null,
          tags: body.get('tags') || null,
        });
        const index = body.get('path') ? evdStore.indexDocument({ documentId: doc.id }) : null;
        return redirect(res, `/everyday?ok=${q(`Filed "${doc.title}".${index ? (index.indexed ? ` Read ${index.chars} characters out of the file.` : ` The file was not read: ${index.reason}`) : ' No file was attached, so there was nothing to read.'}`)}`);
      } catch (err) {
        return redirect(res, `/everyday?err=${q(err.message)}`);
      }
    }
    if (path === '/everyday/vendor' && req.method === 'POST') {
      const body = form;
      try {
        const vendor = evdStore.addVendor({
          name: body.get('name'), trade: body.get('trade'), phone: body.get('phone') || null,
          area: body.get('area') || null, rateNote: body.get('rate_note') || null,
        });
        return redirect(res, `/everyday?ok=${q(`Added ${vendor.name} to the register. Nothing was sent.`)}`);
      } catch (err) {
        return redirect(res, `/everyday?err=${q(err.message)}`);
      }
    }


    // ---- people ----------------------------------------------------------
    if (path === '/people' && req.method === 'GET') {
      const contacts = pplStore.people({ limit: 100 });
      const dates = pplStore.datesAhead({ days: 60 });
      const owed = pplStore.threadsAwaitingReply({ olderThanDays: 3 });
      const drift = pplStore.drift({ days: 60 });
      const promises = pplStore.promises({ status: 'all' });
      const drafts = pplStore.drafts({ limit: 20 });
      const memory = pplStore.allMemory({ limit: 50 });
      const sections = [
        dv.table({
          heading: 'Replies owed',
          note: 'Threads where the last word is someone else\'s. Nothing is sent from here: a reply is always the owner\'s own.',
          columns: [{ label: 'Who' }, { label: 'Where' }, { label: 'Waiting', num: true }, { label: 'They said' }],
          rows: owed.map((t) => [dv.esc(t.person), dv.esc(t.channel), String(t.waiting_days), dv.esc(String(t.last_text || '').slice(0, 90))]),
          empty: 'Nobody has been waiting more than three days on a thread on file.',
        }),
        dv.table({
          heading: 'Dates in the next 60 days',
          columns: [{ label: 'Who' }, { label: 'What' }, { label: 'On' }, { label: 'Days', num: true }],
          rows: dates.map((d) => [dv.esc(d.person), dv.esc(d.kind), dv.esc(d.on), String(d.in_days)]),
          empty: 'No birthday or anniversary in the next 60 days.',
        }),
        dv.table({
          heading: 'The contacts',
          note: 'The people who matter are marked, and the drift below is measured only against them.',
          columns: [{ label: 'Name' }, { label: 'Relation' }, { label: 'Phone' }, { label: 'Language' }, { label: 'Matters' }, { label: 'Last contact' }],
          rows: contacts.map((c) => [dv.esc(c.name), dv.esc(c.relation || ''), dv.esc(c.phone || ''), dv.esc(c.language || ''),
            c.important ? dv.tag('yes', 'paid') : dv.tag('no'), dv.esc(drift.find((d) => d.person_id === c.id)?.last_contact || '')]),
          empty: 'No contacts on file. Import a contacts CSV with the people tools.',
        }),
        dv.table({
          heading: 'Silence, for the people who matter',
          note: 'Measured from the threads on file. Someone with no thread at all is unmeasured, not forgotten.',
          columns: [{ label: 'Who' }, { label: 'Relation' }, { label: 'Last contact' }, { label: 'Days', num: true }],
          rows: drift.map((d) => [dv.esc(d.person), dv.esc(d.relation || ''), d.last_contact ? dv.esc(d.last_contact) : dv.tag('no thread'), d.days_since === null ? '' : String(d.days_since)]),
          empty: 'Nobody is marked as someone who matters.',
        }),
        dv.table({
          heading: 'Promises made',
          columns: [{ label: 'To' }, { label: 'What' }, { label: 'Made' }, { label: 'Due' }, { label: 'Status' }],
          rows: promises.map((p2) => [dv.esc(p2.person_name), dv.esc(p2.promise), dv.esc(p2.made_on), dv.esc(p2.due_on || ''),
            p2.overdue ? dv.tag('late', 'open') : dv.tag(p2.status)]),
          empty: 'No promise has been written down.',
        }),
        dv.table({
          heading: 'Drafts waiting for a yes',
          note: 'A draft is words, not a message. Sending one is a separate step that stops for the owner.',
          columns: [{ label: 'To' }, { label: 'Kind' }, { label: 'Channel' }, { label: 'Words' }, { label: 'Status' }],
          rows: drafts.map((d) => [dv.esc(d.person_name || d.to_handle || ''), dv.esc(d.kind), dv.esc(d.channel || ''), dv.esc(String(d.body).slice(0, 90)), dv.tag(d.status)]),
          empty: 'No draft is waiting.',
        }),
        dv.table({
          heading: 'What is remembered about people',
          note: "The owner's own words, kept against the person. Nothing here is inferred from a thread.",
          columns: [{ label: 'About' }, { label: 'What' }, { label: 'Kind' }, { label: 'Noted' }],
          rows: memory.map((m) => [dv.esc(m.person_name), dv.esc(m.about), dv.esc(m.kind || ''), dv.esc(m.noted_on)]),
          empty: 'Nothing remembered yet. Use remember_about_person, or the form below.',
        }),
      ];
      const forms = [
        dv.form({
          action: '/people/remember', title: 'Remember something about someone',
          note: "In the owner's own words. It is kept against the person and used when a message is drafted.",
          submit: 'Keep it',
          fields: [
            { name: 'person', label: 'Who', required: true, placeholder: 'Anita Gupta' },
            { name: 'about', label: 'What to remember', required: true, placeholder: 'Her daughter is called Pari. Do not bring up the shop.' },
            { name: 'kind', label: 'Kind', type: 'select', width: 'half', options: [
              { value: 'note', label: 'note' }, { value: 'preference', label: 'preference' }, { value: 'family', label: 'family' },
              { value: 'work', label: 'work' }, { value: 'health', label: 'health' }, { value: 'caution', label: 'caution' },
            ] },
          ],
        }),
        dv.form({
          action: '/people/promise', title: 'Write down a promise',
          note: 'What was promised, to whom, and by when. Nothing is sent.',
          submit: 'Log the promise',
          fields: [
            { name: 'person', label: 'To', required: true, placeholder: 'Sunil Verma' },
            { name: 'promise', label: 'The promise', required: true, placeholder: 'Send the new rate list by Friday' },
            { name: 'due_on', label: 'By', type: 'date', width: 'half' },
          ],
        }),
      ];
      return send(res, 200, dv.domainPage({
        ...page, active: '/people', title: 'People',
        subtitle: 'Who is owed a reply, whose birthday is close, what was promised, and what is remembered. Every row comes from our own store. Nothing on this page sends anything.',
        cardItems: [
          { k: 'Contacts', v: String(contacts.length), sub: `${contacts.filter((c) => c.important).length} matter most` },
          { k: 'Replies owed', v: String(owed.length), warn: owed.length > 0, sub: 'more than 3 days' },
          { k: 'Promises open', v: String(promises.filter((p2) => p2.status === 'open').length), sub: `${promises.filter((p2) => p2.overdue).length} late` },
          { k: 'Drafts waiting', v: String(drafts.filter((d) => d.status === 'draft').length), sub: 'need a yes to send' },
        ],
        sections, forms,
        foot: 'Sending is always a yes: send_message and send_email stop for one, bound to the exact words and the exact person.',
      }));
    }
    if (path === '/people/remember' && req.method === 'POST') {
      const body = form;
      try {
        const person = pplStore.personById(body.get('person'));
        if (!person) throw new Error(`No contact matching "${body.get('person')}". Add them first.`);
        if (!String(body.get('about') || '').trim()) throw new Error('Give the thing to remember.');
        pplStore.rememberAbout({ personId: person.id, personName: person.name, about: body.get('about'), kind: body.get('kind') || 'note' });
        return redirect(res, `/people?ok=${q(`Kept it against ${person.name}. Nothing was sent.`)}`);
      } catch (err) {
        return redirect(res, `/people?err=${q(err.message)}`);
      }
    }
    if (path === '/people/promise' && req.method === 'POST') {
      const body = form;
      try {
        const person = pplStore.personById(body.get('person'));
        const promise = pplStore.addPromise({
          personName: person ? person.name : body.get('person'), personId: person ? person.id : null,
          promise: body.get('promise'), dueOn: body.get('due_on') || null,
        });
        return redirect(res, `/people?ok=${q(`Wrote down the promise to ${promise.person_name}. Nothing was sent.`)}`);
      } catch (err) {
        return redirect(res, `/people?err=${q(err.message)}`);
      }
    }


    // ---- time ------------------------------------------------------------
    if (path === '/time' && req.method === 'GET') {
      const brief = timStore.brief({});
      const slots = timStore.freeSlots({ durationMinutes: 45 });
      const open = timStore.tasks();
      const slipped = timStore.slipped({ weekOffset: 1 });
      const upcoming = timStore.events({ days: 7 });
      const sections = [
        dv.table({
          heading: "Today's calendar",
          note: 'The local calendar in our own store. A Google calendar is an optional upstream and is not needed for this page.',
          columns: [{ label: 'What' }, { label: 'From' }, { label: 'To' }, { label: 'Where' }],
          rows: brief.events.map((e) => [dv.esc(e.summary), dv.esc(String(e.start_at).slice(11, 16)), dv.esc(String(e.end_at).slice(11, 16)), dv.esc(e.location || '')]),
          empty: 'Nothing on the calendar today.',
        }),
        dv.table({
          heading: 'Tasks due, and what is already late',
          columns: [{ label: 'Task' }, { label: 'Due' }, { label: 'Days', num: true }, { label: 'State' }],
          rows: open.map((t) => {
            const away = t.due_on ? daysBetween(t.due_on) : null;
            return [dv.esc(t.title), dv.esc(t.due_on || ''),
              away === null ? '' : away > 0 ? `${away} late` : away === 0 ? 'today' : `in ${-away}`,
              away !== null && away > 0 ? dv.tag('late', 'open') : dv.tag('open')];
          }),
          empty: 'No open task.',
        }),
        dv.table({
          heading: 'Free slots today',
          note: 'Between 10:00 and 20:00, from the events on the calendar. Nothing is booked by looking.',
          columns: [{ label: 'From' }, { label: 'To' }, { label: 'Minutes', num: true }],
          rows: slots.free_slots.map((f) => [dv.esc(f.from), dv.esc(f.to), String(toMinutesOf(f.to) - toMinutesOf(f.from))]),
          empty: 'No free slot of 45 minutes today.',
        }),
        dv.table({
          heading: 'What slipped last week',
          note: 'Planned for a day and never done. Google Tasks keeps no plan-versus-done record, which is why this table is ours.',
          columns: [{ label: 'Task' }, { label: 'Planned for' }, { label: 'Due' }],
          rows: slipped.not_done.map((t) => [dv.esc(t.title), dv.esc(t.planned_on || ''), dv.esc(t.due_on || '')]),
          empty: `Nothing planned in the week of ${slipped.week_start} was left undone.`,
        }),
        dv.table({
          heading: 'The week ahead',
          columns: [{ label: 'What' }, { label: 'Day' }, { label: 'From' }, { label: 'Where' }],
          rows: upcoming.map((e) => [dv.esc(e.summary), dv.esc(String(e.start_at).slice(0, 10)), dv.esc(String(e.start_at).slice(11, 16)), dv.esc(e.location || '')]),
          empty: 'Nothing on the calendar in the next seven days.',
        }),
      ];
      const forms = [dv.form({
        action: '/time/task', title: 'Add a task',
        note: 'Written to our own task list. It books nothing on the calendar.',
        submit: 'Add the task',
        fields: [
          { name: 'title', label: 'The task', required: true, placeholder: 'Send the new rate list' },
          { name: 'due', label: 'Due', type: 'date', width: 'half' },
          { name: 'planned_on', label: 'Planned for', type: 'date', width: 'half' },
        ],
      })];
      return send(res, 200, dv.domainPage({
        ...page, active: '/time', title: 'Time',
        subtitle: 'The day in one read: the calendar, what is due, what is late, the free slots, and what slipped last week. Every row comes from our own store.',
        cardItems: [
          { k: 'Events today', v: String(brief.events.length), sub: 'on the local calendar' },
          { k: 'Due today', v: String(brief.tasks_due_today.length), sub: `${brief.tasks_overdue.length} already late` },
          { k: 'First free slot', v: slots.free_slots[0] ? `${slots.free_slots[0].from}` : '-', sub: slots.free_slots[0] ? `to ${slots.free_slots[0].to}` : 'nothing free' },
          { k: 'Slipped last week', v: String(slipped.not_done.length), warn: slipped.not_done.length > 0, sub: `of ${slipped.planned} planned` },
        ],
        sections, forms,
        foot: 'Booking a block or moving a meeting is a separate step that stops for one yes. Google Calendar and Tasks are optional upstreams; this page needs neither.',
      }));
    }
    if (path === '/time/task' && req.method === 'POST') {
      const body = form;
      try {
        const task = timStore.addTask({ title: body.get('title'), due: body.get('due') || null, plannedOn: body.get('planned_on') || null });
        return redirect(res, `/time?ok=${q(`Added "${task.title}". Nothing was booked on the calendar.`)}`);
      } catch (err) {
        return redirect(res, `/time?err=${q(err.message)}`);
      }
    }


    // ---- health ----------------------------------------------------------
    if (path === '/health' && req.method === 'GET') {
      const meds = hltStore.medicines({ activeOnly: true });
      const reminders = hltStore.reminders({});
      const appts = hltStore.appointments({ daysAhead: 60 });
      const followups = hltStore.followups({ status: 'open' });
      const records = hltStore.records({ limit: 20 });
      const reportCount = Number(hltStore.countReports?.() ?? 0) || null;
      const reports = hltStore.reportsNewestFirst({ limit: 2 });
      let labs = null;
      if (reports.length) {
        labs = reports.length > 1
          ? hltStore.compareLabValues({ olderId: reports[1].id, newerId: reports[0].id })
          : { ...hltStore.labValues({ recordId: reports[0].id }), changes: [], older: null, newer: { id: reports[0].id, title: reports[0].title, taken_on: reports[0].taken_on } };
      }
      const sections = [
        dv.table({
          heading: 'Medicines and their reminders',
          note: 'Reminders are the one thing here that runs by itself. Nothing is shared and nothing is booked without a yes.',
          columns: [{ label: 'Medicine' }, { label: 'Dose' }, { label: 'Times' }, { label: 'Prescriber' }, { label: 'Until' }, { label: 'Reminders' }],
          rows: meds.map((m) => [dv.esc(m.name), dv.esc(m.dose || ''), dv.esc(m.timing || ''), dv.esc(m.prescriber || ''), dv.esc(m.until_on || ''),
            String(reminders.filter((r) => r.medicine_name === m.name).length)]),
          empty: 'No medicine is on the list.',
        }),
        dv.table({
          heading: 'Appointments',
          columns: [{ label: 'Doctor' }, { label: 'Where' }, { label: 'When' }, { label: 'Why' }, { label: 'Status' }],
          rows: appts.map((a) => [dv.esc(a.doctor), dv.esc(a.clinic || ''), dv.esc(a.at_time), dv.esc(a.reason || ''), dv.tag(a.status)]),
          empty: 'No appointment on record.',
        }),
        dv.table({
          heading: 'Follow-ups',
          columns: [{ label: 'Doctor' }, { label: 'Due' }, { label: 'Days', num: true }, { label: 'Why' }],
          rows: followups.map((f) => [dv.esc(f.doctor || ''), dv.esc(f.due_on), String(-daysBetween(f.due_on)), dv.esc(f.reason || '')]),
          empty: 'No follow-up is open.',
        }),
        dv.table({
          heading: 'Records on file',
          note: 'Stored locally. Nothing here is shared with anyone by looking at this page.',
          columns: [{ label: 'What' }, { label: 'Kind' }, { label: 'Taken on' }, { label: 'Doctor' }, { label: 'Notes' }],
          rows: records.map((r) => [dv.esc(r.title), dv.esc(r.kind), dv.esc(r.taken_on || ''), dv.esc(r.doctor || ''), dv.esc(String(r.notes || '').slice(0, 70))]),
          empty: 'No record on file.',
        }),
        dv.table({
          heading: 'The numbers in the latest reports',
          note: labs ? 'Read from the notes stored on each report. A change is not a diagnosis.' : '',
          columns: [{ label: 'Value' }, { label: 'Was' }, { label: 'Now' }, { label: 'Change' }, { label: 'Range' }, { label: '' }],
          rows: labs
            ? (labs.changes || []).map((c) => [dv.esc(c.name), c.was === null ? dv.tag('not before') : String(c.was), String(c.now),
                c.change === null ? '' : `${c.change > 0 ? '+' : ''}${c.change}`, dv.esc(c.range || ''), c.out_of_range ? dv.tag('out of range', 'open') : ''])
            : [],
          empty: labs ? 'No value this could read on the newest report.' : 'No lab report on file.',
        }),
      ];
      const forms = [
        dv.form({
          action: '/health/medicine', title: 'Add a medicine',
          note: 'The times written here become the reminders the 8am rule sets.',
          submit: 'Add it',
          fields: [
            { name: 'name', label: 'Medicine', required: true, placeholder: 'Metformin' },
            { name: 'dose', label: 'Dose', width: 'half', placeholder: '500 mg' },
            { name: 'timing', label: 'Times', width: 'half', placeholder: '09:00, 21:00' },
            { name: 'prescriber', label: 'Prescribed by', width: 'half', placeholder: 'Dr Harpreet Kaur' },
            { name: 'until_on', label: 'Until', type: 'date', width: 'half' },
          ],
        }),
        dv.form({
          action: '/health/followup', title: 'Add a follow-up',
          note: 'The 9am rule tells the owner when one is a week away. Nothing is booked.',
          submit: 'Add the follow-up',
          fields: [
            { name: 'doctor', label: 'Doctor', width: 'half', placeholder: 'Dr Harpreet Kaur' },
            { name: 'due_on', label: 'Due', type: 'date', width: 'half', required: true },
            { name: 'reason', label: 'Why', placeholder: 'Review the sugar report' },
          ],
        }),
      ];
      return send(res, 200, dv.domainPage({
        ...page, active: '/health', title: 'Health',
        subtitle: 'Medicines and their reminders, appointments, follow-ups and the numbers in the reports. Everything is stored locally, and nothing here is shared with anyone.',
        cardItems: [
          { k: 'Active medicines', v: String(meds.length), sub: `${reminders.length} reminder(s)` },
          { k: 'Appointments', v: String(appts.length), sub: 'next 60 days' },
          { k: 'Follow-ups open', v: String(followups.length), warn: followups.length > 0, sub: followups[0] ? `due ${followups[0].due_on}` : 'none' },
          { k: 'Records', v: String(records.length), sub: `${reportCount ?? reports.length} lab report(s)` },
        ],
        sections, forms,
        foot: 'No record is shared and no appointment is booked without a yes. This page gives no medical advice: the numbers are what the reports say.',
      }));
    }
    if (path === '/health/medicine' && req.method === 'POST') {
      const body = form;
      try {
        const med = hltStore.addMedicine({
          name: body.get('name'), dose: body.get('dose') || null, timing: body.get('timing') || '09:00',
          prescriber: body.get('prescriber') || null, untilOn: body.get('until_on') || null,
        });
        return redirect(res, `/health?ok=${q(`Added ${med.name}. The 8am rule will set the reminders; nothing else happens by itself.`)}`);
      } catch (err) {
        return redirect(res, `/health?err=${q(err.message)}`);
      }
    }
    if (path === '/health/followup' && req.method === 'POST') {
      const body = form;
      try {
        const f = hltStore.addFollowup({ doctor: body.get('doctor') || null, dueOn: body.get('due_on'), reason: body.get('reason') || null });
        return redirect(res, `/health?ok=${q(`Follow-up on ${f.due_on} noted. Nothing was booked.`)}`);
      } catch (err) {
        return redirect(res, `/health?err=${q(err.message)}`);
      }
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
  const calendarTest = process.env.SANGATI_ENABLE_LOCAL_CALENDAR_TEST === '1' && host === '127.0.0.1' && port === 7790
    && process.env.SANGATI_CALENDAR_TEST_CLIENT_ID && process.env.SANGATI_CALENDAR_TEST_CLIENT_SECRET
    ? { clientId:process.env.SANGATI_CALENDAR_TEST_CLIENT_ID, clientSecret:process.env.SANGATI_CALENDAR_TEST_CLIENT_SECRET }
    : null;
  const server = createServer(createWebApp({ calendarTest }));
  await new Promise((resolve) => server.listen(port, host, resolve));
  log(`[web] ${setting('shop_name')} billing on http://${host}:${port}  (login: ${owner.username || auth.ownerUser()?.username})`);
  return { server, port, host, url: `http://${host}:${port}` };
}

export { inr, daysBetween };
