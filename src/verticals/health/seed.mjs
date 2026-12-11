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

  // The family, and one example of each new kind of row, so the deeper tools have
  // something true to read on a fresh install.
  const family = [
    ['mem_aarav', 'Aarav', 'son', ymd(addDays(-2200)), 'B+', 'Falls sick with fever every few months.'],
    ['mem_sunita', 'Sunita', 'mother', ymd(addDays(-16000)), 'O+', 'Blood pressure and knee pain.'],
  ];
  for (const [id, name, relation, dob, blood, notes] of family) {
    run('INSERT INTO hlt_members (id, name, relation, dob, blood_group, notes, created_at) VALUES (?,?,?,?,?,?,?)',
      id, name, relation, dob, blood, notes, nowIso());
  }

  const symptoms = [
    ['sym_1', null, null, 'afternoon headache', 4, ymd(addDays(-40)), '15:30', 'After lunch, eased with water.'],
    ['sym_2', null, null, 'afternoon headache', 6, ymd(addDays(-26)), '16:00', null],
    ['sym_3', null, null, 'afternoon headache', 5, ymd(addDays(-9)), '15:00', 'Two in one week.'],
    ['sym_4', 'mem_aarav', 'Aarav', 'fever', 6, ymd(addDays(-18)), null, 'Ran for two days, settled on its own.'],
    ['sym_5', 'mem_aarav', 'Aarav', 'fever', 5, ymd(addDays(-4)), null, null],
    ['sym_6', 'mem_sunita', 'Sunita', 'knee pain', 7, ymd(addDays(-12)), null, 'Worse on stairs.'],
  ];
  for (const [id, memberId, memberName, symptom, severity, on, at, notes] of symptoms) {
    run('INSERT INTO hlt_symptoms (id, member_id, member_name, symptom, severity, started_on, ended_on, at_time, notes, logged_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, memberId, memberName, symptom, severity, on, null, at, notes, nowIso());
  }

  // Two weeks of Metformin doses, one evening deliberately left unlogged so the
  // adherence read has a real gap to report rather than a perfect score.
  for (let i = 1; i <= 14; i += 1) {
    if (i === 4) continue;
    run('INSERT INTO hlt_doses (id, member_id, medicine_id, medicine_name, for_date, at_time, status, reason, logged_at) VALUES (?,?,?,?,?,?,?,?,?)',
      `dose_m_${i}`, null, 'med_metformin', 'Metformin 500 mg', ymd(addDays(-i)), i % 2 ? '09:00' : '21:00', 'taken', null, nowIso());
  }
  run('INSERT INTO hlt_doses (id, member_id, medicine_id, medicine_name, for_date, at_time, status, reason, logged_at) VALUES (?,?,?,?,?,?,?,?,?)',
    'dose_skip_1', null, 'med_metformin', 'Metformin 500 mg', ymd(addDays(-7)), '21:00', 'skipped', 'Was travelling, ate late.', nowIso());

  const vaccines = [
    ['vac_1', 'mem_aarav', 'Aarav', 'MMR', 1, ymd(addDays(-400)), null, 'Sector 16 Clinic', 'MMR-8841', null],
    ['vac_2', 'mem_aarav', 'Aarav', 'DTP booster', 2, null, ymd(addDays(20)), null, null, 'Due at the school health check.'],
    ['vac_3', null, null, 'Influenza', 1, null, ymd(addDays(-3)), null, null, 'Was due before the winter.'],
    ['vac_4', null, null, 'Tetanus', 1, ymd(addDays(-900)), null, 'Sector 16 Clinic', null, null],
  ];
  for (const [id, memberId, memberName, vaccine, doseNo, given, due, place, batch, notes] of vaccines) {
    run('INSERT INTO hlt_vaccines (id, member_id, member_name, vaccine, dose_no, given_on, due_on, place, batch, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id, memberId, memberName, vaccine, doseNo, given, due, place, batch, notes, nowIso());
  }

  const claims = [
    ['clm_1', null, null, 'Star Health', 'SH-4471-22', 'Sector 16 Diagnostic Centre', 4800000, null, ymd(addDays(-22)), 'pending', 'CLM-88213', 'Sugar and lipid panel, paid at the counter.'],
    ['clm_2', null, null, 'Star Health', 'SH-4471-22', 'Sector 16 Clinic', 1200000, 900000, ymd(addDays(-120)), 'settled', 'CLM-86104', 'Deducted for the consultation.'],
  ];
  for (const [id, memberId, memberName, insurer, policy, hospital, claimed, settled, filed, status, reference, notes] of claims) {
    run('INSERT INTO hlt_claims (id, member_id, member_name, insurer, policy_no, hospital, claimed_paise, settled_paise, filed_on, status, reference, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, memberId, memberName, insurer, policy, hospital, claimed, settled, filed, status, reference, notes, nowIso(), nowIso());
  }

  return {
    medicines: medicines.length, records: records.length, appointments: 1, followups: 1,
    family: family.length, symptoms: symptoms.length, doses: 14, vaccines: vaccines.length, claims: claims.length,
  };
}
