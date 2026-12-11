// Paperwork and the people who fix things: fictional, dated from today so one
// policy is always close to expiry and one vendor has gone quiet.

import { run, get } from '../../shared/db.mjs';
import { addDays, nowIso, ymd } from '../../shared/time.mjs';

export function seedEveryday() {
  if (get('SELECT id FROM evd_vendors LIMIT 1')) return { skipped: true };

  const documents = [
    ['doc_insurance', 'Shop insurance policy', 'insurance', 21, 'fire, burglary, stock', 'New India Assurance. Covers stock up to 5 lakh.'],
    ['doc_licence', 'Shop licence (municipal)', 'licence', 58, 'municipal, shop', 'Renewal at the Sector 15 municipal office.'],
    ['doc_gst', 'GST registration certificate', 'registration', null, 'gst, tax', 'No expiry; the return dates matter, not this certificate.'],
    ['doc_warranty', 'Rice cooker warranty', 'warranty', 9, 'appliance, home', 'Two year warranty, bought from the Sector 15 market.'],
    ['doc_rent', 'Shop rent agreement', 'agreement', 240, 'rent, shop', 'Eleven month agreement, renewed every year.'],
  ];
  for (const [id, title, kind, days, tags, notes] of documents) {
    run('INSERT INTO evd_documents (id, title, kind, file_path, sha256, expires_on, tags, filed_at, notes) VALUES (?,?,?,?,?,?,?,?,?)',
      id, title, kind, null, null, days === null ? null : ymd(addDays(days)), tags, nowIso(), notes);
  }

  const vendors = [
    ['ven_plumber', 'Ramesh the plumber', 'plumber', '+919000000041', 'Sector 15', ymd(addDays(-40)), '300 per visit', 'Comes same day if called before noon.'],
    ['ven_electrician', 'Shakil electrician', 'electrician', '+919000000042', 'Sector 15, 16', ymd(addDays(-12)), '400 per visit plus parts', 'Fixed the shop wiring in November.'],
    ['ven_ac', 'Cool Air Services', 'ac repair', '+919000000043', 'Faridabad', ymd(addDays(-200)), 'starts at 600', 'Serviced the shop cooler last summer.'],
    ['ven_carpenter', 'Bhola carpenter', 'carpenter', '+919000000044', 'Ballabgarh', ymd(addDays(-95)), 'day rate 900', 'Made the counter shelves.'],
  ];
  for (const [id, name, trade, phone, area, lastUsed, rateNote, notes] of vendors) {
    run('INSERT INTO evd_vendors (id, name, trade, phone, area, last_used_on, rate_note, notes) VALUES (?,?,?,?,?,?,?,?)',
      id, name, trade, phone, area, lastUsed, rateNote, notes);
  }

  // One request drafted and sent, then nothing for three days: the "vendor silent"
  // case the automation lane is meant to catch.
  run('INSERT INTO evd_requests (id, vendor_id, vendor_name, problem, photo_paths, drafted_body, status, created_at, message_id) VALUES (?,?,?,?,?,?,?,?,?)',
    'req_ac_1', 'ven_ac', 'Cool Air Services', 'Shop ka cooler paani leak kar raha hai, photo bhej raha hoon.',
    '', 'Namaste, shop ka cooler paani leak kar raha hai. Kal shaam aa sakte hain? Photo bhej raha hoon.', 'sent', ymd(addDays(-3)), 'out_seed');

  // The household's own dates and money, so the deeper tools have true rows.
  const renewals = [
    ['ren_1', 'Two-wheeler insurance', 'insurance', 'ICICI Lombard', 'POL-88213', ymd(addDays(12)), 30, 187000, 'Renewed last year at the shop itself.'],
    ['ren_2', 'Fridge warranty', 'warranty', 'Croma', 'INV-77120', ymd(addDays(-40)), 30, null, 'Extended warranty ran out in October.'],
    ['ren_3', 'RO AMC', 'amc', 'Aqua Pure', null, ymd(addDays(48)), 15, 320000, 'Two services a year, filters included.'],
    ['ren_4', 'Shop rent agreement', 'licence', 'Sector 15 landlord', null, ymd(addDays(95)), 45, null, 'Needs stamp paper before it lapses.'],
  ];
  for (const [id, what, kind, party, reference, due, remind, amount, notes] of renewals) {
    run('INSERT INTO evd_renewals (id, what, kind, with_party, reference, due_on, remind_days, amount_paise, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, what, kind, party, reference, due, remind, amount, notes, nowIso());
  }

  const subscriptions = [
    ['sub_1', 'Jio postpaid', 74900, 'monthly', ymd(addDays(6)), 'Jio auto-debit on the shop number'],
    ['sub_2', 'Netflix', 64900, 'monthly', ymd(addDays(19)), 'Card ending 4412'],
    ['sub_3', 'Zoho Books', 899000, 'yearly', ymd(addDays(140)), 'Paid from the current account'],
    ['sub_4', 'Newspaper', 42000, 'monthly', ymd(addDays(2)), 'Cash to the boy'],
  ];
  for (const [id, service, amount, cycle, next, note] of subscriptions) {
    run('INSERT INTO evd_subscriptions (id, service, amount_paise, cycle, next_on, card_note, notes, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, service, amount, cycle, next, note, null, 'active', nowIso());
  }

  const notices = [
    ['ntc_1', 'school', 'Annual day participation form', 'Aarav ko dance mein bhejna hai ya nahi, form bhar ke bhejo.', ymd(addDays(-4)), ymd(addDays(3)), 'Fill and send the participation form'],
    ['ntc_2', 'society', 'Water tank cleaning on Sunday', 'Tank cleaning 10am se 2pm tak, paani band rahega.', ymd(addDays(-2)), ymd(addDays(5)), 'Store water for the day'],
    ['ntc_3', 'society', 'Maintenance for the quarter', 'Quarterly maintenance due at the office.', ymd(addDays(-10)), ymd(addDays(-2)), 'Pay the quarterly maintenance'],
  ];
  for (const [id, source, title, body, received, by, action] of notices) {
    run('INSERT INTO evd_notices (id, source, title, body, received_on, action_by, action, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, source, title, body, received, by, action, 'open', nowIso());
  }

  const deliveries = [
    ['dlv_1', 'Two ceiling fans', 'Flipkart', 'FMPP-88213', 'Ekart', ymd(addDays(-5)), ymd(addDays(1)), ymd(addDays(8)), 'For the shop front.'],
    ['dlv_2', 'School shoes', 'Amazon', 'AMZ-4471', 'Amazon Transport', ymd(addDays(-12)), ymd(addDays(-3)), ymd(addDays(2)), 'Size might be wrong, keep the box.'],
  ];
  for (const [id, item, vendor, tracking, carrier, ordered, expected, returnBy, notes] of deliveries) {
    run('INSERT INTO evd_deliveries (id, item, vendor, tracking_no, carrier, ordered_on, expected_on, return_by, status, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id, item, vendor, tracking, carrier, ordered, expected, returnBy, 'in_transit', notes, nowIso());
  }

  const list = [
    ['lst_1', 'Milk', '2 litre', 'weekly', ymd(addDays(-1)), ymd(addDays(-1))],
    ['lst_2', 'Gas cylinder', '1', 'monthly', ymd(addDays(4)), null],
    ['lst_3', 'Atta', '10 kg', 'monthly', ymd(addDays(-2)), ymd(addDays(-32))],
    ['lst_4', 'LED bulbs', '4', 'once', ymd(addDays(-1)), null],
  ];
  for (const [id, item, qty, cadence, next, lastBought] of list) {
    run('INSERT INTO evd_list (id, item, qty, cadence, next_on, last_bought_on, status, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, item, qty, cadence, next, lastBought, 'open', null, nowIso());
  }

  // One visit agreed with the electrician, so the "who is coming" read has a row.
  run('INSERT INTO evd_visits (id, vendor_id, vendor_name, when_at, note, created_at) VALUES (?,?,?,?,?,?)',
    'vis_1', 'ven_electrician', 'Shakil electrician', `${ymd(addDays(2))} 11:00`, 'Fix the shop board light.', nowIso());

  return {
    documents: documents.length, vendors: vendors.length, renewals: renewals.length,
    subscriptions: subscriptions.length, notices: notices.length, deliveries: deliveries.length, list: list.length,
  };
}
