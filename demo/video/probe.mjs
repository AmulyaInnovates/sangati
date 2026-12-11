// Look at what the seeded books actually contain, so a story's captions can use real
// numbers. Not part of the videos: a reading tool for whoever writes the stories.
import { freshBook, seedBook, Session } from './lib.mjs';

const plan = {
  finance: [
    ['manage_bills_and_payments', { op: 'list' }],
    ['track_expenses_and_subscriptions', { op: 'summary' }],
    ['understand_cash_flow_and_budgets', { months: 3 }],
  ],
  everyday: [
    ['read_what_expires_next', { days_ahead: 60 }],
    ['index_documents', { op: 'search', query: 'warranty' }],
    ['find_document', { query: 'warranty' }],
  ],
  people: [
    ['read_who_you_owe_a_reply', { older_than_days: 1 }],
    ['read_promises', {}],
  ],
  time: [
    ['read_what_slipped', {}],
    ['build_daily_brief', {}],
    ['find_free_slots', { duration_minutes: 60 }],
  ],
  health: [
    ['read_stored_record', { kind: 'report' }],
    ['compare_lab_values', { op: 'list' }],
    ['read_next_followup', {}],
  ],
};

for (const [vertical, calls] of Object.entries(plan)) {
  const book = freshBook(vertical);
  await seedBook(book);
  const s = await new Session(vertical, book).start();
  console.log(`\n===== ${vertical}`);
  for (const [name, args] of calls) {
    try {
      const env = await s.call(name, args);
      console.log(`\n--- ${name} ${JSON.stringify(args)}`);
      console.log(JSON.stringify(env.data).slice(0, 1400));
    } catch (e) {
      console.log(`\n--- ${name} FAILED: ${e.message}`);
    }
  }
  await s.close();
}
process.exit(0);
