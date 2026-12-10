// The pages. Server-rendered HTML, no framework, no client-side state beyond two
// tiny helpers (line rows on the invoice form, and the confirm on a delete).
// Everything is escaped on the way out.

import { relative } from 'node:path';
import { inr } from '../shared/format.mjs';
import { ROOT as ROOT_DIR, dbPath } from '../shared/db.mjs';
import { ymd } from '../shared/time.mjs';

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const CSS = `
:root{
  --paper:#fbf8f2; --card:#ffffff; --ink:#221d16; --muted:#6f6455; --line:#e4dccc;
  --accent:#0f5c4e; --accent-soft:#e3efe9; --warn:#8a3b12; --warn-soft:#fbeade; --gold:#a8762a;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);
  font:15px/1.5 -apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Devanagari",sans-serif;}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
header.top{border-bottom:1px solid var(--line);background:var(--card);padding:0 28px}
.top-in{display:flex;align-items:center;gap:16px;max-width:1180px;margin:0 auto;height:62px}
.brand{font-weight:650;letter-spacing:.01em}
.brand{white-space:nowrap}
.brand small{display:block;font-weight:400;color:var(--muted);font-size:11px;letter-spacing:.02em;max-width:150px;white-space:normal}
nav{display:flex;gap:9px;font-size:12px;flex-wrap:wrap;line-height:1.15}
nav a{white-space:nowrap}
nav a{color:var(--muted);padding:6px 0;border-bottom:2px solid transparent}
nav a.on{color:var(--ink);border-bottom-color:var(--accent)}
.top-right{margin-left:auto;display:flex;gap:10px;align-items:center;font-size:12.5px;color:var(--muted);white-space:nowrap}
main{max-width:1180px;margin:0 auto;padding:26px 28px 60px}
h1{font-size:22px;margin:0 0 4px;font-weight:650}
h2{font-size:15px;margin:28px 0 10px;font-weight:650;letter-spacing:.02em;text-transform:uppercase;color:var(--muted)}
.sub{color:var(--muted);font-size:13px;margin:0 0 18px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:18px 0 6px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.card .k{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.card .v{font-size:24px;font-weight:650;margin-top:6px;font-variant-numeric:tabular-nums}
.card.warn{background:var(--warn-soft);border-color:#f0d3bd}
.card.warn .v{color:var(--warn)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--line);font-size:14px;vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);background:#faf7f0;font-weight:600}
tr:last-child td{border-bottom:0}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid var(--line);background:#faf7f0;color:var(--muted)}
.tag.open{background:var(--warn-soft);border-color:#f0d3bd;color:var(--warn)}
.tag.paid{background:var(--accent-soft);border-color:#cfe3da;color:var(--accent)}
.tag.part_paid{background:#fdf3e0;border-color:#f0e0bd;color:var(--gold)}
.panel{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin:16px 0}
label{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin-bottom:4px}
input,select,textarea{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:7px;background:#fff;width:100%}
input[type=number]{font-variant-numeric:tabular-nums}
.row{display:grid;gap:12px;margin-bottom:12px}
.row.c2{grid-template-columns:1fr 1fr}
.row.c3{grid-template-columns:2fr 1fr 1fr}
.row.c4{grid-template-columns:1fr 1fr 1fr 1fr}
button{font:inherit;padding:9px 16px;border-radius:7px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer;font-weight:600}
button.ghost{background:#fff;color:var(--accent)}
.flash{padding:10px 14px;border-radius:8px;margin-bottom:16px;font-size:14px;background:var(--accent-soft);border:1px solid #cfe3da}
.flash.err{background:var(--warn-soft);border-color:#f0d3bd;color:var(--warn)}
.muted{color:var(--muted)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
.foot{margin-top:34px;color:var(--muted);font-size:12px;border-top:1px solid var(--line);padding-top:14px}
.login{max-width:420px;margin:90px auto}
.big{font-size:28px;font-weight:650}
`;

function nav(active) {
  const items = [
    ['/dashboard', 'Overview'], ['/invoices', 'Invoices'], ['/customers', 'Customers'],
    ['/stock', 'Stock'], ['/suppliers', 'Suppliers'], ['/messages', 'Messages'], ['/automation', 'Automation'],
    ['/connectors', 'Connectors'], ['/finance', 'Finance'], ['/everyday', 'Everyday'], ['/people', 'People'],
    ['/time', 'Time'], ['/health', 'Health'],
  ];
  return items.map(([href, label]) => `<a href="${href}" class="${active === href ? 'on' : ''}">${label}</a>`).join('');
}

export function layout({ title, shop, user, active = '', body, flash = null }) {
  const who = typeof user === 'string' ? user : (user?.name || '');
  const dbLabel = relative(ROOT_DIR, dbPath) || dbPath;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(shop.name)}</title><style>${CSS}</style></head>
