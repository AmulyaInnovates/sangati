# The Lovable page, read in full, and what we take

Source: https://sangati-personal-records.lovable.app, read 16 Dec 2026 in a
browser, all six tabs, top to bottom. This is the working note for the front-end
rebuild on branch `site/lovable-framework`. Nothing here is copied code: the
structure and the ideas are what we take, the markup, fonts and assets stay
theirs.

## Its structure

1. **Header**: wordmark, six tabs — How it works, Documents, Connect, Pricing,
   Security, FAQ — and one orange "Connect your AI" button.
2. **Hero**: "Say it in plain words. Your AI keeps the book." One paragraph, then
   a persona switcher: *Try it. I am a… Shop owner / Freelancer / Student /
   Teacher / At home.*
3. **One request, start to finish**: a three-step strip — (1) You ask, in your own
   AI (ChatGPT / Claude / Cursor / Claude Code) with the sentence "Bill Meera
   Traders for 12 notebooks and send her the tax invoice"; (2) The book writes
   (customer, stock, invoice rows, and a document card with the shop's name,
   amount in words, PDF, signature); (3) You approve, with "STOPS HERE UNTIL YOU
   TAP", "Nothing has left the book", and an APPROVE button. Caption: "A message,
   money, a deletion, an edit: each one waits. The AI cannot approve its own
   request."
4. **Seven areas of one book**: a numbered grid 01-07, each with tool and action
   counts, under "76 tools · 345 actions".
5. **"The rest, one tap away. No long scroll."** A tab strip that swaps the panel
   below it instead of one long page. This is the part worth taking: it is the
   reason the page reads short.
6. **Documents tab**: "Real PDFs, when you need paper." Eight numbered kinds; then
   "EVERY ONE CARRIES" — 1 your own name or your shop's, 2 the amount in words,
   3 the standard trade lines, 4 a signature block — beside a document card.
7. **Connect tab**: "One address. One press of Allow. No install and no API key."
   The address with a COPY button, three numbered steps, and the cached-list line:
   "If a client shows an old tool list, it is holding a cached copy. Remove the
   connection and add it again."
8. **Pricing tab**: "Pay for the areas you use. Payments are not open, so nothing
   here charges you." An areas stepper 1-7, a price, three bullets, and "SEE THE
   PAYMENT PREVIEW" → a preview that says CHARGED NOW ₹0.
9. **Security tab**: two lists. DOES: holds anything that leaves for your tap;
   stops the AI approving itself; says how to take an entry back; never deletes
   money or tax rows; signs you in with Allow, not a key; keeps the book hosted,
   local mode not available yet. DOES NOT CLAIM: ISO 27001, SOC 2, an uptime
   figure, that it is unhackable, that it is a registered company.
10. **FAQ tab**: ten numbered questions, each one line.
11. **Footer line under every tab**: "Not a chatbot. Not a database you log into.
    You keep the AI you already have, and it works on your real records."

## What we take, as is or nearly

- The tabbed "one tap away" navigation in place of our long scroll.
- The persona switcher running one demo through five lives.
- The three-step request strip, with "STOPS HERE UNTIL YOU TAP" and "Nothing has
  left the book" kept word for word.
- "Not a chatbot. Not a database you log into."
- The DOES / DOES NOT CLAIM pair, including the five things it refuses to claim.
- The documents "EVERY ONE CARRIES" four-part anatomy.
- The cached-tool-list fix line.
- The payment preview saying CHARGED NOW ₹0.
- "Plain answers. No marketing." over the FAQ.

## What we do not take, and why

- **Its price ladder** (269 / 339 / 399 / 449 / 489). Invented. Ours is ₹99 for
  one area and ₹559 for all seven, each area cheaper than the last.
- **"Never lets medical records out."** Not our rule and not true: our rule is
  that a medical record is never removed, and the answer says why.
- **"8 KINDS OF PDF."** The monthly deck is a PPTX. Say eight documents, or seven
  PDFs and a deck.
- **Its per-area counts** (business 67 actions, time 30, and so on). Ours come
  from the build: business 10 tools/76 actions, finance 13/59, time 9/31, health
  11/41, people 10/37, everyday 17/75, education 6/36 — 76 tools, 355 actions.
- **Its demo data** (Meera Traders, 12 notebooks, ₹4,200, invoice No. 42). Ours is
  real: the Sharma General Store samples, seven invoices, ₹36,850 outstanding.
- **Its badge and fonts**, and its "Edit with" chrome. Nothing of theirs ships.
- **The hero animation as an animation.** We keep the three steps as a static
  strip with our own document capture; a scripted demo that invents a shop is
  exactly what we spent the week removing.

## Facts to keep true while rebuilding

76 tools and 355 actions in the build (the deployed 1d628c3 page reads 345 until
the 09:30 deploy lands); the connect address /api/mcp-account; one address plus
Allow, a key only for a client that cannot sign in; the approval expires ten
minutes after it is asked; payments not open; the book is hosted on Vercel with
Postgres on AWS us-east-1, and local mode is not available yet.
