# Connectors: where a shop's books come from

A shop does not start its book here. It starts in Vyapar, or Khatabook, or Tally,
or a sheet the accountant keeps. The connector layer is the one door those books
come through, and after the import nothing else in the tree ever reads the file.

## The normalised schema

Five things, and every source maps into them. The tables are the shop's own
(`biz_customers`, `biz_invoices`, `biz_payments`, `biz_stock`, `biz_suppliers`),
so a tool that reads them cannot tell an imported row from a typed one. It does
not need to: the result says where the book came from and when it last moved.

| entity | required | optional | keyed on |
|---|---|---|---|
| `customers` | name | phone, language, kind, notes | name |
| `invoices` | number, customer, amount | issued_on, due_on, paid, description | number + customer |
| `payments` | invoice_number, paid_on, amount | mode, customer | invoice_number + paid_on + amount |
| `stock` | sku, name, qty | unit, reorder_point, cost, supplier | sku |
| `suppliers` | name | phone, notes | name |

Amounts are read as rupees and stored as paise. Dates are read as `YYYY-MM-DD` or
`DD/MM/YYYY` and anything else is refused rather than guessed.

## The contract

1. **Map.** A mapping file names, for each field, the source columns that could
   hold it. The first name found in the file's header wins, so one mapping covers
   the spellings an exporter uses across versions.
2. **Dry run.** The whole diff is computed: create, update, unchanged, and every
   row that could not be read with the row number and the reason. Nothing is
   written to the shop's tables. The dry run itself is recorded.
3. **Commit.** The same diff is written, and an audit row records the counts.
4. **Idempotent.** Invoices key on number plus customer, customers on name, stock
   on sku. Syncing the same file twice creates nothing the second time.
5. **No invented rows.** A missing required column stops the mapping and says
   which column. A row whose customer does not exist is reported, not created. A
   row that cannot be read is skipped, and the rest still import.

Every run writes a `conn_runs` row (mode, counts, problems, the full detail) and
a `conn_sources` row with `last_sync_at`. Every business tool result carries a
`sync` block: the sources, their last sync times, and a sentence naming them.

## The mapping files

`demo/maps/vyapar.json` and `demo/maps/tally.json`. A shop edits the column lists
to match its own export; nothing else changes.

```json
{ "columns": { "number": ["Invoice No", "Invoice Number", "Voucher No"],
               "customer": ["Party Name", "Party", "Customer"],
               "amount": ["Total", "Invoice Amount", "Amount"] } }
```

## What runs today

| source | how | state |
|---|---|---|
| CSV | `demo/maps/vyapar.json`, `demo/maps/tally.json` | real, tested |
| Excel `.xlsx` | the same mappings; a small built-in reader (no dependency) | real, tested |
| Google Sheets | `src/connectors/sheets.mjs`, read-only, `values.get` on the Sheets v4 API | written and tested against an injected fetcher; **needs `GOOGLE_SHEETS_ACCESS_TOKEN`** with `spreadsheets.readonly` to read a live sheet |
| Tally XML, direct | `src/connectors/tally-xml.mjs` | the parser is written and tested; the live pull **needs a machine with Tally installed** (its HTTP gateway, a Tally user with export rights, the exact company name). Until then, export the daybook as CSV and use the Tally mapping. |

## Commands

```bash
sangati import vyapar                        # dry run of the sample export
sangati import vyapar --commit               # write it
sangati import vyapar --entity customers --file demo/data/vyapar-parties.csv --commit
sangati import tally --map demo/maps/tally.json --file demo/data/tally-daybook.csv
sangati sync --sheet <spreadsheet_id> [--range A1:Z2000] [--commit]
sangati connectors                          # what has synced, and when
```

In the billing tool the same thing is a page: **Connectors**, with a dry run
button, a commit button, the last run's diff, every problem row, and the history.

## What the reader does not do

- It does not evaluate Excel formulas; it reads the cached value the workbook
  stored. A file that has never been opened and recalculated may have no values.
- It reads the first worksheet only.
- It does not convert Excel date serials: a date column exported as a number is
  refused, not guessed. Export dates as text (`DD/MM/YYYY`) or ISO.
- It does not merge customers by phone number, only by name. Two spellings of the
  same party stay two parties, which is visible in the diff rather than silent.
