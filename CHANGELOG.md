# For Amulya, in the morning

A short read of where the build stands. Every number here is read from the
catalogue in the repo when the file is written, not typed in.

## What it is now

Seven areas of one person's book, as a toolbox an agent can call: one key per
buyer, one address per area, nothing to install. The agent asks in a sentence; the
tool answers with rows it already has, or with a file it just made and filed. Where
there is nothing on file it says so and names the tool that would fill the gap. It
does not invent a figure, a paper, a customer or a topic.

## Counts

| Area | Tools | Actions |
|---|---|---|
| Business and entrepreneurship | 10 | 76 |
| Financial management | 13 | 59 |
| Time and productivity | 9 | 31 |
| Health and wellbeing | 11 | 41 |
| People and relationships | 10 | 37 |
| Everyday operations | 17 | 75 |
| Education | 6 | 36 |
| **All seven** | **76** | **355** |

## What changed since the first draft of this file

**A task can be taken off the list.** Adding a task was one-way. Time `tasks` gains `remove`, which stops for the owner's own tap and refuses a task that is already done, because a finished task is the record of what got done. The add now says the same in its own result.

**An invoice says why it cannot be deleted, and a draft says how it can.** The invoice maker now ends with the rule instead of leaving a person to find it: an issued invoice is permanent, and if it will never be paid the answer is `write_off` with the reason, not a delete. A draft invoice, which is words and not yet a document, says how to discard it, and `discard_draft` is reachable from the invoices tool itself so the pointer does not send anyone to another area. Setting the shop's own details now reports what each field said before the call, so putting them back is a copy of one line rather than a guess.

**The shelf, the suppliers and their rates can be taken back too.** Business `stock` gains `remove_line`, `remove_supplier` and `remove_rate`, each stopped for the owner's own tap. A supplier who still has a rate or a stock line pointing at them is refused by name and count; a stock line that still says stock is on the shelf, or that has moves behind it, is refused too, because the number on the shelf and the moves that explain it are the shop's record of what happened rather than rows to tidy away. Every action in that tool that changes a number now says in its own result how to put the number back: `set_qty` names the quantity that was on the shelf before, a delivery names the adjustment that takes it off again, and an adjustment names the correction that reverses it.

**A row that can be added can be taken back.** The customers tool could add a customer and had no way to remove one; a connector that wrote a row left the shop with no undo, and the removal was not even a second place to look, because it did not exist. Business `customers` now carries four more actions. `delete` takes a customer off the book: they leave every list at once and can be put back for thirty days, and the removal says so in its own result rather than after the fact. `restore` is that putting back, inside the window, and refuses once the window has closed instead of quietly doing something else. `edit` changes the fields you name and nothing else. `discard` deletes a saved draft that was never sent, and says plainly that the words are gone for good before it happens. A customer who already has an invoice or a payment is refused by name and count: an issued invoice and a payment are never deleted, so removing the customer would leave those rows pointing at nobody. Every one of these stops for one yes, and the yes quotes the exact words it will do.

**Suppliers and their rates, and a shop that names itself.** Two gaps of the same kind: a job the shop's own screens could do and the toolkit could not. The screens could add a supplier and record the rate they quoted; nothing in the toolkit could, so `compare_rates` had no numbers to compare and a purchase order had no supplier to go to. Business `stock` now carries `suppliers` (read), `add_supplier` and `set_rate`, all three calling the same store functions the screens call. And every document prints the shop's own name, address, phone, UPI and GSTIN from settings nothing could write; business `shop` now reads and sets them. A maker with no shop name refuses with SHOP_NOT_NAMED and names the action that fixes it, rather than printing a seed value or a placeholder on paper that goes to a customer.

**A cash sale can be recorded, so a receipt can be made.** The first thing a shop tries is the sale it just made, and it dead-ended: the receipt maker needs a payment in the book, and no action anywhere recorded one. Business `invoices` now carries two more actions. `sale` records a paid sale in one step: the customer or a walk-in, the lines with quantity and price, the total, the date and how it was paid, written as a real numbered invoice plus a real payment. `mark_paid` records money received against an invoice already in the book, for the whole outstanding amount or part of it. Both stop for one yes, both write only to the shop's own book, and the sale's reply names the payment id the receipt maker takes, so the whole job runs in one go.

