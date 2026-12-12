# For Amulya, in the morning

Short version of the night. Everything below is on the live site and the suite is
green at the end of it.

**What is new, by area.** Ten actions behind nouns that already existed, in the
order you set, then four more:

- Education: syllabus coverage, exams move, exams clashes.
- Everyday: documents list, parcels returns, renewals snooze.
- Health: medicines add, medicines stop, symptoms summary.
- Finance: books compare months, GST gaps.
- Business: customers top, stock shortfall.
- Time: week load, tasks overdue.
- People: promises overdue, contacts gaps.

**Counts.** Tools 54 (unchanged). Actions 215 before the night, 232 now: education
21, everyday 51, health 35, finance 41, business 35, time 22, people 27. The page's
numbers are regenerated from the catalogue, not typed.

**What broke, and how it was found.**
- Health could not put a medicine on file at all: every op after `list` needs one
  and nothing created it. Found by calling the live deployment with an empty book;
  fixed with `medicines` op `add`, which refuses a duplicate name and an unreal
  date before it asks for a yes.
- The two approval lists could overlap, so whichever ran first would decide. They
  are now checked against every published action, and the test fails on any action
  that appears on both.
- Two refusals told a caller to use "manage_bills_and_payments (op add)", which is
  an action name, not a tool. They say `bills (op add)` now.
- A refusal that names an op which does not exist is now a test failure: every
  "<tool> (op <name>)" string in the tree is held to the catalogue.

**Settled.**
- The signed-in purchase is proven. The tester pasted a key into the browser, bought
  Business and Education at Rs 189, and landed on /account with the block reading
  "Key for preview · 2 areas · 10 tools". Nothing about that path is open.
- The live book is not seeded, and will not be. A buyer's book starting empty is
  correct; the preview account is what shows a full book. Seeding a real book to
  look busy would teach the wrong lesson.
- Time's calendar and task writes still need the page whenever a Google token is
  set, because the code path exists whether or not one is. That is deliberate.

# What changed, and when

Short lines, newest first. Counts are the whole tree: tools, then the actions
behind them. The page's numbers are generated from the same catalogue.

## 12 December, morning, eighth pass

**Education got deeper, and one pair of tools became one.** `papers` had two reads
that both answered "which papers": `list` by subject, class or year, and `match` by
topic. One call does both now, `papers` op `find`: leave the topic out and it lists
what is on file, give it a topic and it ranks by hits with the sentence around each.
Two ops became one, and the caller no longer has to know which of the two to ask.

**One fix found by calling it live.** A syllabus topic "Ohm law" did not match a
paper that said "Ohm's law": the match was a plain substring. Apostrophes and runs
of spaces are flattened before the comparison now, so the two meet. The hit count
and the excerpt come from that flattened copy, which the description says.

**Two new reads in Education.** `exams` op `countdown`: every exam ahead with the
days left, how much of the work written down for it is done, and the next thing not
done, counted only from the work rows on file. `syllabus` op `gaps`: the topics the
syllabus names that no stored paper mentions, with the best paper for the ones that
are covered, said plainly to be the list to ask for next and not a claim about what
the exam will ask.

**Counts.** Tools 54. Actions 233: education 22. Suite: 459 assertions, 29 scripts,
0 failed.

## 12 December, morning, seventh pass

**The sentence on the account page spoke to the wrong reader.** A chat-tier row said
"A change to your own book. Nothing leaves your account, so a yes in the chat is
enough." Next to a YES, DO IT button, that clause reads as "you do not need to be
here". The page now says what the change is and that it stays in their book, and
stops there: "A change to your own book. Nothing leaves your account." The API
response keeps the chat wording, because an agent is the one who can decide there.
Both come from one function, so they cannot drift apart, and a test holds the page
wording free of the chat clause.

**Two rule tests were red only at certain times of day.** The 8am rule tests tick
the runner twice at 08:00, and a rule that already ran inside its 45-minute window
is skipped by design: so they passed before 07:15 and failed after it, which is
what happened this morning. Each now clears the earlier run of the rule it is
asking about, so it reads the rule's own answer instead of the dedupe's.

**Counts.** Tools 54. Actions 232. Suite: 456 assertions, 29 scripts, 0 failed.

## 12 December, before dawn, sixth pass

**Two reads in Time and two in People**, which finishes the order you set.

