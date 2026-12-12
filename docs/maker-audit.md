# Maker audit, 12 December 2026

238 actions across the seven areas, sorted by what a person gets from calling one.

The test is the product's own: does the call end in a file the owner could hand to
someone else. A call that only writes a row into the book is not that, and neither
is one that answers with words. Both are useful; they are not the thing being sold.

| area | actions | makes a file | writes a record | reads the book | answers or advises |
|---|---|---|---|---|---|
| business | 35 | 6 | 14 | 10 | 5 |
| finance | 47 | 4 | 14 | 18 | 11 |
| time | 22 | 2 | 7 | 10 | 3 |
| health | 35 | 3 | 15 | 13 | 4 |
| people | 27 | 0 | 9 | 14 | 4 |
| everyday | 50 | 4 | 23 | 15 | 8 |
| education | 22 | 4 | 7 | 9 | 2 |
| **all seven** | **238** | **23** | **89** | **89** | **37** |

How each action was sorted: an action counts as a maker when its handler writes a
file through the file store (`putFile`, `keepScratch`, `makeAndFile`, or one of the
generators in `src/documents/generate.mjs`). Everything else was read from its own
handler: a record write changes a row, a read returns rows, an answer returns words
with no row and no file. The sort lives in `audit.tmp.mjs`'s table, one line per
action, so it can be argued with line by line.

## The makers that exist today

- **business** `documents`: invoice, quote, receipt, statement, deck, challan
- **finance** `documents`: statement, deck; `gst summary_file`; `receivables ageing_file`
- **time** `documents`: plan_file, review_file
- **health** `documents`: visit_summary, medicine_sheet, claim_pack
- **everyday** `documents`: notice_sheet, warranty_sheet, make; `forms fill`
- **education** `syllabus revise` (revision sheet), `papers make` (question paper), `papers key` (answer key), `exams marksheet`
- **people**: none

## What the audit says to build

- People has no maker at all, and its `letters merge` produces drafts in the
  messages page rather than a letter a person could print or attach.
- Everyday and finance each make fewer files than their record writes suggest: the
  book grows, the paperwork does not.
- The five end-to-end task tests need a mail-out that produces files and a batch
  send, and an email that carries an attachment from the book. Neither exists yet.
