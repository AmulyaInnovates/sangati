# Landing pages

Three versions of the same page, for a shop owner rather than a developer. Pick
one; they are not meant to be merged.

| file | what leads it | the picker |
|---|---|---|
| `01-ledger.html` | A statement in serif on paper. The page reads like a printed ledger: rules, numbers, small caps. | Six ledger rows with real checkboxes. The summary strip and the setup sheet under it follow the ticks. |
| `02-gate.html` | The approval card. The first thing on the page is one act waiting for a yes, and the words in it are editable. | Six chips. The card above changes to the first area picked, and the config follows. |
| `03-doors.html` | Six doors. A dark poster where the six areas are the page. | Six tiles in a grid, all on by default, with a sticky bar that counts what is on and opens the config. |

All three: one HTML file each, no external assets, no web fonts, system stacks
only, mobile first, and every number on the page comes from this repo (100
tools, the per-area counts, 23 automation rules, Node 22.13 or newer).

The picker is real in each one: it changes the counts, the areas line, and the
`mcpServers` block you would paste into Cursor or Claude Desktop.

## Re-rendering the screenshots

```bash
google-chrome --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=2 --window-size=390,4600 \
  --virtual-time-budget=1500 --run-all-compositor-stages-before-draw \
  --screenshot=phone.png "file://$PWD/01-ledger.html"
```

390 wide is the phone, 1440 wide the desktop. The full-page shots are trimmed to
the content afterwards.