- Time: `week` op `load` (each of the next days: events, hours booked, hours inside
  a protected block, the longest stretch still free inside the working window) and
  `tasks` op `overdue` (tasks with a day already passed, oldest first, days late).
  A task with no due date is not late, and is not listed.
- People: `promises` op `overdue` (open promises whose day passed, days late) and
  `contacts` op `gaps` (who is missing a phone, an email, a relation or a birthday,
  counted per field). A birthday nobody entered reads as missing; nothing is looked
  up elsewhere and nothing is filled in.

**One fix while checking it live.** The week load reported a day's free time as
empty, because it read a field the slot finder does not publish. It now counts the
free stretches itself, lists them, and says plainly that busy counts every event on
the day while free counts only inside the working window.

**Counts.** Tools 54. Actions 232, up from 228: time 22, people 27. Suite: 456
assertions, 29 scripts, 0 failed.

## 12 December, before dawn, fifth pass

**Two more reads in Business.** `customers` op `top` ranks who was invoiced the most
in a window, what they paid, what is unpaid and how long since their last invoice,
ranked on invoiced rather than paid so a big buyer who pays late still shows.
`stock` op `shortfall` lists every item at or below its reorder point, how many
short, and what refilling to that point costs at the last recorded cost, with an
item that has no cost on file left out of the total rather than priced at a guess.

**The two approval lists can no longer overlap.** The chat list and the page list
are checked against every published action, and the test fails if any action
matches a rule on both: whichever loop ran first would have decided it, which is a
trap for the next op. It also holds every money verb to the page whatever wildcard
sits above it. Four entries that a wildcard on the same list already covered were
removed, and nothing changed class because of it.

**Two refusals named a thing that is not a tool.** "manage_bills_and_payments (op
add)" and "(op request_payment)" are action names, not nouns; they now say bills
(op add) and bills (op request_payment) in the finance area.

**Counts.** Tools 54. Actions 228, up from 226: business 35. Suite: 452 assertions,
29 scripts, 0 failed.

## 12 December, before dawn, fourth pass

**Ten more actions behind the nouns that already existed**, in the order you asked
for: Education, then Everyday, then Health, then Finance. Nothing new was invented
to fill a row; each one is a read or a write the store can already answer.

- Education, 3: `syllabus` op `coverage` (which topics the syllabus has covered
  against the days left), `exams` op `move` (an exam date changed, gated), `exams`
  op `clashes` (two papers on the same day or back to back).
- Everyday, 3: `documents` op `list` (what is filed, newest first), `parcels` op
  `returns` (the return window on each parcel, counted from the delivery day),
  `renewals` op `snooze` (a renewal pushed out, gated, the old date kept).
- Health, 2: `medicines` op `stop` (a medicine stops on a day, the rows kept),
  `symptoms` op `summary` (counts per symptom over a window, worst first).
- Finance, 2: `books` op `compare_months` (this month against last, by category,
  biggest change first), `gst` op `gaps` (the invoices in a month with no GST row,
  and the usual due date, said plainly to be not a filed return).

**A dead end found and fixed.** On a fresh install `medicines` had no way to add a
medicine: the list, the schedule, a logged dose and a stop all need one, and
nothing could create it. So the area only worked on a machine that was seeded.
`medicines` op `add` is on the list now, gated, and it refuses a second entry under
a name already there (that would split the doses) and a date that is not a real day
before any yes is minted.

**Every refusal now points at an op that exists.** A refusal that says "use
papers (op match)" is a lie if that op was never published, and the caller has no
way to tell. `test/refusals.mjs` reads every string in the tree, takes each
"<tool> (op <name>)" it finds and holds it to the catalogue. It caught nothing
broken today, and it will catch the next one.

**Two things found while doing it.** A medicine's name was matched one way when a
dose was logged and another way when it was stopped, so "Metformin" found
"Metformin 500 mg" in one place and not the other; both use the same lookup now.
Both new gated actions resolve the row and check the date before a yes is minted,
so a stop for a medicine nobody has refuses instead of spending an approval.

**Counts.** Tools 54. Actions 226, up from 215: education 21, everyday 51, health
35, finance 41. Suite: 450 assertions, 29 scripts, 0 failed.

## 12 December, before dawn, third pass

**The document builders were dead in production and green here.** They wrote their
copy of the file into the repo's own directory, and a deployed function's root is
read-only, so every one of them failed with ENOENT after the owner had already said
yes. The general document maker, which had been working, went down with them.

