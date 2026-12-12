#!/usr/bin/env node
// The money arithmetic, checked against figures worked out by hand. A calculator
// that is quietly wrong is worse than no calculator, so each answer is held to an
// exact number rather than a shape.
//
//   node test/money-math.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-math-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { VERTICALS } = await import('../src/shared/verticals.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const vertical = VERTICALS.find((v) => v.id === 'finance');
const tool = vertical.tools.find((t) => t.name === 'money_math');
const grants = new ScopeSet(['finance:R']);
const call = (op, args) => dispatch({ vertical, tool, args: { op, ...args }, grants, caller: 'test' });

console.log('\nthe money arithmetic');

const emi = await call('emi', { amount: 500000, annual_rate: 11.5, months: 60 });
check('a 5,00,000 loan at 11.5% for 60 months is 10,996.30 a month', () => {
  assert(emi.status === 'ok', `${emi.status} ${emi.error && emi.error.code}`);
  assert(emi.data.monthly_payment.paise === 1099630, `got ${emi.data.monthly_payment.paise}`);
  // From the unrounded monthly payment: 10,996.2999… × 60 − 5,00,000.
  assert(emi.data.interest_paid.paise === 15977822, `interest ${emi.data.interest_paid.paise}`);
});

const simple = await call('simple_interest', { amount: 20000, annual_rate: 9, years: 3 });
check('simple interest on 20,000 at 9% for 3 years is 5,400', () => {
  assert(simple.data.interest.paise === 540000, `got ${simple.data.interest.paise}`);
  assert(simple.data.total.paise === 2540000, `total ${simple.data.total.paise}`);
});

const compound = await call('compound_interest', { amount: 100000, annual_rate: 8, years: 2, compounds_per_year: 4 });
check('1,00,000 at 8% compounded quarterly for 2 years is 1,17,165.94', () => {
  assert(compound.data.final_amount.paise === 11716594, `got ${compound.data.final_amount.paise}`);
});

const split = await call('split', { total: 1000, people: 3, tip_percent: 0 });
check('a 1,000 bill between 3 with no tip is 333.33 each and the last pays the rest', () => {
  assert(split.data.each_pays.paise === 33333, `got ${split.data.each_pays.paise}`);
  assert(/last person pays/.test(split.data.rounding), split.data.rounding);
});

const gstIn = await call('gst', { amount: 1180, rate: 18, includes_gst: true });
check('1,180 with 18% GST inside it is 1,000 before tax and 180 of GST', () => {
  assert(gstIn.data.before_gst.paise === 100000, `base ${gstIn.data.before_gst.paise}`);
  assert(gstIn.data.gst.paise === 18000, `gst ${gstIn.data.gst.paise}`);
});

const gstOn = await call('gst', { amount: 1000, rate: 18, includes_gst: false });
check('1,000 with 18% GST added is 1,180', () => {
  assert(gstOn.data.total.paise === 118000, `got ${gstOn.data.total.paise}`);
});

const discount = await call('discount', { price: 2000, discount_percent: 10, second_discount_percent: 10 });
check('two 10% discounts on 2,000 leave 1,620, not 1,600', () => {
  assert(discount.data.final_price.paise === 162000, `got ${discount.data.final_price.paise}`);
  assert(discount.data.effective_percent === 19, `effective ${discount.data.effective_percent}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
