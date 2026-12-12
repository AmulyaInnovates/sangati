# Licensing

A licence is what a buyer pays for. It names one account and one area, and it is
held on our server. The book is not held there: `data/sangati.db` stays on the
buyer's machine, and no row of it is sent to us.

One account holds one licence row per area. Seven rows is all seven areas.

## The licence row

| field | what it holds |
|---|---|
| `id` | `lic_…` |
| `account` | the Clerk user id (`user_…`) that bought it |
| `area` | `business`, `finance`, `time`, `health`, `people` or `everyday` |
| `status` | `active`, `past_due` or `canceled` |
| `price_paise` | what this area cost when it was bought (₹99 = 9900) |
| `started_at` | when it was issued |
| `renews_at` | the next charge date, or null when it is not a subscription |

The price ladder is one list, on the page and here: one area ₹99, two ₹189,
three ₹275, four ₹355, five ₹429, six ₹499, seven ₹559 a month. A licence row
records what was actually paid, so changing the ladder later does not rewrite
history.

## Where the check runs

In `src/shared/registry.mjs`, inside `dispatch()`, next to the scope check and
before the handler, for the same reason the scope check is there: no tool can
forget it.

The order stays as it is today, with the licence check after the scope check and
before the stub check:

1. switch (rule 05) → `TOOL_DISABLED`
2. scope (rule 02) → `SCOPE_DENIED`
3. licence → `LICENCE_REQUIRED` (new)
4. stub → `NOT_IMPLEMENTED`
5. act → `APPROVAL_REQUIRED`

The licence is per area, not per scope. If the area is not licensed, none of its
tools run, read or write. A read from an unlicensed area is refused the same way
an act is.

## The refusal

Same envelope, same audit row, same voice as the scope refusal:

```json
{
  "tool": "send_whatsapp_message",
  "vertical": "business",
  "status": "denied",
  "ok": false,
  "error": {
    "code": "LICENCE_REQUIRED",
    "message": "business is not licensed on this account. Buy the area, then ask again. Nothing ran.",
    "area": "business"
  }
}
```

and one audit row: `decision: denied`, `code: LICENCE_REQUIRED`,
`summary: business not licensed`.

The two refusals read as one voice because they have the same shape: what was
refused, why, and what to do next. Neither pretends to be an approval, and
neither is retryable by the model on its own.

## Buying a fourth area later

Nothing is re-issued. A row is added for the new area, the other rows are left
alone, and the next call to that area's server finds it. If a server holds the
licence set in memory, it refreshes it on the same schedule as the other gate
reads; a `gate_licences` tool on the gate server forces the refresh. Both of
those names are proposals, not built.

## What this spec does not decide

- what happens when the check cannot reach our server: whether there is an
  offline grace, and for how long
- what a sixth area costs when it is bought after five separate purchases. The
  ladder prices one selection at one moment; it does not price a history
- refunds, trials, annual billing, and what a lapsed licence does to the book's
  own data beyond refusing acts