<body>
<header class="top"><div class="top-in">
  <div class="brand">${esc(shop.name)}<small>${esc(shop.address || '')}</small></div>
  <nav>${nav(active)}</nav>
  <div class="top-right"><span>${esc(who)}</span>
    <form method="post" action="/logout" style="margin:0"><button class="ghost" style="padding:5px 10px;font-size:12px">Sign out</button></form>
  </div>
</div></header>
<main>
${flash ? `<div class="flash ${flash.err ? 'err' : ''}">${esc(flash.text)}</div>` : ''}
${body}
<div class="foot">Sangati billing · ${esc(shop.name)} · every number on this page comes from the shop's own SQLite book (${esc(dbLabel)}). No tool on this page moves money.</div>
</main></body></html>`;
}

export function loginPage({ shop, error = null }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in · ${esc(shop.name)}</title><style>${CSS}</style></head>
<body><div class="login">
  <div class="big">${esc(shop.name)}</div>
  <p class="sub">Billing and books. One person uses this, so one login.</p>
  ${error ? `<div class="flash err">${esc(error)}</div>` : ''}
  <div class="panel"><form method="post" action="/login">
    <div class="row"><div><label>Username</label><input name="username" autocomplete="username" required></div></div>
    <div class="row"><div><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div></div>
    <button type="submit">Sign in</button>
  </form></div>
</div></body></html>`;
}

export function dashboard({ shop, totals, overdue, payments, lowStock, enquiries, user }) {
  const kpis = `<div class="cards">
    <div class="card"><div class="k">Outstanding</div><div class="v">${inr(totals.outstanding_paise)}</div></div>
    <div class="card warn"><div class="k">Overdue 15 days or more</div><div class="v">${inr(totals.overdue_15d_paise)}</div></div>
    <div class="card"><div class="k">Collected this month</div><div class="v">${inr(totals.collected_this_month_paise)}</div></div>
    <div class="card"><div class="k">Lines below reorder</div><div class="v">${lowStock.length}</div></div>
  </div>`;

  const rows = overdue.length
    ? overdue.map((i) => `<tr>
        <td><a href="/invoices/${esc(i.invoice_number)}">${esc(i.invoice_number)}</a></td>
        <td>${esc(i.customer_name)}</td><td class="muted">${esc(i.description || '')}</td>
        <td>${esc(i.due_on)}</td><td class="num">${i.days_overdue}</td>
        <td class="num">${inr(i.amount_due_paise)}</td></tr>`).join('')
    : `<tr><td colspan="6" class="muted">Nothing overdue. That is the good case.</td></tr>`;

  const pay = payments.length
    ? payments.map((p) => `<tr><td>${esc(p.paid_on)}</td><td>${esc(p.customer_name)}</td>
        <td><a href="/invoices/${esc(p.invoice_number)}">${esc(p.invoice_number)}</a></td>
        <td class="muted">${esc(p.mode || '')}</td><td class="num">${inr(p.amount_paise)}</td></tr>`).join('')
    : `<tr><td colspan="5" class="muted">No payments recorded yet.</td></tr>`;

  const stock = lowStock.length
    ? lowStock.map((s) => `<tr><td class="mono">${esc(s.sku)}</td><td>${esc(s.name)}</td>
        <td class="num">${s.qty_on_hand}</td><td class="num">${s.reorder_point}</td><td class="muted">${esc(s.supplier || 'unassigned')}</td></tr>`).join('')
    : `<tr><td colspan="5" class="muted">Every line is above its reorder point.</td></tr>`;

  return layout({
    title: 'Overview', shop, user, active: '/dashboard', body: `
    <h1>${esc(shop.name)}</h1>
    <p class="sub">${esc(shop.owner ? `${shop.owner} · ` : '')}${esc(shop.phone || '')} · as of ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
    ${kpis}
    <h2>Overdue invoices</h2>
    <table><thead><tr><th>Invoice</th><th>Customer</th><th>For</th><th>Due</th><th class="num">Days</th><th class="num">Due amount</th></tr></thead><tbody>${rows}</tbody></table>
    <h2>Recent payments</h2>
    <table><thead><tr><th>Paid on</th><th>Customer</th><th>Invoice</th><th>Mode</th><th class="num">Amount</th></tr></thead><tbody>${pay}</tbody></table>
    <h2>Stock to reorder</h2>
    <table><thead><tr><th>SKU</th><th>Item</th><th class="num">On hand</th><th class="num">Reorder at</th><th>Supplier</th></tr></thead><tbody>${stock}</tbody></table>
    <p class="sub" style="margin-top:18px">${enquiries.length} enquir${enquiries.length === 1 ? 'y' : 'ies'} logged · <a href="/messages">see messages</a></p>`,
  });
}

