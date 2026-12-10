// Seed the demo shop. Fictional data: a kirana and stationery shop in Faridabad,
// six customers, eight invoices, eight stock lines. Amounts are stored in paise
// so nothing is ever a float.

import { run, setSetting, get } from '../../shared/db.mjs';
import { ymd, addDays, nowIso } from '../../shared/time.mjs';

export function seedBusiness() {
  const today = new Date();
  const d = (offset) => ymd(addDays(offset, today));
  const stamp = nowIso();

  setSetting('shop_name', 'Sharma General Store');
  setSetting('shop_phone', '+91 90000 00001');
  setSetting('owner_name', 'Rajesh Sharma');
  setSetting('shop_address', 'Shop 12, Sector 15 Market, Faridabad, Haryana 121007');
  setSetting('currency', 'INR');
  setSetting('shop_upi', 'sharma.general@okhdfcbank');
  setSetting('seeded_at', stamp);

  const customers = [
    ['c1', 'Ramesh Yadav', '+919000000011', 'hi', 'regular', 'Monthly ration on credit since 2021. Pays by cash.'],
    ['c2', 'Sunita Devi', '+919000000012', 'hi', 'regular', 'School teacher. Pays by UPI.'],
    ['c3', 'Vikram Singh', '+919000000013', 'en', 'contractor', 'Hardware contractor, buys in bulk.'],
    ['c4', 'Anjali Traders', '+919000000014', 'en', 'wholesale', 'Wholesale account, deals with Meena ji.'],
    ['c5', 'Imran Khan', '+919000000015', 'hi', 'regular', 'Runs a tea stall nearby.'],
    ['c6', 'Deepak Sharma', '+919000000016', 'en', 'regular', 'Pays on time, every time.'],
  ];
  for (const [id, name, phone, language, kind, notes] of customers) {
    run('INSERT INTO biz_customers (id, name, phone, language, kind, notes, created_at) VALUES (?,?,?,?,?,?,?)',
      id, name, phone, language, kind, notes, stamp);
  }

  // [id, number, customer, description, issued offset, due offset, amount, paid]
  const invoices = [
    ['i1', 'INV-2411', 'c1', 'Monthly ration, November', -55, -41, 485000, 0],
    ['i2', 'INV-2412', 'c2', 'Stationery for school, November', -38, -24, 230000, 0],
    ['i3', 'INV-2413', 'c3', 'Cement and hardware, site 3', -31, -17, 1240000, 400000],
    ['i4', 'INV-2414', 'c4', 'Wholesale order 118', -23, -9, 876000, 0],
    ['i5', 'INV-2415', 'c5', 'Tea, sugar and milk powder', -17, -3, 119000, 0],
    ['i6', 'INV-2416', 'c6', 'Monthly ration, November', -44, -30, 560000, 560000],
    ['i7', 'INV-2417', 'c1', 'Notebooks and pens', -19, -5, 315000, 0],
    ['i8', 'INV-2418', 'c4', 'Wholesale order 112', -69, -55, 1420000, 600000],
  ];
  for (const [id, number, cust, desc, issued, due, amount, paid] of invoices) {
    const status = paid >= amount ? 'paid' : paid > 0 ? 'part_paid' : 'open';
    run('INSERT INTO biz_invoices (id, number, customer_id, description, issued_on, due_on, amount_paise, paid_paise, status) VALUES (?,?,?,?,?,?,?,?,?)',
      id, number, cust, desc, d(issued), d(due), amount, paid, status);
    // One stored line per seeded invoice, so the invoice page and the draft tools
    // have something to show. Invoices created in the billing tool carry real lines.
    run('INSERT INTO biz_invoice_lines (id, invoice_id, description, qty, unit_price_paise, line_total_paise) VALUES (?,?,?,?,?,?)',
      `il_${id}`, id, desc, 1, amount, amount);
    if (paid > 0) {
      run('INSERT INTO biz_payments (id, invoice_id, paid_on, amount_paise, mode) VALUES (?,?,?,?,?)',
        `p_${id}`, id, d(due + 2), paid, paid === amount ? 'upi' : 'cash');
    }
  }

  const suppliers = [
    ['s1', 'Gupta Wholesale', '+919000000021', 'Delhi, delivers Tuesday and Friday.'],
    ['s2', 'Aggarwal Distributors', '+919000000022', 'Faridabad, next-day on staples.'],
    ['s3', 'Sharma Traders', '+919000000023', 'Ballabgarh, cheapest on oil.'],
  ];
  for (const [id, name, phone, notes] of suppliers) {
    run('INSERT INTO biz_suppliers (id, name, phone, notes) VALUES (?,?,?,?)', id, name, phone, notes);
  }

  const stock = [
    ['k1', 'RICE-5', 'Rice 5kg', 'bag', 4, 10, 38000, 's1'],
    ['k2', 'SUGAR-1', 'Sugar 1kg', 'kg', 32, 15, 4600, 's2'],
    ['k3', 'DAL-TOOR-1', 'Toor dal 1kg', 'kg', 18, 12, 14200, 's1'],
    ['k4', 'OIL-SUN-1', 'Sunflower oil 1L', 'litre', 6, 12, 14500, 's3'],
    ['k5', 'TEA-250', 'Tea 250g', 'packet', 24, 10, 13500, 's2'],
    ['k6', 'DET-1', 'Detergent 1kg', 'packet', 9, 8, 11000, 's2'],
    ['k7', 'NB-A5', 'Notebook A5', 'piece', 40, 20, 3500, 's1'],
    ['k8', 'LED-9', 'LED bulb 9W', 'piece', 3, 6, 8000, 's3'],
  ];
  for (const [id, sku, name, unit, qty, reorder, cost, supplier] of stock) {
    run('INSERT INTO biz_stock (id, sku, name, unit, qty, reorder_point, cost_paise, supplier_id) VALUES (?,?,?,?,?,?,?,?)',
      id, sku, name, unit, qty, reorder, cost, supplier);
  }

  const rates = [
    ['s1', 'RICE-5', 38000, d(-6)], ['s2', 'RICE-5', 39500, d(-4)], ['s3', 'RICE-5', 37200, d(-9)],
    ['s1', 'OIL-SUN-1', 14500, d(-6)], ['s2', 'OIL-SUN-1', 14900, d(-2)], ['s3', 'OIL-SUN-1', 14200, d(-11)],
    ['s1', 'LED-9', 8000, d(-8)], ['s2', 'LED-9', 7600, d(-3)],
  ];
  for (const [sid, sku, rate, quoted] of rates) {
    run('INSERT INTO biz_supplier_rates (supplier_id, sku, rate_paise, quoted_on) VALUES (?,?,?,?)', sid, sku, rate, quoted);
  }

  return { customers: customers.length, invoices: invoices.length, stock: stock.length };
}

export function reseed() {
  for (const t of ['biz_invoice_lines', 'biz_payments', 'biz_invoices', 'biz_customers', 'biz_suppliers', 'biz_stock', 'biz_supplier_rates', 'biz_enquiries', 'biz_drafts', 'biz_outbox']) {
    run(`DELETE FROM ${t}`);
  }
  run("DELETE FROM settings WHERE key IN ('shop_name','shop_phone','owner_name','shop_address','currency','seeded_at')");
  return seedBusiness();
}

export function shop() {
  return {
    name: get("SELECT value FROM settings WHERE key = 'shop_name'")?.value || 'Sharma General Store',
    phone: get("SELECT value FROM settings WHERE key = 'shop_phone'")?.value || null,
    owner: get("SELECT value FROM settings WHERE key = 'owner_name'")?.value || null,
    address: get("SELECT value FROM settings WHERE key = 'shop_address'")?.value || null,
  };
}
