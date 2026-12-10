// Puts the health page in a state worth photographing: the 8am rule run once so the
// medicines carry the reminders it actually sets, and two lab reports whose numbers
// are written out so the page can show a real comparison. Run against the demo
// database.
//
//   node demo/seed-health-demo.mjs

import { all, ensureSeeded, run } from '../src/shared/db.mjs';
import * as store from '../src/verticals/health/store.mjs';
import { runRule } from '../src/shared/rules.mjs';

await ensureSeeded();

// Start the reminders from nothing, so what shows on the page is what the rule set.
run('DELETE FROM hlt_reminders');
run('DELETE FROM hlt_schedules');
const reminded = await runRule('health-medicine-times');
console.log('8am rule:', reminded.outcome, '-', String(reminded.detail).slice(0, 220));

const already = all("SELECT id FROM hlt_records WHERE title LIKE 'Sugar report, 8 December%'").length;
if (!already) {
  store.fileRecord({
    kind: 'lab_report', title: 'Sugar report, 1 December', takenOn: '2026-12-01',
    notes: 'HbA1c 8.1 % (4.0-5.6)\nFasting glucose 158 mg/dL (70-100)\nLDL cholesterol 132 mg/dL (50-130)',
  });
  store.fileRecord({
    kind: 'lab_report', title: 'Sugar report, 8 December', takenOn: '2026-12-08',
    notes: 'HbA1c 7.4 % (4.0-5.6)\nFasting glucose 142 mg/dL (70-100)\nLDL cholesterol 118 mg/dL (50-130)',
  });
  console.log('lab reports: 2 filed');
}