- Every made file now goes to the file store (Postgres) as before, and the copy on
  the machine goes to a writable, disposable directory, never next to the code.
- Nowhere to put a file is a refusal before the yes, not a failure after it: the
  approval stays pending instead of being spent on a call that could not run.
- A caller never sees a machine path: every error message is cleaned of /var,
  /home, /Users and the like, and a filesystem error becomes a code and a sentence.
- `APPROVAL_REQUIRED` carries `page_required` as well as `decidable_in_chat`, so an
  agent reads the answer without inverting a flag.

**A schema a caller can follow.** The published schema for the new actions did not
describe what the handlers accept, so a caller sent strings where objects were
wanted. Every action now publishes item types, the fields required inside an object
and a line of description; two actions that both used a field called `fields` for
different shapes were separated (`list_append` takes `record` now). A test builds a
minimal valid call from the published schema for every action and holds the handler
to it.

**Three tests that would have caught it.** `test/doc-sink.mjs` points the scratch
directory at something unwritable, the way a deployed root is, and asserts every
builder refuses cleanly instead of failing after the yes; `test/schema-calls.mjs`
builds its calls from the schema; `test/ops.mjs` now fails on any error body that
carries a machine path or a filesystem error.

**Counts.** Tools 54. Actions 215. Suite: 436 assertions, 28 scripts, 0 failed.

## 12 December, before dawn, second pass

**The document batch.** Seven new actions, every one of which makes a file or a
draft from what is already stored and writes none of the words itself.

- Education: `papers` op `make` sets a question paper from the syllabus on file
  and the papers already stored, `papers` op `key` sets the answer key for a paper,
  `syllabus` op `revise` sets a revision sheet backwards from the exam date, and
  `exams` op `marksheet` sets the marks sheet. Each one lists what the book could
  not supply (the questions, the answers) instead of inventing it.
- Everyday: `forms` op `fill` fills a form's fields from the book, sets it as a
  PDF and names every field it could not fill; `letters` op `merge` writes one
  personalised draft per person and sends nothing. There is no batch send, on
  purpose: each message is its own yes.
- Business: `invoices` op `draft_from_text` reads a sentence into a draft and shows
  every field it inferred, with the words it took each from, so a person can
  correct it before it becomes a real invoice. It writes nothing.

**The approval list tells the truth.** `/api/v1/approvals` carried a
`page_required` flag computed from a different rule than the gate enforced, so four
shapes were listed as chat-decidable and refused when tried. The flag, the page
sentence and the gate now all come from one function, and a test walks every
approval any op can raise and fails if they disagree.

**A focus block is a write.** `calendar` op `focus` was scope D and wrote to the
calendar with no yes. It is A now, asks first, and writes the block it named.

**Real dates.** A date is checked for existing, not for looking right: 1980-02-31
is refused everywhere a date is taken.

**A revoked key anyone can test.** `public/revoked-demo-key.json` holds a real
signed key that has been called back, with its id and the date it stopped working.
Both the hosted gate and the CLI refuse it, and a test holds that.

**Counts.** Tools 54. Actions 215. Suite: 424 assertions, 26 scripts, 0 failed.

## 12 December, before dawn

**People can start from a conversation.** `contacts` gains op `add`: a name, a
phone or an email, how they are known, the language they are written to in,
whether they are one of the important few, a birthday. Everything else in the area
needs a person to already exist, and the only way in was a CSV through the CLI, so
an agent talking to a buyer could not create the rows that messages, promises,
intros and groups all need. It stops for one yes, and refuses a duplicate name or a
contact with no way to reach them before it asks.

**Two writes in finance stop for a yes.** `bills` op `add` and op `mark_paid` used
to write the book with no approval, while the page said nothing is written without
one. Now they ask, bound to the exact vendor, amount and date, and validate first:
no vendor, no amount, or a date that is not YYYY-MM-DD refuses before the owner is
asked.

**The schema says what each action needs.** A merged tool carried one loose shape
with only `op` required, so a client that read the schema and followed it exactly
was refused with "needs title". Every merged tool now publishes
`x-required-per-op`, generated from the same schema that refuses the call, and the
description names it too. Two bugs fell out of the same work: one action's default
was leaking into the shared shape and making a different action refuse a field
nobody sent, and an action with its own actions told the caller to send `op` when
the field is `sub_op`.

**Counts.** Tools 52. Actions 208 (People 24 -> 25). Areas 7. Suite: 421
assertions, 26 scripts, 0 failed.

