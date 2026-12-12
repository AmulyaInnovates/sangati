# Three tiers of asking

Written 12 December 2026, before the change, so the next run implements it in one
piece rather than in halves. Today the gate has two states: an action stops for a
yes, or it does not act at all. That is one tier too many for the book and one too
few for the owner.

## Tier 1: inside the book

Making a document, filing a file, writing a record, building a paper, deleting
what the agent made. These run with no question, and each one writes an audit
line: what was done, from which rows, at what time, under which tool.

Today: these stop for a yes (`APPROVAL_REQUIRED`, `channel: own-store` or `file`).

Change: in `dispatch()` (`src/shared/registry.mjs`), when the approval spec's
channel is `own-store` or `file` and the recipient is the owner's own records,
skip `approvals.createApproval` and run the handler, then write the audit row.

Ships in the same commit, because not-asking without undo is worse than asking:
- a table `made_by_agent` (id, account, area, tool, action, file id, title,
  made_at, undone_at) written on every tier-1 act that produces a file;
- a read op that lists them, newest first, with the file link;
- a delete op that removes the file from the file store and marks the row
  `undone_at`, refusing if the row is already undone.

## Tier 2: leaves the book

A mail, a message, a payment, a share. Unchanged: the page approval, single use,
bound to the exact words and the exact recipient. Nothing may disable it: not a
setting, not a rule, not anything the agent learned. A test asserts that no code
path can create an approval-free send.

## Tier 3: rules the owner wrote

A rule is: action + recipient class + optional count and period + expiry, stored
in `gate_standing_rules` (already there) and shown on the page in the owner's own
words. An action taken under a rule names the rule in its audit line. A rule must
be answerable with what it has allowed so far, so the page lists the actions taken
under each one; a limit with no visible ledger is not a limit.

No self-earned trust for anything that leaves the book. Inside the book nothing
is asked, so there is nothing to earn.

## What the five task tests become

Each is run twice: once with no rule set (the external step asks), and once with a
sensible owner-written rule in place (the external step runs and logs the rule).
The report says which tier each step needed.