export function invoicesPage({ shop, user, invoices, status, flash }) {
  const rows = invoices.map((i) => {
    const due = i.amount_paise - i.paid_paise;
    return `<tr>
      <td><a href="/invoices/${esc(i.number)}">${esc(i.number)}</a></td>
      <td>${esc(i.customer_name)}</td><td class="muted">${esc(i.description || '')}</td>
      <td>${esc(i.issued_on)}</td><td>${esc(i.due_on)}</td>
      <td><span class="tag ${esc(i.status)}">${esc(i.status.replace('_', ' '))}</span></td>
      <td class="num">${inr(i.amount_paise)}</td><td class="num">${due > 0 ? inr(due) : '·'}</td></tr>`;
  }).join('') || `<tr><td colspan="8" class="muted">No invoices in this view.</td></tr>`;
  const tabs = ['open', 'paid', 'all'].map((s) => `<a href="/invoices?status=${s}" class="${status === s ? 'on' : ''}" style="${status === s ? 'font-weight:650;color:var(--ink)' : ''}">${s}</a>`).join(' · ');
  return layout({
    title: 'Invoices', shop, user, active: '/invoices', flash, body: `
    <h1>Invoices</h1>
    <p class="sub">${tabs} &nbsp; <a href="/invoices/new">New invoice</a></p>
    <table><thead><tr><th>Number</th><th>Customer</th><th>For</th><th>Issued</th><th>Due</th><th>Status</th><th class="num">Total</th><th class="num">Outstanding</th></tr></thead><tbody>${rows}</tbody></table>`,
  });
}

export function invoicePage({ shop, user, invoice, lines, payments, flash }) {
  const due = invoice.amount_paise - invoice.paid_paise;
  const lineRows = lines.length
    ? lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${l.qty}</td>
        <td class="num">${inr(l.unit_price_paise)}</td><td class="num">${inr(l.line_total_paise)}</td></tr>`).join('')
    : `<tr><td colspan="4" class="muted">No line items stored for this invoice (it came from the seed).</td></tr>`;
  const payRows = payments.length
    ? payments.map((p) => `<tr><td>${esc(p.paid_on)}</td><td class="muted">${esc(p.mode || '')}</td><td class="num">${inr(p.amount_paise)}</td></tr>`).join('')
    : `<tr><td colspan="3" class="muted">Nothing paid yet.</td></tr>`;
  return layout({
    title: invoice.number, shop, user, active: '/invoices', flash, body: `
    <h1>${esc(invoice.number)} <span class="tag ${esc(invoice.status)}">${esc(invoice.status.replace('_', ' '))}</span></h1>
    <p class="sub"><a href="/customers/${esc(invoice.customer_id)}">${esc(invoice.customer_name)}</a> · issued ${esc(invoice.issued_on)} · due ${esc(invoice.due_on)}</p>
    <div class="cards" style="grid-template-columns:repeat(3,1fr)">
      <div class="card"><div class="k">Invoice total</div><div class="v">${inr(invoice.amount_paise)}</div></div>
      <div class="card"><div class="k">Paid</div><div class="v">${inr(invoice.paid_paise)}</div></div>
      <div class="card ${due > 0 ? 'warn' : ''}"><div class="k">Outstanding</div><div class="v">${inr(due)}</div></div>
    </div>
    <h2>Lines</h2>
    <table><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead><tbody>${lineRows}</tbody></table>
    <h2>Payments</h2>
    <table><thead><tr><th>Paid on</th><th>Mode</th><th class="num">Amount</th></tr></thead><tbody>${payRows}</tbody></table>
    ${due > 0 ? `<div class="panel"><h2 style="margin-top:0">Record a payment</h2>
      <form method="post" action="/invoices/${esc(invoice.number)}/payments">
        <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
        <div class="row c3">
          <div><label>Amount (₹)</label><input name="amount" type="number" step="0.01" min="0.01" value="${(due / 100).toFixed(2)}" required></div>
          <div><label>Paid on</label><input name="paid_on" type="date" value="${ymd()}"></div>
          <div><label>Mode</label><select name="mode"><option>cash</option><option>upi</option><option>bank transfer</option><option>cheque</option></select></div>
        </div>
        <button type="submit">Record payment</button>
      </form></div>` : `<p class="sub">This invoice is settled.</p>`}`,
  });
}

export function newInvoicePage({ shop, user, customers, flash }) {
  const opts = customers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.phone ? ` · ${esc(c.phone)}` : ''}</option>`).join('');
  const lineRow = (n) => `<div class="row c3" data-line="${n}">
      <div><label>Description</label><input name="description_${n}" placeholder="Monthly ration, December"></div>
      <div><label>Qty</label><input name="qty_${n}" type="number" step="0.5" min="0" value="${n === 1 ? 1 : ''}"></div>
      <div><label>Rate (₹)</label><input name="price_${n}" type="number" step="0.01" min="0" placeholder="0.00"></div>
    </div>`;
  return layout({
    title: 'New invoice', shop, user, active: '/invoices', flash, body: `
    <h1>New invoice</h1>
    <p class="sub">Writes a real invoice into the shop's book with the next number in the series. Nothing is sent to anyone.</p>
    <div class="panel"><form method="post" action="/invoices">
      <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
      <div class="row c2">
        <div><label>Customer</label><select name="customer_id" required>${opts}</select></div>
        <div><label>Due in days</label><input name="due_days" type="number" min="0" max="180" value="14"></div>
      </div>
      ${lineRow(1)}${lineRow(2)}${lineRow(3)}
      <div class="row"><div><label>Note</label><input name="note" placeholder="Optional, goes on the invoice"></div></div>
      <button type="submit">Create invoice</button>
    </form></div>`,
  });
}

