// An approval has to read like something a person would say, and the page has to
// know which ones still matter. Both come from the record itself, never from a
// second description of it.
import { sentenceFor, outcomeFor } from '../src/shared/approval-sentence.mjs';

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

const base = { id: 'apr_1', vertical: 'health', tool: 'documents', action: 'make_visit_summary', recipient: 'your document store', channel: 'file', words: 'Make the visit summary covering 4 months.', expires_at: '2999-01-01T00:00:00+05:30', status: 'pending' };

const s = sentenceFor(base);
ok('a bound sentence is shown exactly as bound', s.sentence === 'Make the visit summary covering 4 months.', s.sentence);
ok('a document says nothing leaves the account', /Nothing leaves your account/.test(s.why), s.why);
ok('a document is not page-only', s.page_required === false);
ok('a live approval is not expired', s.expired === false);

const mail = sentenceFor({ ...base, tool: 'messages', action: 'send_email', recipient: 'customer@example.com', channel: 'email', words: 'Subject: Invoice INV-2418: 8,200 due on 17 October\n\nHello Anjali Traders, this is a reminder.' });
ok('a mail send names who and what it is about', mail.sentence === 'Send the email to customer@example.com: "Invoice INV-2418: 8,200 due on 17 October".', mail.sentence);
ok('a mail send keeps the body word for word', /Hello Anjali Traders/.test(mail.detail || ''), String(mail.detail));
ok('a mail send says it needs the page', /needs your yes on this page/.test(mail.why), mail.why);
ok('a mail send is page-only', mail.page_required === true);

const money = sentenceFor({ ...base, tool: 'finance', action: 'pay_emi', recipient: 'HDFC Bank', channel: 'bank', words: '' });
ok('a money action with no words still makes a sentence', money.sentence === 'Pay the EMI for HDFC Bank.', money.sentence);
ok('a money action says it moves money', /moves money/.test(money.why), money.why);
ok('a money action is page-only', money.page_required === true);

const snake = sentenceFor({ ...base, action: 'add_renewal', tool: 'everyday', recipient: 'own-store', channel: 'own-store', words: 'add_renewal' });
ok('a snake_case word is not shown to a person', !/add_renewal/.test(snake.sentence), snake.sentence);
ok('an unknown action becomes plain words', sentenceFor({ ...base, action: 'tidy_shelf', words: '' }).sentence === 'Tidy shelf.', sentenceFor({ ...base, action: 'tidy_shelf', words: '' }).sentence);

const exp = sentenceFor({ ...base, expires_at: '2020-01-01T00:00:00+05:30' });
ok('an expired approval is marked expired', exp.expired === true);

const approved = outcomeFor({ ...base, status: 'approved', decided_via: 'host-chat', decided_words: 'haan theek hai', used_at: '2026-12-12T01:20:00+05:30' });
ok('an approved one says where the yes came from', /in the chat/.test(approved.sentence), approved.sentence);
ok('an approved one says it ran', approved.after === 'It ran once.', approved.after);
ok('the words the person used are kept', approved.words === 'haan theek hai');

const denied = outcomeFor({ ...base, status: 'denied', decided_via: 'host-page' });
ok('a denied one says nothing was written', denied.after === 'Nothing was written.', denied.after);
ok('a denied one quotes the words it was bound to', /^You said no on this page to this: Make the visit summary covering 4 months\.$/.test(denied.sentence), denied.sentence);

const ran = outcomeFor({ ...base, status: 'used', decided_via: 'host-page', used_at: '2026-12-12T01:20:00+05:30' });
ok('a used approval says it ran', ran.after === 'It ran once.', ran.after);
ok('a used approval still names the yes', /^You said yes on this page to this: /.test(ran.sentence), ran.sentence);

const unused = outcomeFor({ ...base, status: 'approved', decided_via: 'host-page', used_at: null });
ok('an approved one that has not run says so', unused.after === 'It has not run yet.', unused.after);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

// The page and the API say the same fact in two registers. Next to a YES button, a
// sentence about the chat reads as "you do not need to be here", so the page never
// carries that clause and the API always does.
ok('a chat-tier row keeps the chat wording for the agent', /yes in the chat is enough/.test(doc.why), doc.why);
ok('the same row on the page says what it is and stops', !/chat/i.test(doc.why_on_page), doc.why_on_page);
ok('the page wording still says nothing leaves the account', /Nothing leaves your account/.test(doc.why_on_page), doc.why_on_page);
ok('a page-required row reads the same in both places', mail.why_on_page === mail.why && /needs your yes on this page/.test(mail.why_on_page), mail.why_on_page);
