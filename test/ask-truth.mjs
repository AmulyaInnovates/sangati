#!/usr/bin/env node
// The words about asking match the code about asking.
//
// An A tool is not one thing. One that sends, spends or reaches another service
// stops for one yes. One that writes inside the owner's own book runs, is listed,
// and can be undone. The tool descriptions used to say "stops for one yes" for
// both, so a client was told a file would wait for a yes when it would not, and
// the page said nothing was written without one. This test reads every A tool's
// client description and refuses that claim.
//
//   node test/ask-truth.mjs

import { VERTICALS } from '../src/shared/verticals.mjs';
import { describeForClient } from '../src/shared/registry.mjs';

let pass = 0; const fails = [];
const ok = (name, cond, detail = '') => { if (cond) pass += 1; else fails.push(name + (detail ? ' :: ' + detail : '')); };

const acts = [];
for (const v of VERTICALS) {
  for (const t of v.tools || []) {
    if (String(t.scope).includes('A')) acts.push({ vertical: v.id, tool: t.name, text: describeForClient(t) });
  }
}

ok('there are A tools to check', acts.length > 20, String(acts.length));

const claims = acts.filter((a) => /stops? for one yes/i.test(a.text));
ok('no A tool tells a client it stops for a yes, when half of them do not', claims.length === 0,
  claims.slice(0, 4).map((c) => `${c.vertical}/${c.tool}`).join(', '));

const silent = acts.filter((a) => !/asks for one yes when it leaves your account/i.test(a.text));
ok('every A tool says where the yes applies and where it does not', silent.length === 0,
  silent.slice(0, 4).map((c) => `${c.vertical}/${c.tool}`).join(', '));

const undo = acts.filter((a) => !/can be undone/i.test(a.text));
ok('every A tool says an inside-book write can be undone', undo.length === 0,
  undo.slice(0, 4).map((c) => `${c.vertical}/${c.tool}`).join(', '));

// A read must not be dressed up as an act.
const reads = [];
for (const v of VERTICALS) for (const t of v.tools || []) if (t.scope === 'R') reads.push(describeForClient(t));
ok('a read tool is not told about a yes', reads.every((r) => !/asks for one yes/i.test(r)));

console.log(`${pass} ok, ${fails.length} failed`);
for (const f of fails) console.log('FAIL ' + f);
process.exit(fails.length ? 1 : 0);