export function customersPage({ shop, user, rows, flash }) {
  const body = rows.map((c) => `<tr>
      <td><a href="/customers/${esc(c.id)}">${esc(c.name)}</a></td>
      <td class="mono">${esc(c.phone || '·')}</td><td class="muted">${esc(c.kind || '')}</td>
      <td class="muted">${esc(c.notes || '')}</td>
      <td class="num">${c.outstanding_paise > 0 ? inr(c.outstanding_paise) : '·'}</td>
      <td class="num">${c.open_invoices}</td></tr>`).join('');
  return layout({
    title: 'Customers', shop, user, active: '/customers', flash, body: `
    <h1>Customers</h1>
    <p class="sub">${rows.length} on the book.</p>
    <table><thead><tr><th>Name</th><th>Phone</th><th>Kind</th><th>Note</th><th class="num">Outstanding</th><th class="num">Open invoices</th></tr></thead><tbody>${body}</tbody></table>
    <div class="panel"><h2 style="margin-top:0">Add a customer</h2>
      <form method="post" action="/customers">
        <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
        <div class="row c4">
          <div><label>Name</label><input name="name" required></div>
          <div><label>Phone</label><input name="phone" placeholder="+91..."></div>
          <div><label>Language</label><select name="language"><option value="hi">Hindi</option><option value="en">English</option></select></div>
          <div><label>Kind</label><select name="kind"><option>regular</option><option>wholesale</option><option>contractor</option></select></div>
        </div>
        <div class="row"><div><label>Note</label><input name="notes"></div></div>
        <button type="submit">Add customer</button>
      </form></div>`,
  });
}

export function customerPage({ shop, user, customer, invoices, payments, drafts, flash }) {
  const inv = invoices.map((i) => `<tr><td><a href="/invoices/${esc(i.number)}">${esc(i.number)}</a></td>
      <td>${esc(i.due_on)}</td><td><span class="tag ${esc(i.status)}">${esc(i.status.replace('_', ' '))}</span></td>
      <td class="num">${inr(i.amount_paise)}</td><td class="num">${inr(i.amount_paise - i.paid_paise)}</td></tr>`).join('')
    || `<tr><td colspan="5" class="muted">No invoices.</td></tr>`;
  const pay = payments.map((p) => `<tr><td>${esc(p.paid_on)}</td><td class="muted">${esc(p.mode || '')}</td><td class="num">${inr(p.amount_paise)}</td></tr>`).join('')
    || `<tr><td colspan="3" class="muted">No payments.</td></tr>`;
  const msgs = drafts.map((d) => `<tr><td>${esc(d.created_at)}</td><td>${esc(d.kind)}</td><td>${esc(d.status)}</td>
      <td class="mono" style="white-space:pre-wrap">${esc(String(d.body).slice(0, 160))}</td></tr>`).join('')
    || `<tr><td colspan="4" class="muted">No messages drafted or sent to this customer.</td></tr>`;
  return layout({
    title: customer.name, shop, user, active: '/customers', flash, body: `
    <h1>${esc(customer.name)}</h1>
    <p class="sub">${esc(customer.phone || 'no phone')} · ${esc(customer.kind || '')} · ${esc(customer.notes || '')}</p>
    <h2>Invoices</h2>
    <table><thead><tr><th>Number</th><th>Due</th><th>Status</th><th class="num">Total</th><th class="num">Outstanding</th></tr></thead><tbody>${inv}</tbody></table>
    <h2>Payments</h2>
    <table><thead><tr><th>Paid on</th><th>Mode</th><th class="num">Amount</th></tr></thead><tbody>${pay}</tbody></table>
    <h2>Messages</h2>
    <table><thead><tr><th>Created</th><th>Kind</th><th>Status</th><th>Body</th></tr></thead><tbody>${msgs}</tbody></table>`,
  });
}

