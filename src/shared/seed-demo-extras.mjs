// The demo household, filled out.
//
// A read that comes back empty teaches nobody anything, and a tool whose own
// demo book is too thin for it looks broken. These rows top the demo book up so
// every read has something real to return. They are demo rows, with fixed ids,
// inserted only when absent, and only ever into the demo account's book.
import { get, run } from './db.mjs';
import { nowIso, ymd, addDays } from './time.mjs';

const has = (table, id) => Boolean(get(`SELECT 1 AS x FROM ${table} WHERE id = ?`, id));

export function seedDemoExtras() {
  const now = nowIso();
  const today = ymd();
  // addDays takes a number of days from a Date, and ymd turns that back into a date.
  const soon = (d) => ymd(addDays(d));
  const rows = [];

  const renewal = (id, what, kind, withParty, dueIn, amountPaise) => {
    if (has('evd_renewals', id)) return;
    run(`INSERT INTO evd_renewals (id, what, kind, with_party, reference, due_on, remind_days, amount_paise, notes, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, what, kind, withParty, null, soon(dueIn), 30, amountPaise, 'demo row', now);
    rows.push(`renewal ${what}`);
  };
  renewal('ren_demo_insurance', 'Shop insurance renewal', 'insurance', 'LIC of India', 21, 1240000);
  renewal('ren_demo_fire', 'Fire safety certificate', 'licence', 'Faridabad Fire Dept', 46, 350000);
  renewal('ren_demo_gst', 'GST registration renewal', 'licence', 'GST portal', 88, null);
  renewal('ren_demo_amc', 'Water purifier AMC', 'amc', 'Aquaguard service', 12, 240000);

  const notice = (id, source, title, body, receivedOn, actionBy, action) => {
    if (has('evd_notices', id)) return;
    run(`INSERT INTO evd_notices (id, source, title, body, received_on, action_by, action, status, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      id, source, title, body, receivedOn, actionBy, action, 'open', now);
    rows.push(`notice ${title}`);
  };
  notice('not_demo_school', 'school', 'Annual day consent form', 'Return the signed consent slip for the annual day on 18 Dec.', today, soon(6), 'Fill and return the consent slip');
  notice('not_demo_society', 'society', 'Water tank cleaning on Saturday', 'Water supply off from 9am to 2pm on Saturday.', today, soon(4), 'Store water for the morning');
  notice('not_demo_bank', 'bank', 'KYC re-verification due', 'Complete KYC at the branch or in the app by the end of the month.', today, soon(18), 'Complete KYC');

  const parcel = (id, item, vendor, carrier, tracking, expectedIn) => {
    if (has('evd_deliveries', id)) return;
    run(`INSERT INTO evd_deliveries (id, item, vendor, tracking_no, carrier, ordered_on, expected_on, return_by, status, notes, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id, item, vendor, tracking, carrier, today, soon(expectedIn), soon(expectedIn + 7), 'in_transit', 'demo row', now);
    rows.push(`parcel ${item}`);
  };
  parcel('del_demo_1', 'Stationery cartons (10)', 'Amazon Business', 'Amazon', 'AMZ-4471', 2);
  parcel('del_demo_2', 'Printer toner', 'Flipkart', 'Ekart', 'EK-9082', 5);

  const loan = (id, name, lender, principal, emi, months, paid) => {
    if (has('fin_loans', id)) return;
    run(`INSERT INTO fin_loans (id, name, lender, principal_paise, rate_bps, emi_paise, started_on, tenure_months, emis_paid, next_due_on, notes, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, name, lender, principal, 1050, emi, soon(-240), months, paid, soon(9), 'demo row', now);
    rows.push(`loan ${name}`);
  };
  loan('loan_demo_shop', 'Shop expansion loan', 'HDFC Bank', 30000000, 550000, 60, 18);
  loan('loan_demo_fridge', 'Deep freezer', 'Bajaj Finance', 6000000, 210000, 36, 8);

  const goal = (id, name, target, saved, byIn) => {
    if (has('fin_goals', id)) return;
    run(`INSERT INTO fin_goals (id, name, target_paise, saved_paise, by_on, monthly_plan_paise, notes, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      id, name, target, saved, soon(byIn), 500000, 'demo row', now, now);
    rows.push(`goal ${name}`);
  };
  goal('goal_demo_shop', 'Second shop deposit', 15000000, 4200000, 300);
  goal('goal_demo_school', "Daughter's school fees", 6000000, 1800000, 150);

  // Two more lab reports, so a comparison has two to compare.
  const report = (id, title, takenOn, notes) => {
    if (has('hlt_records', id)) {
      // Keep a demo report's numbers in the shape the reader parses, one per
      // line, so compare and trend have something to compare.
      run('UPDATE hlt_records SET notes = ? WHERE id = ?', notes, id);
      return;
    }
    run(`INSERT INTO hlt_records (id, kind, title, taken_on, filed_at, file_path, sha256, doctor, clinic, notes)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, 'lab_report', title, takenOn, now, null, null, 'Dr Harpreet Kaur', 'City Diagnostics', notes);
    rows.push(`report ${title}`);
  };
  // One value per line, in the shape the reader parses: "HbA1c 7.4 % (4.0-5.6)".
  report('rec_demo_lipid_aug', 'Lipid profile', soon(-120), [
    'HbA1c 7.6 % (4.0-5.6)',
    'LDL 138 mg/dL (50-100)',
    'Total cholesterol 214 mg/dL (125-200)',
    'HDL 46 mg/dL (40-60)',
    'Triglycerides 152 mg/dL (50-150)',
  ].join('\n'));
  report('rec_demo_lipid_nov', 'Lipid profile', soon(-18), [
    'HbA1c 7.4 % (4.0-5.6)',
    'LDL 121 mg/dL (50-100)',
    'Total cholesterol 196 mg/dL (125-200)',
    'HDL 49 mg/dL (40-60)',
    'Triglycerides 138 mg/dL (50-150)',
  ].join('\n'));

  const vendor = (id, name, trade, phone, area) => {
    if (has('evd_vendors', id)) return;
    run('INSERT INTO evd_vendors (id, name, trade, phone, area, last_used_on, rate_note, notes) VALUES (?,?,?,?,?,?,?,?)',
      id, name, trade, phone, area, soon(-40), 'Rs 400 a visit', 'demo row');
    rows.push(`vendor ${name}`);
  };
  vendor('ven_demo_plumber', 'Suresh the plumber', 'plumber', '+919000000021', 'Sector 15');
  vendor('ven_demo_electrician', 'Vinod electricals', 'electrician', '+919000000022', 'Main Market');
  if (!has('evd_visits', 'vis_demo_1')) {
    run('INSERT INTO evd_visits (id, vendor_id, vendor_name, when_at, note, created_at) VALUES (?,?,?,?,?,?)',
      'vis_demo_1', 'ven_demo_plumber', 'Suresh the plumber', soon(3), 'Leaking tap in the back room', now);
    rows.push('visit');
  }
  return rows;
}
