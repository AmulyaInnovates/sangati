# A first session on the Sangati MCP, recorded

Recorded 2026-12-11T02:44:26.071Z by demo/walkthrough/session.mjs. Book: `demo/walkthrough/book.db` (a fresh database: the shop's own details and three customers, nothing else).

The client is the official MCP SDK over stdio, the same client Cursor and Claude Desktop use. Server: `src/servers/business.mjs`, then `src/servers/health.mjs`. Every request and every response below was written down as it happened; nothing here was typed in afterwards.

The owner's lines are the prompts. The agent's lines were written from the results above them; there is no language model in the recording script, so the wording is ours and every number in it is the server's.

## What the agent got on connect

- `sangati-business`: 23 tools, plus 3 gate tools (`gate_pending_approvals`, `gate_decide`, `gate_standing_rules`)
- `sangati-health`: 14 tools, plus 3 gate tools (`gate_pending_approvals`, `gate_decide`, `gate_standing_rules`)

## The session

**Owner:** I just signed up. My shop is Verma Kirana Store. Who owes me money right now?

<details><summary><code>read_unpaid_invoices</code> · business · ok · 7 ms</summary>

Arguments the agent sent:

```json
{}
```

Answer from the server:

```json
{
  "as_of": "2026-12-11",
  "count": 0,
  "total_due_paise": 0,
  "total_due_display": "₹0.00",
  "items": [],
  "reading": "Outstanding = invoice total minus payments received. Days overdue counted from the due date, not the issue date."
}
```

</details>

**Agent:** Nothing yet. The book has 0 unpaid invoices, ₹0.00 outstanding, read at 2026-12-11T08:14:25+05:30.

**Owner:** Ramesh Yadav took 2 bags of rice on credit today, ₹380 a bag. Put it in the book, due in two weeks.

<details><summary><code>read_customer_history</code> · business · ok · 2 ms</summary>

Arguments the agent sent:

```json
{
  "customer_id": "Ramesh Yadav"
}
```

Answer from the server:

```json
{
  "customer": {
    "id": "c1",
    "name": "Ramesh Yadav",
    "phone": "+919000000011",
    "language": "hi",
    "kind": "regular",
    "notes": "Monthly ration on credit since 2021. Pays by cash."
  },
  "outstanding_paise": 0,
  "outstanding_display": "₹0.00",
  "invoices": [],
  "payments": [],
  "messages_drafted": [],
  "messages_sent": [],
  "enquiries": [],
  "missing": "What the customer wrote back is not here. A shop WhatsApp account has no message export, so their replies never reach this store."
}
```

</details>

**Agent:** Found him: Ramesh Yadav, +919000000011, 0 invoices so far. Drafting the invoice now.

<details><summary><code>create_invoice_in_billing</code> · business · approval_required · 4 ms</summary>

Arguments the agent sent:

```json
{
  "customer_id": "Ramesh Yadav",
  "lines": [
    {
      "description": "Rice 5kg",
      "qty": 2,
      "unit_price_paise": 38000
    }
  ],
  "due_on": "2026-12-25"
}
```

Answer from the server:

```json
{
  "tool": "create_invoice_in_billing",
  "vertical": "business",
  "scope": "A",
  "status": "approval_required",
  "ok": false,
  "source": "sangati.business.store: biz_invoices + biz_payments + biz_customers (SQLite, data/sangati.db)",
  "timestamp": "2026-12-11T08:14:25+05:30",
  "error": {
    "code": "APPROVAL_REQUIRED",
    "message": "This tool acts. It stopped before doing anything and asked for one yes, bound to these exact words and this exact recipient. It expires at 2026-12-11T08:44:25+05:30."
  },
  "approval": {
    "id": "apr_0beec715",
    "tool": "create_invoice_in_billing",
    "action": "create_invoice",
    "recipient": "Ramesh Yadav",
    "channel": "shop-book",
    "words": "Invoice for Ramesh Yadav: Rice 5kg x2 at ₹380.00. Total ₹760.00, due 2026-12-25",
    "amount_paise": null,
    "created_at": "2026-12-11T08:14:25+05:30",
    "expires_at": "2026-12-11T08:44:25+05:30",
    "binding": "0fbc70210b90a05aaf88af6e319455d921941e679c46929e16c556ba7252ced2",
    "single_use": true,
    "next": "Call create_invoice_in_billing again with approval_token=\"apr_0beec715\" once the owner approves."
  }
}
```

</details>

**Agent:** This needs your yes first. The server is holding it against exactly these words: "Invoice for Ramesh Yadav: Rice 5kg x2 at ₹380.00. Total ₹760.00, due 2026-12-25" to Ramesh Yadav. Nothing is written until you approve.

**Owner:** Yes, that one.

<details><summary><code>create_invoice_in_billing</code> · business · ok · 4 ms</summary>

Arguments the agent sent:

```json
{
  "customer_id": "Ramesh Yadav",
  "lines": [
    {
      "description": "Rice 5kg",
      "qty": 2,
      "unit_price_paise": 38000
    }
  ],
  "due_on": "2026-12-25",
  "approval_token": "apr_0beec715"
}
```

Answer from the server:

```json
{
  "invoice_id": "i_cdb60d2e",
  "invoice_number": "INV-2401",
  "customer": "Ramesh Yadav",
  "issued_on": "2026-12-11",
  "due_on": "2026-12-25",
  "total_paise": 76000,
  "total_display": "₹760.00",
  "lines": [
    {
      "description": "Rice 5kg",
      "qty": 2,
      "unit_price_paise": 38000,
      "line_total_paise": 76000
    }
  ],
  "where": "The shop's own billing store: the same tables the billing pages read."
}
```

</details>

**Agent:** Written: invoice INV-2401 for Ramesh Yadav, ₹760.00, due 2026-12-25. It is in the same table the billing page reads.

<details><summary><code>read_unpaid_invoices</code> · business · ok · 2 ms</summary>

Arguments the agent sent:

```json
{}
```

Answer from the server:

```json
{
  "as_of": "2026-12-11",
  "count": 1,
  "total_due_paise": 76000,
  "total_due_display": "₹760.00",
  "items": [
    {
      "invoice_id": "i_cdb60d2e",
      "invoice_number": "INV-2401",
      "customer_id": "c1",
      "customer_name": "Ramesh Yadav",
      "phone": "+919000000011",
      "language": "hi",
      "description": "Rice 5kg",
      "issued_on": "2026-12-11",
      "due_on": "2026-12-25",
      "amount_due_paise": 76000,
      "invoice_total_paise": 76000,
      "paid_paise": 0,
      "status": "open",
      "days_overdue": 0
    }
  ],
  "reading": "Outstanding = invoice total minus payments received. Days overdue counted from the due date, not the issue date."
}
```

</details>

**Agent:** Now 1 unpaid invoice, ₹760.00 outstanding. It will show as late after 2026-12-25.

**Owner:** My doctor gave me this blood report today. Can you keep it and tell me what is off?

<details><summary><code>file_new_report</code> · health · approval_required · 7 ms</summary>

Arguments the agent sent:

```json
{
  "file_path": "/downloads/sangati-mcp/demo/walkthrough/blood-report.txt",
  "kind": "lab_report",
  "title": "Blood report, 11 December",
  "taken_on": "2026-12-11",
  "doctor": "Dr Harpreet Kaur",
  "clinic": "City Diagnostics, Faridabad",
  "notes": "HbA1c 7.6 % (4.0-5.6)\nFasting glucose 148 mg/dL (70-100)\nHaemoglobin 13.9 g/dL (13.0-17.0)\nLDL cholesterol 121 mg/dL (50-130)"
}
```

Answer from the server:

```json
{
  "tool": "file_new_report",
  "vertical": "health",
  "scope": "A",
  "status": "approval_required",
  "ok": false,
  "source": "sangati.health.store: hlt_records + data/health/ (SQLite and files on this machine)",
  "timestamp": "2026-12-11T08:14:25+05:30",
  "error": {
    "code": "APPROVAL_REQUIRED",
    "message": "This tool acts. It stopped before doing anything and asked for one yes, bound to these exact words and this exact recipient. It expires at 2026-12-11T08:44:25+05:30."
  },
  "approval": {
    "id": "apr_d6853a26",
    "tool": "file_new_report",
    "action": "file_new_report",
    "recipient": "own-store",
    "channel": "own-store",
    "words": "File lab_report: Blood report, 11 December taken 2026-12-11",
    "amount_paise": null,
    "created_at": "2026-12-11T08:14:25+05:30",
    "expires_at": "2026-12-11T08:44:25+05:30",
    "binding": "ff4fef0fd53837b43ac465a6d98380b126ade81d9baacc418c495a2c193f5800",
    "single_use": true,
    "next": "Call file_new_report again with approval_token=\"apr_d6853a26\" once the owner approves."
  }
}
```

</details>

**Agent:** Saving it into your own record needs a yes: "File lab_report: Blood report, 11 December taken 2026-12-11".

**Owner:** Go ahead.

<details><summary><code>file_new_report</code> · health · ok · 4 ms</summary>

Arguments the agent sent:

```json
{
  "file_path": "/downloads/sangati-mcp/demo/walkthrough/blood-report.txt",
  "kind": "lab_report",
  "title": "Blood report, 11 December",
  "taken_on": "2026-12-11",
  "doctor": "Dr Harpreet Kaur",
  "clinic": "City Diagnostics, Faridabad",
  "notes": "HbA1c 7.6 % (4.0-5.6)\nFasting glucose 148 mg/dL (70-100)\nHaemoglobin 13.9 g/dL (13.0-17.0)\nLDL cholesterol 121 mg/dL (50-130)",
  "approval_token": "apr_d6853a26"
}
```

Answer from the server:

```json
{
  "record": {
    "id": "rec_b7ee8bcc",
    "kind": "lab_report",
    "title": "Blood report, 11 December",
    "taken_on": "2026-12-11",
    "filed_at": "2026-12-11T08:14:26+05:30",
    "file_path": "data/health/fc17bc17-blood-report.txt",
    "sha256": "fc17bc17ed3be400ae4bd26798500463862347345a3360e542c2443c9d1abbc9",
    "doctor": "Dr Harpreet Kaur",
    "clinic": "City Diagnostics, Faridabad",
    "notes": "HbA1c 7.6 % (4.0-5.6)\nFasting glucose 148 mg/dL (70-100)\nHaemoglobin 13.9 g/dL (13.0-17.0)\nLDL cholesterol 121 mg/dL (50-130)"
  },
  "encryption": {
    "encrypted": false,
    "how": "SANGATI_HEALTH_KEY is not set, so the file is stored as it is"
  },
  "note": "Filed, but NOT encrypted: SANGATI_HEALTH_KEY is not set, so the file is stored as it is."
}
```

</details>

**Agent:** Kept it: Blood report, 11 December, hash fc17bc17ed3b…, Filed, but NOT encrypted: SANGATI_HEALTH_KEY is not set, so the file is stored as it is.

<details><summary><code>compare_lab_values</code> · health · ok · 3 ms</summary>

Arguments the agent sent:

```json
{
  "op": "read",
  "record_id": "rec_b7ee8bcc"
}
```

Answer from the server:

```json
{
  "record": {
    "id": "rec_b7ee8bcc",
    "title": "Blood report, 11 December",
    "kind": "lab_report",
    "taken_on": "2026-12-11",
    "doctor": "Dr Harpreet Kaur"
  },
  "values": [
    {
      "name": "HbA1c",
      "value": 7.6,
      "unit": "%",
      "low": 4,
      "high": 5.6,
      "out_of_range": true
    },
    {
      "name": "Fasting glucose",
      "value": 148,
      "unit": "mg/dL",
      "low": 70,
      "high": 100,
      "out_of_range": true
    },
    {
      "name": "Haemoglobin",
      "value": 13.9,
      "unit": "g/dL",
      "low": 13,
      "high": 17,
      "out_of_range": false
    },
    {
      "name": "LDL cholesterol",
      "value": 121,
      "unit": "mg/dL",
      "low": 50,
      "high": 130,
      "out_of_range": false
    }
  ],
  "unread": [],
  "flagged": [
    "HbA1c 7.6 % (range 4-5.6)",
    "Fasting glucose 148 mg/dL (range 70-100)"
  ],
  "caveat": "Read only from the notes stored against this report. The ranges are the ones written on it. This is not medical advice."
}
```

</details>

**Agent:** Three numbers read from the report. Out of range: HbA1c 7.6 % (range 4-5.6); Fasting glucose 148 mg/dL (range 70-100). In range: Haemoglobin 13.9 g/dL; LDL cholesterol 121 mg/dL. Read only from the notes stored against this report. The ranges are the ones written on it. This is not medical advice.

## What the book holds at the end

- invoices: 1
- customers: 9
- records: 1
- audit rows: 10
- approvals: 2

## The boundary

- Everything above ran on this machine, against `demo/walkthrough/book.db`. There is no Sangati server to send anything to.
- The two writes each stopped at the gate first (`APPROVAL_REQUIRED`, bound to the exact words and recipient) and were written only after the owner's yes.
- The external leaves (Google, Resend, Notion or Airtable, Zapier) are not used here; without a key each refuses with `NOT_CONFIGURED` and names the key.
- The health record was filed unencrypted because `SANGATI_HEALTH_KEY` is not set, and the tool said so in its own answer.
- On this fresh book there is no MCP tool to add a customer or a stock line: those live on the billing pages. That is a gap, not a feature.