export function stockPage({ shop, user, rows, flash }) {
  const body = rows.map((s) => `<tr>
      <td class="mono">${esc(s.sku)}</td><td>${esc(s.name)}</td>
      <td class="num">${s.qty_on_hand} ${esc(s.unit || '')}</td><td class="num">${s.reorder_point}</td>
      <td>${s.below_reorder ? '<span class="tag open">reorder</span>' : '<span class="tag paid">ok</span>'}</td>
      <td class="num">${inr(s.cost_paise || 0)}</td><td class="muted">${esc(s.supplier || 'unassigned')}</td>
      <td><form method="post" action="/stock/${esc(s.sku)}/qty" style="display:flex;gap:6px;margin:0">
        <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
        <input name="qty" type="number" step="0.5" min="0" value="${s.qty_on_hand}" style="width:90px">
        <button class="ghost" style="padding:5px 10px">Set</button></form></td></tr>`).join('');
  return layout({
    title: 'Stock', shop, user, active: '/stock', flash, body: `
    <h1>Stock</h1>
    <p class="sub">Quantities as the shop last counted them. Nothing here reads a vendor system.</p>
    <table><thead><tr><th>SKU</th><th>Item</th><th class="num">On hand</th><th class="num">Reorder at</th><th>State</th><th class="num">Cost</th><th>Supplier</th><th></th></tr></thead><tbody>${body}</tbody></table>
    <div class="panel"><h2 style="margin-top:0">Add a stock line</h2>
      <form method="post" action="/stock">
        <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
        <div class="row c4">
          <div><label>SKU</label><input name="sku" required></div>
          <div><label>Name</label><input name="name" required></div>
          <div><label>Qty</label><input name="qty" type="number" step="0.5" min="0" value="0"></div>
          <div><label>Reorder at</label><input name="reorder_point" type="number" step="0.5" min="0" value="0"></div>
        </div>
        <div class="row c2">
          <div><label>Unit</label><input name="unit" value="piece"></div>
          <div><label>Cost (₹)</label><input name="cost" type="number" step="0.01" min="0" value="0"></div>
        </div>
        <button type="submit">Add line</button>
      </form></div>`,
  });
}

export function suppliersPage({ shop, user, suppliers, rates, flash }) {
  const sup = suppliers.map((s) => `<tr><td>${esc(s.name)}</td><td class="mono">${esc(s.phone || '·')}</td>
      <td class="muted">${esc(s.notes || '')}</td></tr>`).join('');
  const rateRows = rates.map((r) => `<tr><td class="mono">${esc(r.sku)}</td><td>${esc(r.supplier)}</td>
      <td class="num">${inr(r.rate_paise)}</td><td class="muted">${esc(r.quoted_on || '')}</td></tr>`).join('');
  const supOpts = suppliers.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
  return layout({
    title: 'Suppliers', shop, user, active: '/suppliers', flash, body: `
    <h1>Suppliers</h1>
    <p class="sub">Rates here are what someone typed in from a quote. A supplier with no rate is unknown, not expensive.</p>
    <table><thead><tr><th>Supplier</th><th>Phone</th><th>Note</th></tr></thead><tbody>${sup}</tbody></table>
    <h2>Rates on file</h2>
    <table><thead><tr><th>SKU</th><th>Supplier</th><th class="num">Rate</th><th>Quoted</th></tr></thead><tbody>${rateRows || '<tr><td colspan="4" class="muted">No rates yet.</td></tr>'}</tbody></table>
    <div class="panel"><h2 style="margin-top:0">Record a quoted rate</h2>
      <form method="post" action="/suppliers/rates">
        <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
        <div class="row c4">
          <div><label>Supplier</label><select name="supplier_id" required>${supOpts}</select></div>
          <div><label>SKU</label><input name="sku" required placeholder="RICE-5"></div>
          <div><label>Rate (₹)</label><input name="rate" type="number" step="0.01" min="0.01" required></div>
          <div><label>Quoted on</label><input name="quoted_on" type="date" value="${ymd()}"></div>
        </div>
        <button type="submit">Save rate</button>
      </form></div>
    <div class="panel"><h2 style="margin-top:0">Add a supplier</h2>
      <form method="post" action="/suppliers">
        <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
        <div class="row c3"><div><label>Name</label><input name="name" required></div>
        <div><label>Phone</label><input name="phone"></div>
        <div><label>Note</label><input name="notes"></div></div>
        <button type="submit">Add supplier</button>
      </form></div>`,
  });
}

