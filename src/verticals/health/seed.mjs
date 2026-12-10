// A fictional health record for the demo: three medicines, one visit note, one lab
// report, an appointment coming up and a follow-up due. Fictional, and stored only
// on this machine.

import { run, get } from '../../shared/db.mjs';
import { addDays, nowIso, ymd } from '../../shared/time.mjs';

export function seedHealth() {
  if (get('SELECT id FROM hlt_medicines LIMIT 1')) return { skipped: true };

  const medicines = [
    ['med_metformin', 'Metformin 500 mg', '1 tablet', 'after breakfast, after dinner', 'Dr Harpreet Kaur', ymd(addDays(-90)), null, 'For blood sugar. Do not skip on days the shop is busy.'],
    ['med_amlodipine', 'Amlodipine 5 mg', '1 tablet', 'morning', 'Dr Harpreet Kaur', ymd(addDays(-90)), null, 'For blood pressure.'],
    ['med_vitd', 'Vitamin D3 60000 IU', '1 sachet', 'Sunday morning', 'Dr Harpreet Kaur', ymd(addDays(-60)), ymd(addDays(30)), 'Weekly, for three months.'],
  ];
  for (const [id, name, dose, timing, prescriber, started, until, notes] of medicines) {
    run('INSERT INTO hlt_medicines (id, name, dose, timing, prescriber, started_on, until_on, notes) VALUES (?,?,?,?,?,?,?,?)',
      id, name, dose, timing, prescriber, started, until, notes);
  }

  const records = [
    ['rec_lab_1', 'lab_report', 'HbA1c and lipid profile', ymd(addDays(-24)), 'Dr Harpreet Kaur', 'Sector 16 Diagnostic Centre',
      'HbA1c 7.4 percent, up from 7.1 in June. Fasting glucose 142. LDL 118. Doctor said to keep the diet and continue Metformin, review in three months.'],
    ['rec_visit_1', 'visit_note', 'Visit note, 20 November', ymd(addDays(-21)), 'Dr Harpreet Kaur', 'Sector 16 Clinic',
      'Reported tiredness in the afternoon. Blood pressure 138/86. Doctor said sugar is slightly high, no change to medicines, walk 30 minutes daily, repeat HbA1c in three months, come back if dizziness.'],
  ];
  for (const [id, kind, title, taken, doctor, clinic, notes] of records) {
    run('INSERT INTO hlt_records (id, kind, title, taken_on, filed_at, file_path, sha256, doctor, clinic, notes) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, kind, title, taken, nowIso(), null, null, doctor, clinic, notes);
  }

  run('INSERT INTO hlt_appointments (id, doctor, clinic, at_time, reason, status, created_at, source, notes) VALUES (?,?,?,?,?,?,?,?,?)',
    'apt_kaur_1', 'Dr Harpreet Kaur', 'Sector 16 Clinic', `${ymd(addDays(9))} 18:30`, 'Review after the lab report', 'planned', nowIso(), 'phone_call', 'Slot given on the phone on a Tuesday evening.');

  run('INSERT INTO hlt_followups (id, doctor, due_on, reason, status, created_at) VALUES (?,?,?,?,?,?)',
    'fu_hba1c', 'Dr Harpreet Kaur', ymd(addDays(21)), 'Repeat HbA1c', 'open', nowIso());

  return { medicines: medicines.length, records: records.length, appointments: 1, followups: 1 };
}
