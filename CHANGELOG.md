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

## Next

More actions behind the existing nouns, starting with Education, which is the
thinnest area: a revision plan backwards from the exam date, what has been revised
and what slipped, marks per subject and their trend, and a hand-off to the document
maker so a revision sheet comes out as a real file. Then the same treatment for the
other six areas.
