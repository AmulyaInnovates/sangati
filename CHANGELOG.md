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
| Business and entrepreneurship | 7 | 51 |
| Financial management | 11 | 54 |
| Time and productivity | 7 | 24 |
| Health and wellbeing | 9 | 37 |
| People and relationships | 8 | 31 |
| Everyday operations | 14 | 64 |
| Education | 4 | 33 |
| **All seven** | **60** | **294** |

## What changed since the first draft of this file

**Optional Tor mode for the public lookups.** A package's docs, one public repository and one encyclopaedia entry can go out through a local Tor port instead of the machine's own connection, when the operator sets `SANGATI_TOR=1`. The hostname is handed to Tor to resolve, a redirect may not leave the provider's own hosts, and if Tor is not there the read fails and says so rather than quietly going out directly. It covers those three reads only: reading an address the caller names stays off in this mode, and signed-in tools keep their own connection. Off unless it is asked for.

**Purchase order as a page.** Print a purchase order already recorded in the book, exactly as recorded, with a line for the person who authorises it. It sends nothing and places nothing.

**Leave-by across midnight.** The leave-by rule read only today's calendar rows, so a meeting starting after midnight and within the next two hours was missed between 23:15 and midnight. It now reads the two-hour window from the clock. A fixed-clock test covers the crossing.

**Syllabus coverage as a sheet.** Print the syllabus topic by topic with how many papers on file mention each and the latest year one did, and mark the topics no paper covers. It counts what is stored and adds nothing.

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

## Release note: the page reader on a hosted build

`fetch_page` is switched off on any hosted build (a build with `VERCEL` set) and
answers `ARBITRARY_FETCH_DISABLED`. It reads one address the caller chooses, and
application code can check that address but cannot hold the connection open to the
one it checked, so a hosted build says no rather than pretending the check is a
guarantee. `SANGATI_ALLOW_ARBITRARY_FETCH=1` exists for an operator running this on
their own machine or network; it is not approval to switch arbitrary fetching on in
Sangati's hosted build.

The fixed-provider reads are unaffected and stay on: `docs_lookup`, `repo_read` and
`topic_lookup`. Their address comes from configuration, their redirects may only
stay on the provider's own hosts (an npm domain, a GitHub domain, a Wikimedia
domain) and are refused with `UNAPPROVED_HOST` otherwise, and every hop is checked
for scheme, host and resolved address.
