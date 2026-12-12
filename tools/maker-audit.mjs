// The maker audit: every action, sorted by what a person gets from it.
const C = {
  business: {
    'invoices.unpaid':'R','invoices.draft':'W','invoices.create':'W','invoices.draft_from_text':'W','invoices.remind':'A','invoices.payment_link':'A',
    'customers.history':'R','customers.add':'W','customers.enquiry':'W','customers.top':'R',
    'stock.check':'R','stock.add_line':'W','stock.set_qty':'W','stock.shortfall':'R','stock.compare_rates':'R','stock.purchase_order':'A',
    'messages.broadcast':'A','messages.send_whatsapp':'W','messages.results':'R','messages.draft_email':'A','messages.send_email':'W',
    'forms.fill':'W','forms.register':'W',
    'documents.invoice':'F','documents.quote':'F','documents.receipt':'F','documents.statement':'F','documents.deck':'F','documents.challan':'F',
    'connect.google_read':'R','connect.google_write':'W','connect.zapier':'W','connect.list_read':'R','connect.list_append':'W','connect.fetch_page':'R',
  },
  finance: {
    'books.summary':'R','books.import':'W','books.categorise':'W','books.subscriptions':'R','books.transactions':'R','books.cash_flow':'R','books.forecast':'A','books.compare_providers':'R','books.close_month':'R','books.compare_months':'R',
    'bills.payables':'R','bills.list':'R','bills.add':'W','bills.remind':'A','bills.mark_paid':'W','bills.request_payment':'A','bills.payment_link':'A','bills.credit_note':'W','bills.credit_notes':'R',
    'gst.record':'W','gst.return':'R','gst.summary_file':'F','gst.gaps':'R',
    'receivables.ageing':'R','receivables.ageing_file':'F',
    'bank.suggest':'A','bank.match':'W',
    'loans.add':'W','loans.read':'R','loans.pay_emi':'W',
    'money_math.emi':'A','money_math.simple_interest':'A','money_math.compound_interest':'A','money_math.split':'A','money_math.gst':'A','money_math.discount':'A',
    'savings.add_goal':'W','savings.contribute':'W','savings.goals':'R','savings.set_aside_tax':'W','savings.tax_set_aside':'R',
    'documents.statement':'F','documents.deck':'F',
    'connect.zapier':'W','connect.list_read':'R','connect.list_append':'W','connect.fetch_page':'R',
  },
  time: {
    'calendar.read':'R','calendar.free_slots':'R','calendar.move':'W','calendar.focus':'W',
    'tasks.read':'R','tasks.add':'W','tasks.slipped':'R','tasks.overdue':'R',
    'week.plan':'A','week.planned_vs_done':'R','week.review':'A','week.today':'R','week.load':'R',
    'blocks.recurring':'W','blocks.protect':'W',
    'meeting_prep.person':'A',
    'documents.plan_file':'F','documents.review_file':'F',
    'connect.google_read':'R','connect.google_write':'W','connect.zapier':'W','connect.fetch_page':'R',
  },
  health: {
    'appointments.upcoming':'R','appointments.enquiry':'A','appointments.book':'W','appointments.followup':'A',
    'records.read':'R','records.file_text':'W','records.file':'W','records.last_visit':'R','records.compare':'R','records.read_values':'R','records.trend':'R','records.questions':'A','records.prepare_visit':'A',
    'medicines.list':'R','medicines.schedule':'W','medicines.set_reminders':'W','medicines.add':'W','medicines.log_dose':'W','medicines.adherence':'R','medicines.stop':'W',
    'symptoms.log':'W','symptoms.summary':'R','symptoms.pattern':'R',
    'family.read':'R','family.add':'W',
    'vaccines.add':'W','vaccines.due':'R',
    'claims.log':'W','claims.open':'W','claims.update':'W',
    'documents.visit_summary':'F','documents.medicine_sheet':'F','documents.claim_pack':'F',
    'connect.zapier':'W','connect.fetch_page':'R',
  },
  people: {
    'contacts.add':'W','contacts.read':'R','contacts.dates':'R','contacts.gaps':'R','contacts.remember':'W','contacts.remembered':'R',
    'messages.birthday':'A','messages.draft':'A','messages.draft_email':'A','messages.send_email':'W','messages.send':'W',
    'threads.owe_a_reply':'R','threads.drift':'R','threads.last_exchange':'R','threads.attention':'R',
    'promises.log':'W','promises.read':'R','promises.kept':'R','promises.overdue':'R',
    'intros.suggest':'A','intros.made':'W',
    'groups.create':'W','groups.read':'R',
    'connect.google_read':'R','connect.google_write':'W','connect.zapier':'W','connect.fetch_page':'R',
  },
  everyday: {
    'bills.read':'R','bills.add_from_photo':'W','bills.remind':'A','bills.pay':'A',
    'documents.expiring':'R','documents.find':'R','documents.file':'W','documents.index':'W','documents.index_one':'W','documents.index_search':'R','documents.notice_sheet':'F','documents.warranty_sheet':'F','documents.make':'F',
    'vendors.find':'R','vendors.register':'W','vendors.request':'A','vendors.book_visit':'W','vendors.visits':'R',
    'renewals.add':'W','renewals.read':'R','renewals.edit':'W','renewals.snooze':'W',
    'subscriptions.add':'W','subscriptions.read':'R','subscriptions.stop':'W',
    'notices.file':'W','notices.read':'R','notices.done':'W',
    'parcels.add':'W','parcels.read':'R','parcels.received':'W','parcels.returns':'W',
    'household_list.add':'W','household_list.read':'R','household_list.bought':'W',
    'forms.fill':'F',
    'letters.merge':'A',
    'links.ride':'A','links.search':'A','links.platforms':'R',
    'connect.draft_email':'A','connect.send_email':'W','connect.fill_form':'W','connect.google_read':'R','connect.google_write':'W','connect.zapier':'W','connect.payment_link':'A','connect.list_read':'R','connect.list_append':'W','connect.fetch_page':'R',
  },
  education: {
    'syllabus.add':'W','syllabus.read':'R','syllabus.revise':'F','syllabus.coverage':'R','syllabus.gaps':'R',
    'papers.add':'W','papers.find':'R','papers.mark':'W','papers.trend':'R','papers.make':'F','papers.key':'F',
    'exams.add':'W','exams.add_work':'W','exams.read':'R','exams.plan':'A','exams.revise':'W','exams.slipped':'R','exams.sheet':'A','exams.marksheet':'F','exams.move':'W','exams.clashes':'R','exams.countdown':'R',
  },
};
const { VERTICALS } = await import('../src/shared/verticals.mjs');
const makers = {};
let bad = [];
const rows = [];
for (const v of VERTICALS) {
  const t = { F: 0, W: 0, R: 0, A: 0 }; const names = [];
  for (const tool of v.tools) {
    const ops = Array.isArray(tool.ops) && tool.ops.length ? tool.ops : [tool.name];
    for (const op of ops) {
      const k = `${tool.name}.${op}`;
      const c = C[v.id][k];
      if (!c) { bad.push(`${v.id}:${k}`); continue; }
      t[c] += 1;
      if (c === 'F') names.push(k);
    }
  }
  const total = t.F + t.W + t.R + t.A;
  rows.push({ area: v.id, total, ...t });
  makers[v.id] = names;
}
console.log(rows.map((r) => `${r.area.padEnd(10)} ${String(r.total).padStart(3)} total | file ${String(r.F).padStart(2)} | record ${String(r.W).padStart(2)} | read ${String(r.R).padStart(2)} | advise ${String(r.A).padStart(2)}`).join('\n'));
const sum = rows.reduce((a, r) => ({ total: a.total + r.total, F: a.F + r.F, W: a.W + r.W, R: a.R + r.R, A: a.A + r.A }), { total: 0, F: 0, W: 0, R: 0, A: 0 });
console.log(`\nTOTAL ${sum.total} | file ${sum.F} | record ${sum.W} | read ${sum.R} | advise ${sum.A}`);
if (bad.length) console.log('\nUNCLASSIFIED:', bad.join(', '));
console.log('\n' + JSON.stringify(makers, null, 1));
