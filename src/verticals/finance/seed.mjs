// Fictional money for the demo shop, dated relative to today so the cash-flow view
// always has a current month in it. Nothing here is a real bank record.

import { run, get } from '../../shared/db.mjs';
import { addDays, nowIso, ymd } from '../../shared/time.mjs';
import { categorise } from './categorise.mjs';
import { counterpartyOf } from './store.mjs';

function dayIn(monthOffset, day) {
  const d = new Date();
  const target = new Date(d.getFullYear(), d.getMonth() - monthOffset, day);
  return ymd(target);
}

export function seedFinance() {
  if (get('SELECT id FROM fin_transactions LIMIT 1')) return { skipped: true };

  const rows = [];
  const monthly = [
    ['RENT PAID TO LANDLORD SHARMA', -1800000, 3],
    ['BSES ELECTRICITY BILL', -187000, 7],
    ['NETFLIX INDIA', -64900, 9],
    ['JIO PREPAID RECHARGE', -23900, 11],
    ['UPI/SWIGGY/4412', -85000, 14],
    ['UPI/BLINKIT/8821', -124000, 18],
    ['CASH DEP GUPTA WHOLESALE', -2200000, 21],
    ['UPI/AMAZON PAY/9921', -215000, 24],
    ['UPI CREDIT FROM CUSTOMER DEEPAK', 560000, 26],
    ['UPI CREDIT FROM CUSTOMER ANJALI', 600000, 5],
  ];
  for (let m = 3; m >= 0; m -= 1) {
    for (const [desc, amount, day] of monthly) {
      let paise = amount;
      // One subscription goes up in the latest month, so the price-rise check has
      // something real to find instead of a made-up alert.
      if (desc === 'NETFLIX INDIA' && m === 0) paise = -69900;
      if (desc === 'UPI/AMAZON PAY/9921' && m === 1) paise = -198000;
      const posted = dayIn(m, day);
      const cat = categorise(desc);
      rows.push({
        id: `txn_${m}_${desc.slice(0, 8).replace(/[^a-z0-9]/gi, '')}_${day}`,
        posted_on: posted, description: desc, counterparty: counterpartyOf(desc),
        amount_paise: Math.abs(paise), direction: paise < 0 ? 'out' : 'in',
        category: cat === 'Uncategorised' ? null : cat,
        category_source: cat === 'Uncategorised' ? null : 'rule',
      });
    }
  }
  for (const r of rows) {
    run(`INSERT OR IGNORE INTO fin_transactions (id, posted_on, description, counterparty, amount_paise, direction, balance_paise, category, category_source, import_id, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      r.id, r.posted_on, r.description, r.counterparty, r.amount_paise, r.direction, null, r.category, r.category_source, 'seed', nowIso());
  }

  const bills = [
    ['bill_electricity', 'BSES Rajdhani', 'Electricity, November', 214000, dayIn(0, 28), 'due'],
    ['bill_broadband', 'Airtel Xstream Fiber', 'Broadband, December', 79900, dayIn(0, 24), 'due'],
    ['bill_insurance', 'LIC of India', 'Policy premium, quarterly', 620000, dayIn(0, 31), 'due'],
    ['bill_gas', 'Indane Gas', 'Two cylinders', 190000, dayIn(1, 12), 'paid'],
  ];
  for (const [id, vendor, desc, amount, due, status] of bills) {
    run(`INSERT OR IGNORE INTO fin_bills (id, vendor, description, amount_paise, issued_on, due_on, status, source, file_path, recorded_at, paid_on, note)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, vendor, desc, amount, dayIn(0, 1), due, status, 'typed', null, nowIso(), status === 'paid' ? dayIn(1, 10) : null, null);
  }

  const tariffs = [
    ['broadband', 'Jio Fiber', '30 Mbps unlimited', 39900, 'month', 'Faridabad'],
    ['broadband', 'Airtel Xstream Fiber', '40 Mbps unlimited', 49900, 'month', 'Faridabad'],
    ['broadband', 'Excitel', '100 Mbps unlimited', 45000, 'month', 'Faridabad'],
    ['electricity', 'DHBVN', 'Domestic slab, 200 units', 145000, 'month', 'Faridabad'],
    ['insurance', 'LIC of India', 'Jeevan Anand, 5 lakh cover', 620000, 'quarter', 'Faridabad'],
  ];
  for (const [category, provider, plan, price, unit, city] of tariffs) {
    run('INSERT OR IGNORE INTO fin_tariffs (id, category, provider, plan_name, price_paise, unit, city, read_on, note) VALUES (?,?,?,?,?,?,?,?,?)',
      `tar_${provider.replace(/\s+/g, '_').toLowerCase()}_${category}`, category, provider, plan, price, unit, city, ymd(addDays(-4)), 'Typed in from the provider page. Prices move; check the date.');
  }

  return { transactions: rows.length, bills: bills.length, tariffs: tariffs.length };
}
