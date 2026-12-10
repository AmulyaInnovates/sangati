// Tally, the direct way: an XML export instead of a CSV.
//
// Status in this build: the parser is written and has a test, the live path is
// not. Pulling from Tally means talking to a running Tally instance on the shop's
// own machine (Tally's HTTP gateway on port 9000, or an exported XML file), and
// that needs a machine with Tally installed. So `runTallyXml` refuses with
// TALLY_LOCAL_ONLY and says what it needs, rather than pretending.
//
// The parser is here so the shape is settled: one voucher becomes one invoice row
// in the same normalised form the CSV importer produces, and goes through the
// same diff and the same audit row.

import { runImport } from './importer.mjs';

export const TALLY_NEEDS = [
  'a machine with Tally installed and its HTTP gateway running (default http://127.0.0.1:9000)',
  'a Tally user with export rights',
  'the company name exactly as Tally holds it',
];

function tag(xml, name) {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
  return m ? m[1].trim() : null;
}

// Tally's voucher XML: one <VOUCHER> per voucher, with ledger entries inside.
// We read the sales vouchers and the party ledger named on them.
export function parseTallyXml(xml) {
  const vouchers = [];
  const problems = [];
  for (const m of String(xml).matchAll(/<VOUCHER[^>]*>([\s\S]*?)<\/VOUCHER>/gi)) {
    const body = m[1];
    const type = tag(body, 'VOUCHERTYPENAME') || tag(body, 'VCHTYPE');
    const number = tag(body, 'VOUCHERNUMBER') || tag(body, 'REFERENCE');
    const date = tag(body, 'DATE');
    const narration = tag(body, 'NARRATION');
    let party = null;
    let amount = null;
    for (const l of body.matchAll(/<ALLLEDGERENTRIES\.LIST>([\s\S]*?)<\/ALLLEDGERENTRIES\.LIST>/gi)) {
      const ledger = tag(l[1], 'LEDGERNAME');
      const amt = tag(l[1], 'AMOUNT');
      if (ledger && /debtor|debit/i.test(l[1]) && !party) party = ledger;
      if (amt && !amount) amount = amt;
      if (ledger && !party) party = ledger;
    }
    if (!/sales/i.test(type || '')) continue;
    if (!number || !party || !amount) {
      problems.push({ voucher: number || '(no number)', reason: 'missing a voucher number, a party ledger or an amount' });
      continue;
    }
    // Tally writes dates as YYYYMMDD.
    const issued = /^\d{8}$/.test(date || '') ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}` : null;
    vouchers.push({
      number, customer: party, amount: Number(amount), issued_on: issued, description: narration || 'Tally sales voucher',
    });
  }
  return { vouchers, problems };
}

// The live path. Written, not run: it needs the shop's Tally.
export function runTallyXml({ xml = null, mode = 'dry', mapping = null } = {}) {
  if (!xml) {
    return {
      ok: false,
      code: 'TALLY_LOCAL_ONLY',
      mode,
      message: `A direct Tally pull needs ${TALLY_NEEDS.join('; ')}. Nothing was read. Export the daybook as CSV and use the tally mapping instead, or pass an XML file to this path.`,
    };
  }
  const parsed = parseTallyXml(xml);
  if (!parsed.vouchers.length) {
    return { ok: false, code: 'TALLY_NOTHING_READ', mode, message: 'No sales voucher in that XML.', problems: parsed.problems };
  }
  const rows = [['Voucher No.', 'Party Ledger', 'Date', 'Amount', 'Narration'],
    ...parsed.vouchers.map((v) => [v.number, v.customer, v.issued_on || '', String(v.amount), v.description])];
  return runImport({
    sourceKey: 'tally-xml', sourceLabel: 'Tally XML export', kind: 'tally-xml', entity: 'invoices',
    mapping: mapping || { columns: { number: ['Voucher No.'], customer: ['Party Ledger'], issued_on: ['Date'], amount: ['Amount'], description: ['Narration'] } },
    rows, mode,
  });
}
