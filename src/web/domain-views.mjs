// The pages for the five domains that are not the shop's billing book.
//
// One renderer, a spec per page: cards at the top, then tables, then the forms
// that write. Everything is read from the domain's own store module, the same
// module its MCP tools call, so a page and a tool cannot drift apart.

import { esc, layout } from './views.mjs';

export { esc };

export function table({ heading, note = null, columns, rows, empty }) {
  const head = columns.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('');
  const body = rows.length
    ? rows.map((r) => `<tr>${r.map((cell, i) => `<td class="${columns[i]?.num ? 'num' : ''}">${cell === null || cell === undefined ? '<span class="muted">-</span>' : cell}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${columns.length}" class="muted">${esc(empty || 'Nothing here yet.')}</td></tr>`;
  return `<h2>${esc(heading)}</h2>${note ? `<p class="sub">${esc(note)}</p>` : ''}
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

export function cards(items) {
  if (!items.length) return '';
  return `<div class="cards">${items.map((c) => `<div class="card ${c.warn ? 'warn' : ''}"><div class="k">${esc(c.k)}</div><div class="v">${esc(c.v)}</div>${c.sub ? `<div class="muted" style="font-size:12px;margin-top:2px">${esc(c.sub)}</div>` : ''}</div>`).join('')}</div>`;
}

function field(f) {
  const cls = f.width === 'half' ? 'c2' : '';
  let input;
  if (f.type === 'select') {
    input = `<select name="${esc(f.name)}">${(f.options || []).map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    input = `<textarea name="${esc(f.name)}" rows="3" placeholder="${esc(f.placeholder || '')}"></textarea>`;
  } else {
    input = `<input name="${esc(f.name)}" type="${esc(f.type || 'text')}" ${f.step ? `step="${esc(f.step)}"` : ''} placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''}>`;
  }
  return `<div class="row ${cls}"><div><label>${esc(f.label)}</label>${input}</div></div>`;
}

export function form({ action, title, note = null, fields, submit = 'Save' }) {
  return `<h2>${esc(title)}</h2>${note ? `<p class="sub">${esc(note)}</p>` : ''}
<div class="panel"><form method="post" action="${esc(action)}">${fields.map(field).join('')}<button type="submit">${esc(submit)}</button></form></div>`;
}

export function domainPage({ shop, user, active, title, subtitle, cardItems = [], sections = [], forms = [], flash = null, foot = null }) {
  // Every form on a domain page carries the session's token, the same one the
  // shop pages send.
  const csrf = user?.csrf || '';
  const signed = forms.map((f) => f.replace(/(<form[^>]*>)/, `$1<input type="hidden" name="_csrf" value="${esc(csrf)}">`));
  const body = `<h1>${esc(title)}</h1><p class="sub">${esc(subtitle)}</p>
${cards(cardItems)}
${sections.join('\n')}
${signed.join('\n')}
${foot ? `<p class="sub" style="margin-top:22px">${esc(foot)}</p>` : ''}`;
  return layout({ shop, user, active, title, body, flash });
}

export function tag(text, cls = '') {
  return `<span class="tag ${cls}">${esc(text)}</span>`;
}

export function money(paise) {
  const v = Number(paise || 0) / 100;
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