## 12 December, night

**A seventh area: Education.** Its own key, its own endpoint, gated like the other
six. Three tools, eight actions:

- `syllabus` — keep the syllabus for a subject or class, with its topics, and read
  it back. Nothing is written from it.
- `papers` — keep a past paper with its year and topics, list the ones on file, and
  match a topic against them (counts the hits and shows the sentence around it).
- `exams` — an exam date with the work due before it. The date goes into the
  calendar and the work into the task list, so the week plan shows both. Work dated
  after the exam is refused.

**One door for any document, in Everyday.** `documents` (op `make`) takes a title
and content — headings, paragraphs, lists, tables, an image — and returns a real
PDF in the house style with the logo on every page and "Page n of m", filed in the
area. No fixed document types. The words are the agent's; the tool sets and files
them and writes none of its own.

**Two merges, so fewer names to guess.** Every action is still reachable.

- Finance: `close` (op `month`) is now `books` with op `close_month`.
- People: `attention` (op `week`) is now `threads` with op `attention`.

**Counts.** Tools 54 → 52. Actions 197 → 197: nothing was lost, two nouns stopped
being tools of their own. Areas: 7.

**Pricing.** The ladder is now 99, 189, 275, 355, 429, 499, 559 for one to seven
areas. Six is exactly the 499 that was live before Education existed.

**Suite.** 387 assertions, 0 failed, 22 scripts.

**Reverted.** Nothing tonight.

## 12 December, later that night

**Education does more, behind the three nouns it already had.** No new tool names.

- `exams` (7 actions now): a revision plan backwards from the exam date, spread over
  the days that are left; one piece of work marked revised or put back, with a note;
  what slipped, with the days late; and `sheet`, which builds the exact payload the
  everyday document maker takes, from the exam's own rows.
- `papers` (5 actions now): a mark recorded for a paper, and the marks per subject
  with the average, the best, the worst and the way they are going. One mark reads
  as "not enough marks to say", never as a trend.
- `syllabus`: unchanged, two actions.

The plan plans only what is already on file. With no work left and no syllabus with
topics, it refuses and says it does not invent what to revise. The revision sheet
writes no file itself: it hands title and blocks to the one document maker in
Everyday, which stops for a yes, sets the PDF and files it. A test makes that file
end to end and reads the text back out of the PDF.

**Counts.** Education 3 tools 8 actions -> 3 tools 14 actions. Whole tree
52 tools 197 actions -> 52 tools 203 actions. Suite: 394 assertions, 0 failed.

**Reverted.** Nothing.

## 12 December, before dawn: the tester's list

**One catalogue.** The generator now writes the price ladder into the catalogue it
emits, copied from the licence module, so there is one ladder in the build. The
account endpoint was serving an old six-area ladder because the generated file kept
a stale copy of it.

**A check that fails the build on drift.** `test/counts.mjs` compares the page's
own markup, the catalogue, the licence module and the live tree: totals, every
area's tools and actions, the picker's counts, the ladder in rupees and in paise.
Any two disagreeing stops the suite.

**Every catalogue entry is real.** The same check walks the tree and refuses a
catalogue that counts a tool the tree does not have, or a tool with no ops.

**The preview keys follow the area list.** `tools/sign-demo-keys.mjs` reads the
areas from the catalogue and the ladder from the licence module: 127 keys now, one
for every combination including Education on its own, where before it stopped at
the first six areas and Education could not be bought or keyed.

**A designed refusal, not an internal error.** health `medicines` (op `schedule`)
with no medicine on file answers NO_MEDICINES with a sentence, instead of INTERNAL.

**A bad body is the caller's fault.** Malformed JSON is 400 BAD_JSON, an oversize
body is 413 BODY_TOO_LARGE, and any 4xx raised under the route keeps its status.

**An approval for an empty document is impossible.** `documents` (op `make`) checks
the title and the content before the gate, so nothing asks for a yes to make
nothing.

**A limit that stops a loop and not an agent.** 600 requests a minute per key and
240 per address, answered with 429 and Retry-After. Counted per instance, which is
stated in the code rather than implied.

**Suite.** 403 assertions, 0 failed.

## Next

More actions behind the existing nouns in the other six areas.

## Note on the pack history

Three blobs from old book files remain in the git history. None carries real data,
and nothing tracks them now. If this repo is ever made public, start from a fresh
commit or rewrite the history rather than publishing the pack.