export function automationPage({ shop, user, active, flash, rules, runs, log, mode, runnerSeen }) {
  const ruleRows = rules.map((r) => {
    const last = r.last;
    const tagClass = !last ? '' : last.outcome === 'dry_run' ? 'part_paid' : last.outcome === 'error' ? 'open' : last.outcome === 'switched_off' ? '' : 'paid';
    return `<tr>
      <td class="mono">${esc(r.id)}</td>
      <td><span class="tag">${esc(r.vertical || '')}</span> ${esc(r.title)}<div class="muted mono" style="font-size:12px">${esc(r.schedule_text)}${r.on_clock ? '' : ' (no clock: it fires on an event)'} \u00b7 calls <span class="mono">${esc(r.tool)}</span></div></td>
      <td>${last ? `<span class="tag ${tagClass}">${esc(last.outcome)}</span><div class="muted" style="font-size:12px">${esc(last.ran_at)}</div>` : '<span class="muted">never</span>'}</td>
      <td>${r.enabled ? '<span class="tag paid">on</span>' : '<span class="tag open">off</span>'}</td>
      <td><form method="post" action="/automation/toggle" style="margin:0">
        <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
        <input type="hidden" name="rule_id" value="${esc(r.id)}">
        <input type="hidden" name="enabled" value="${r.enabled ? '0' : '1'}">
        <button class="ghost" style="padding:5px 10px;font-size:12px">${r.enabled ? 'Switch off' : 'Switch on'}</button>
      </form></td>
    </tr>`;
  }).join('');

  const runRows = runs.length ? runs.map((r) => `<tr>
      <td class="mono" style="white-space:nowrap">${esc(r.ran_at)}</td>
      <td class="mono">${esc(r.rule_id)}</td>
      <td><span class="tag ${r.outcome === 'dry_run' ? 'part_paid' : r.outcome === 'error' ? 'open' : 'paid'}">${esc(r.outcome)}</span></td>
      <td class="muted">${esc(r.detail || '')}</td>
    </tr>`).join('') : '<tr><td colspan="4" class="muted">No rule has run yet.</td></tr>';

  const logLines = log.length ? log.map((l) => `<div class="mono" style="font-size:12.5px;padding:2px 0"><span class="muted">${esc(l.ts)}</span> <span class="tag ${l.kind === 'ran' ? 'paid' : l.kind === 'dry_run' ? 'part_paid' : l.kind === 'error' ? 'open' : ''}">${esc(l.kind)}</span> ${esc(l.line)}</div>`).join('')
    : '<div class="muted">The runner has not started yet. Start it with <span class="mono">sangati runner</span>.</div>';

  const body = `
<h1>Automation lane</h1>
<p class="sub">The rules that work without anyone asking. A separate runner process owns the clock: it ticks, asks which rules are due, and runs them.
Right now it is <strong>${esc(mode)}</strong>${runnerSeen ? ` \u00b7 last line written ${esc(runnerSeen)}` : ''}.</p>
${flash ? '' : ''}
<div class="cards" style="grid-template-columns:repeat(3,1fr)">
  <div class="card"><div class="k">Rules here</div><div class="v">${rules.length}</div><div class="muted" style="font-size:12px">every vertical, AUTO only</div></div>
  <div class="card"><div class="k">Runs recorded</div><div class="v">${runs.length}</div><div class="muted" style="font-size:12px">last ${runs.length} shown below</div></div>
  <div class="card"><div class="k">Runner mode</div><div class="v" style="font-size:18px">${esc(mode)}</div><div class="muted" style="font-size:12px">dry run writes nothing</div></div>
</div>

<h2>The rules and their switches</h2>
<table><thead><tr><th>rule</th><th>what it does</th><th>last run</th><th>switch</th><th></th></tr></thead><tbody>${ruleRows}</tbody></table>

<h2>What the runner saw and did</h2>
<div class="panel mono" style="font-size:12.5px">${logLines}</div>

<h2>Recent rule runs</h2>
<table><thead><tr><th>when</th><th>rule</th><th>outcome</th><th>detail</th></tr></thead><tbody>${runRows}</tbody></table>

<div class="panel">
  <div class="muted" style="font-size:13px;margin-bottom:10px">The owner can run what is due by hand. A dry run records that the rule was due and writes nothing else.</div>
  <form method="post" action="/automation/run" style="display:flex;gap:10px;margin:0">
    <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
    <button class="ghost" name="mode" value="dry" type="submit">Run due rules (dry run)</button>
    <button name="mode" value="live" type="submit">Run due rules for real</button>
  </form>
</div>`;

  return layout({ title: 'Automation', shop, user, active, body });
}