**A contact list brought in.** The store had a CSV importer since the first build and no tool ever reached it, so a buyer with four hundred contacts in a spreadsheet could not get them into the book. People's `contacts` tool now carries two more actions: a preview that says exactly what an import would do and writes nothing, and the import itself. Both take a CSV (with a header row, aliases like mobile, dob and how known accepted) or the .vcf a phone exports, including folded lines. A row with no name, or with no phone and no email, is reported with its line and the reason rather than dropped; a row that matches someone already on the list by phone, then email, then name is skipped and says what it matched, so nothing is merged over; and running the same file twice adds nothing the second time.

**One search across the whole book.** "Where is that bill", "what did I decide about the wiring", "who was the plumber": every area now carries a `find` tool, and it searches every area the key holds rather than only its own. Each hit comes back with the area, the row's id, the line around the match, and the tool and action that opens it properly, so a result is a way in rather than a dead end. It reads only the areas the licence holds, so a Business key cannot see a Health row; it never writes; and a search that finds nothing says so and names the areas it looked in instead of handing back an empty list.

**Notes.** The toolkit kept every record it was told to keep and had nowhere to put a thought. Everyday now carries one tool, `notes`, with six actions: keep one line exactly as written, read them back by tag, date or pin, search the words in them, change one, archive one, or hand a range to the document maker as a sheet. Nothing is summarised, nothing is deleted (archive takes a note out of the way and the row stays), a search that finds nothing says so instead of returning an empty list, and the tool makes no network call at all. Writes stay inside the book, so they are made without a question and listed in what the agent made, which is what makes them undoable.

**Five public lookups, no key and no account.** The toolkit could read a page it was handed and nothing else that lives outside the book. Five leaves now answer from public services, each at one fixed address with the caller choosing a value rather than an address: the weather for a place (Open-Meteo), the coordinates and region behind a place name (the same), an exchange rate and a conversion (Frankfurter's copy of the ECB reference rates), what a six digit PIN code covers (India Post), and the bank branch behind an IFSC (Razorpay's public lookup). Business carries the PIN code, the branch and the rate; Finance the rate; Time the weather and a place; Everyday the weather, a place and a PIN code. Each refuses input it cannot use before calling anything, reports a service that is down as down, and names a code it cannot find as not found instead of inventing one. A rate carries its own date, because a rate is only true for a day. They are also capped: sixty lookups a minute per book, counted in the same place and the same way as the HTTP limit, and a refusal names the limit and the seconds until the count resets.

**Purchase order as a page.** Print a purchase order already recorded in the book, exactly as recorded, with a line for the person who authorises it. It sends nothing and places nothing.

**Leave-by across midnight.** The leave-by rule read only today's calendar rows, so a meeting starting after midnight and within the next two hours was missed between 23:15 and midnight. It now reads the two-hour window from the clock. A fixed-clock test covers the crossing.

**Vaccine card as a page.** Print the doses recorded as given and the ones due soon or overdue, with the days left, for the clinic bag. It carries no national schedule and sends nothing.

**Meeting briefing as a page.** Print one person's briefing for a meeting: the last exchange, the promises still open to them, what is remembered, the meetings booked and what is missing from the record. It sends nothing.

**Meeting agenda.** Make a printable agenda from supplied topics, with room for decisions and next steps. It creates no event or invitation.
A heading that follows a table now starts at the left margin instead of the table's right edge.

**Recurring charges.** Print repeated bank debits for review, with their last amount and date. A pattern is not a confirmed subscription or renewal.

**Bills to pay.** Make a printable checklist of recorded due bills, with dates, amounts and a total. It does not pay bills or change their status.

**Family dates and promises.** Keep family contacts together, save a confirmed PTM or school date as a local task, and put a date on a promise like movie night. Nothing is shared or booked.

**Study charts.** Turn a short list of supplied values into a PDF with labelled bars and units. Sangati does not fill in missing values.

**Check a solution.** See which lines contain the phrases or equations in a supplied marking scheme, and which criteria still need review. The check does not award a mark.

**Worked solutions.** Make a PDF that solves a linear equation and checks the result, or format supplied working with a note that it has not been checked.

**Card benefits.** Store card nicknames, known cashback rules and monthly cap usage. Compare recorded cashback for a spend without linking a bank or entering a card number. Unknown cap usage stays unknown.

**GST registration and deadlines.** Keep the details from the shop’s certificate, print its GSTIN on shop paperwork, and add confirmed filing dates to the local task list. Sangati does not register, file, pay, or guess due dates.

