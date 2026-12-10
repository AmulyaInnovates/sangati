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

  return { documents: documents.length, vendors: vendors.length };
}