export function connectorsPage({ shop, user, active, flash, sources, runs, lastRun, files, entities }) {
  const srcRows = sources.length ? sources.map((s) => `<tr>
      <td class="mono">${esc(s.key)}</td><td>${esc(s.kind)}</td><td>${esc(s.label)}</td>
      <td>${s.last_sync_at ? `<span class="tag paid">synced</span><div class="muted" style="font-size:12px">${esc(s.last_sync_at)}</div>` : '<span class="tag">never</span>'}</td>
      <td class="muted">${esc(s.last_mode || '')}</td>
    </tr>`).join('') : '<tr><td colspan="5" class="muted">Nothing has been imported yet. Every row on the book was typed in here.</td></tr>';

  const runRows = runs.length ? runs.map((r) => `<tr>
      <td class="mono" style="white-space:nowrap">${esc(r.started_at)}</td>
      <td class="mono">${esc(r.source_key)}</td><td>${esc(r.entity)}</td>
      <td><span class="tag ${r.mode === 'commit' ? 'paid' : 'part_paid'}">${esc(r.mode)}</span></td>
      <td class="num">+${r.created} ~${r.updated} =${r.unchanged}</td>
      <td class="num">${r.problems ? `<span class="tag open">${r.problems}</span>` : '0'}</td>
    </tr>`).join('') : '<tr><td colspan="6" class="muted">No import has run.</td></tr>';

  const preview = lastRun ? `<h2>Last run: ${esc(lastRun.entity)} from ${esc(lastRun.source?.label || lastRun.source?.key || '')}</h2>
    <div class="cards" style="grid-template-columns:repeat(4,1fr)">
      <div class="card"><div class="k">Would create</div><div class="v">${lastRun.would?.create ?? 0}</div></div>
      <div class="card"><div class="k">Would update</div><div class="v">${lastRun.would?.update ?? 0}</div></div>
      <div class="card"><div class="k">Unchanged</div><div class="v">${lastRun.would?.unchanged ?? 0}</div></div>
      <div class="card ${lastRun.problems?.length ? 'warn' : ''}"><div class="k">Problems</div><div class="v">${lastRun.problems?.length ?? 0}</div></div>
    </div>
    <p class="sub" style="margin-top:10px">${lastRun.mode === 'commit' ? '<strong>Committed.</strong> These rows are in the shop\'s book now.' : '<strong>Dry run.</strong> Nothing was written to the book.'} Read at ${esc(lastRun.sync_at || '')}.</p>
    ${(lastRun.problems || []).length ? `<table style="margin-bottom:14px"><thead><tr><th>row</th><th>field</th><th>why it was not read</th></tr></thead><tbody>${lastRun.problems.map((p) => `<tr><td class="num">${esc(p.row)}</td><td class="mono">${esc(p.field || '')}</td><td>${esc(p.reason)}</td></tr>`).join('')}</tbody></table>` : ''}
    <table><thead><tr><th>what</th><th>key</th><th>fields</th></tr></thead><tbody>${(lastRun.preview || []).map((p) => `<tr>
      <td><span class="tag ${p.action === 'create' ? 'paid' : p.action === 'update' ? 'part_paid' : ''}">${esc(p.action)}</span></td>
      <td class="mono">${esc(p.key)}</td>
      <td class="mono" style="font-size:12px">${esc(JSON.stringify(p.fields || p.changes || {}))}</td></tr>`).join('')}</tbody></table>` : '';

  const body = `
<h1>Where the books come from</h1>
<p class="sub">A shop's books already live somewhere. Every source maps into the same five things: customers, invoices, payments, stock, suppliers. The tools read our store, never the file.</p>
<div class="cards" style="grid-template-columns:repeat(3,1fr)">
  <div class="card"><div class="k">Sources</div><div class="v">${sources.length}</div></div>
  <div class="card"><div class="k">Last sync</div><div class="v" style="font-size:16px">${esc(sources.filter((s) => s.last_sync_at).map((s) => s.last_sync_at).sort().pop() || 'never')}</div></div>
  <div class="card"><div class="k">Imports recorded</div><div class="v">${runs.length}</div></div>
</div>

<h2>Sources</h2>
<table><thead><tr><th>key</th><th>kind</th><th>label</th><th>last sync</th><th>last mode</th></tr></thead><tbody>${srcRows}</tbody></table>

<div class="panel">
  <h2 style="margin-top:0">Run an import</h2>
  <p class="sub">A dry run shows exactly what would be created and changed, and writes nothing to the book. The commit writes it and leaves an audit row. Importing the same file twice creates nothing the second time.</p>
  <form method="post" action="/connectors/run">
    <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
    <div class="row c3">
      <div><label>File</label><select name="file">${files.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select></div>
      <div><label>Entity</label><select name="entity">${entities.map((e) => `<option value="${esc(e)}">${esc(e)}</option>`).join('')}</select></div>
      <div><label>Mapping</label><select name="mapping"><option value="vyapar">vyapar.json</option><option value="tally">tally.json</option></select></div>
    </div>
    <div style="display:flex;gap:10px">
      <button class="ghost" name="mode" value="dry" type="submit">Dry run</button>
      <button name="mode" value="commit" type="submit">Commit the import</button>
    </div>
  </form>
</div>

${preview}

<h2>Import history</h2>
<table><thead><tr><th>when</th><th>source</th><th>entity</th><th>mode</th><th class="num">+create ~update =same</th><th class="num">problems</th></tr></thead><tbody>${runRows}</tbody></table>`;

  return layout({ title: 'Connectors', shop, user, active, body });
}

