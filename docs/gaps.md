# Gaps to close after the demo path is settled

Found on 16 Dec 2026 while proving the connector end to end. Nothing here is
touched yet; the demo path comes first.

## 1. Things can be created and cannot be removed

A connector can add a customer to the owner's book and there is no way to take it
back. Proven live: `business_customers` (op `add`) wrote `c_eca2174b` into the QA
account's book, and the tool has no delete or edit action (`history`, `add`,
`enquiry`, `top`, `pull_indiamart`, `indiamart_leads`, `draft_indiamart_reply`,
`handoff_indiamart_reply`, `website`, `set_website`). `gate_made` does not list it,
because it is a book row rather than a gated artifact, so `gate_undo` has nothing
to undo.

The same shape appears across the tree: an action that creates a row with no
action that removes it.

| area | tool | creates |
| --- | --- | --- |
| business | invoices | create, draft, draft_from_text, record_gst_registration, record_gst_deadline |
| business | customers | add, draft_indiamart_reply, set_website |
| business | stock | add_line, set_qty, receive, add_supplier, set_rate |
| business | shop | set |
| finance | bills, loans, cards, savings, gst | add, record, record_usage, add_goal, set_aside_tax |
| time | tasks | add |
| health | records, medicines, symptoms, family, vaccines, claims | file, add, log, log_dose, set_reminders |
| people | family, contacts, promises, groups | add_member, add, log, create |
| everyday | bills, documents, renewals, subscriptions, notices, parcels, notes, household_list | add, add_from_photo, file, received |
| education | syllabus, papers | add |

Some of these are removable through another tool, and the table does not claim
otherwise; what it shows is that the creating tool itself never offers the undo,
so a person has to know a second place to look. That is the part to fix.

## What "fixed" should look like

Every action that adds a row says, in its own result, how to remove it, and that
removal is one call away. Where a row is genuinely permanent, the result says so
and says why, rather than leaving the person to discover it.
