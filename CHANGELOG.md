# What changed, and when

Short lines, newest first. Counts are the whole tree: tools, then the actions
behind them. The page's numbers are generated from the same catalogue.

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

## Next

More actions behind the existing nouns in the other six areas.