export function messagesPage({ shop, user, outbox, enquiries, purchaseOrders, drafts = [], fills = [], regs = [] }) {
  const drf = drafts.map((d) => `<tr>
      <td class="mono">${esc(d.created_at)}</td>
      <td>${esc(d.customer_name || d.to_handle || '')}<div class="muted mono" style="font-size:12px">${esc(d.to_handle || '')}</div></td>
      <td class="muted mono" style="font-size:12px">${esc(d.created_by || '')}</td>
      <td class="mono" style="white-space:pre-wrap">${esc(String(d.body || '').slice(0, 220))}</td>
      <td><form method="post" action="/messages/send" style="margin:0">
        <input type="hidden" name="_csrf" value="${esc(user.csrf)}">
        <input type="hidden" name="draft_id" value="${esc(d.id)}">
        <button style="padding:5px 10px;font-size:12px">Approve and send</button>
      </form></td>
    </tr>`).join('') || `<tr><td colspan="5" class="muted">No draft is waiting.</td></tr>`;
  const out = outbox.map((o) => `<tr><td>${esc(o.created_at)}</td><td class="mono">${esc(o.to_handle || '')}</td>
      <td>${esc(o.transport)}</td><td><span class="tag">${esc(o.status)}</span></td>
      <td class="mono" style="white-space:pre-wrap">${esc(String(o.body || '').slice(0, 220))}</td></tr>`).join('')
    || `<tr><td colspan="5" class="muted">Nothing has been sent yet.</td></tr>`;
  const enq = enquiries.map((e) => `<tr><td>${esc(e.created_at)}</td><td>${esc(e.customer_name)}</td>
      <td class="muted">${esc(e.message)}</td><td class="mono" style="white-space:pre-wrap">${esc(String(e.reply_draft || '').slice(0, 160))}</td></tr>`).join('')
    || `<tr><td colspan="4" class="muted">No enquiries logged.</td></tr>`;
  const po = purchaseOrders.map((p) => `<tr><td class="mono">${esc(p.po_number)}</td><td>${esc(p.supplier_name)}</td>
      <td class="num">${inr(p.total_paise || 0)}</td><td><span class="tag">${esc(p.status)}</span></td><td class="muted">${esc(p.created_at)}</td></tr>`).join('')
    || `<tr><td colspan="5" class="muted">No purchase orders drafted.</td></tr>`;
  return layout({
    title: 'Messages', shop, user, active: '/messages', body: `
    <h1>Messages</h1>
    <p class="sub">What the tools drafted, what went to the outbox, and the purchase orders waiting to be sent.</p>
    <h2>Drafted, waiting for a yes</h2>
    <p class="sub" style="margin:-6px 0 10px">The rules and the tools write the words here. Nothing goes out until the owner taps send, and the tap is the approval the gate records.</p>
    <table><thead><tr><th>Drafted</th><th>To</th><th>Written by</th><th>Words</th><th></th></tr></thead><tbody>${drf}</tbody></table>
    <h2>Forms filled, and people registered</h2>
    <p class="sub" style="margin:-6px 0 10px">A form is filled from the answers on hand and shown before anything is submitted. A registration is created only after the owner's yes, and it keeps the consent the person gave.</p>
    <table style="margin-bottom:14px"><thead><tr><th>Filled</th><th>Form</th><th>Answers</th><th>Missing or refused</th></tr></thead><tbody>${fills.length ? fills.map((f) => `<tr>
        <td class="mono" style="white-space:nowrap">${esc(f.filled_at)}</td>
        <td>${esc(f.form_name)}</td>
        <td class="mono" style="font-size:12px">${esc(Object.entries(JSON.parse(f.answers_json || '{}')).map(([k, v]) => `${k}: ${v}`).join(' | '))}</td>
        <td class="muted" style="font-size:12px">${esc([...JSON.parse(f.missing_json || '[]').map((m) => `missing ${m.label}`), ...JSON.parse(f.refused_json || '[]').map((r) => `refused ${r.key}: ${r.reason}`)].join('; ') || 'none')}</td>
      </tr>`).join('') : '<tr><td colspan="4" class="muted">No form has been filled.</td></tr>'}</tbody></table>
    <table><thead><tr><th>Registered</th><th>Person</th><th>Event</th><th>Consent</th></tr></thead><tbody>${regs.length ? regs.map((r) => `<tr>
        <td class="mono" style="white-space:nowrap">${esc(r.created_at)}</td>
        <td>${esc(r.person_name)}<div class="muted mono" style="font-size:12px">${esc(r.phone || r.email || '')}</div></td>
        <td>${esc(r.event)}</td>
        <td class="muted" style="font-size:12px">${r.consent ? 'yes' : 'no'}: ${esc(String(r.consent_text || '').slice(0, 120))}</td>
      </tr>`).join('') : '<tr><td colspan="4" class="muted">Nobody is registered.</td></tr>'}</tbody></table>
    <h2>Sent or queued</h2>
    <table><thead><tr><th>Created</th><th>To</th><th>Transport</th><th>Status</th><th>Body</th></tr></thead><tbody>${out}</tbody></table>
    <h2>Enquiries</h2>
    <table><thead><tr><th>When</th><th>Who</th><th>Asked</th><th>Reply drafted</th></tr></thead><tbody>${enq}</tbody></table>
    <h2>Purchase orders</h2>
    <table><thead><tr><th>PO</th><th>Supplier</th><th class="num">Estimate</th><th>Status</th><th>Drafted</th></tr></thead><tbody>${po}</tbody></table>`,
  });
}