**Supplier and customer replies.** Save a message that came in and draft a reply to the same address. The approval shows the person and exact words. The book shows the draft and delivery record together, but it does not sync your inbox or read receipts.

**Credit score history.** Record the bureau, date and score from a report you already have. The book compares like with like and flags scores that have not been updated. No report is fetched.

**The shop’s website.** Save or clear one address. New customer drafts and the shop’s paperwork use the saved link; it is never looked up or sent automatically.

**Try the approval step.** A Business message in the shared preview raises a sample approval. The page records your decision and says no message was sent. The preview never uses email or WhatsApp credentials.

**Health report downloads.** The signed-in owner downloads the original report, not the encrypted copy. Shared links cannot open filed health reports.

**Calendar, tasks and bills.** Local calendar events, focus blocks, task adds and marking a bill paid run and are logged. Sending calendar or task changes to Google still needs your approval on the signed-in page.

**IndiaMART leads.** Business can import seller enquiries, link them to customer records, and prepare a WhatsApp or email reply for you to send after approval. Sangati does not send that reply or edit product listings. Listings stay in IndiaMART.

**No blank cheques.** An existing rule that leaves out the recipient or the channel cannot let a message go through.

**The owner’s yes.** The account page now checks that the person signed in owns the book before approving an action or undoing a file. In the shared preview, a signed-in visitor can approve a change that stays in the demo book or undo a demo file. The preview cannot send messages, create payment links or write to connected apps.

**Asking, in three tiers.** An act inside the owner's own book runs without a
question: a mark recorded, a syllabus kept, a report filed. It is written down, it
appears on the page, and it can be undone. An act that reaches another person or
another service, or moves money, stops and waits for the owner's own tap on the
signed-in page. A chat yes cannot decide one of those: it is the model's report of
what someone said, and nothing proves they typed it. The third tier is the owner's
own written rules, which the agent follows without being asked each time.

**What it made, on the page.** Every act that ran without asking is listed in the
owner's words, with the detail line that tells two documents apart ("7 invoices,
₹36,850.00, 125 KB"), a link to the file, and one undo per row. The undo is the
owner's alone, and a delete that fails says it failed and marks nothing. An undo
pressed before signing in is kept and runs after signing in.

**The small file jobs.** Ten of them, and each one ends in a file that opens: put
PDFs together, take pages out, turn photos into one PDF, make a QR code, count the
words and pages in a file, clean up a list, convert a unit, resize an image,
convert an image to another format, make a PDF smaller. The image work runs on
jimp; nothing native has to be installed, and the compress job claims a saving only
when the file really got smaller.

**Money arithmetic.** Six calculators that show their working: a loan's monthly
payment, what interest really costs, a split, a percentage change, GST both ways,
and what a discount leaves.

**Two education reports a parent asks for by name.** How the term is going, built
only from the marks on file, with a subject that has one mark shown as having no
direction rather than a trend invented from a single number. And a revision plan
that spreads the topics the syllabus names across the days left, refusing to make
one when the syllabus names no topics.

**A file from the buyer's agent.** An agent cannot hand a hosted tool a path on
someone's laptop, so a file is uploaded first and comes back as an id. Every file
job takes that id anywhere it took a path, and the id is looked up under the
licence that sent it, so one buyer's id never resolves for another.

**Filing that works where it runs.** A filed health report or document used to be
copied into a directory inside the deployment, which is read-only on the host, so
every filing failed there. The bytes now go into the durable store and the row
keeps the store's id; reading a report back or indexing a document goes through it.

## What is honest about it today

- One seeded demo book, shared by the preview keys: every preview key carries the
  account `preview`, so a demonstration lands in one book meant to be shown. A key
  minted for a buyer carries that buyer's own account, and its book, its files, its
  made list, its approvals and its uploads are all keyed by that account, so one
  buyer's row or file id never resolves for another. No self-serve purchase exists
  yet: keys are minted by hand with the account named.
- The payment gateway is yours to connect, last. The paste point and the
  post-payment key handover are tested against a fake.
- Nothing is sent to another person and nothing is paid without the owner's own tap
  on the signed-in page. A mail merge produces drafts; each send still needs that
  tap.
- A tool that needs a value it was not given refuses and names the field. It never
  fills the gap with a guess.

## Suite

518 assertions, 0 failed, and the suite has to be green after every merge.

## Note on the pack history

Three blobs from old book files remain in the git history. None carries real data,
and nothing tracks them now. If this repo is ever made public, start from a fresh
commit or rewrite the history rather than publishing the pack.
