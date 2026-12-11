# Landing pages

Three versions of the same page, for one person's whole book rather than a
developer. A shop owner, a freelancer, a student, anyone: business and finance
are for the person who runs something, time, health, people and everyday are for
everyone. Pick one; they are not meant to be merged.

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

## The logo

Files in `assets/`, taken as supplied and not redrawn, recoloured or retouched:
`sangati-horizontal.svg`, `sangati-horizontal-reversed.svg`, `sangati-stacked.svg`,
`sangati-mark.svg`, `sangati-appicon-512.png`, `sangati-favicon-32.png`,
`sangati-favicon-16.png`.

- The lockup is inlined in the page, not an `<img>`, so the standard SVG inherits
  the page's ink through `stroke="currentColor"`. The dark page inlines the
  reversed file, whose strokes are `#F3F2ED`, because a black-on-black lockup in
  an `<img>` would be invisible.
- Minimum sizes are held on the drawn logo, not on the element box: the
  horizontal viewBox is 1223x476 and its ink covers about 85% of the width, so
  the element is `clamp(190px, 50vw, 208px)`, which puts the ink at 162px at the
  smallest and 177px at the widest. The stacked lockup's ink is about 80% of its
  box, so it is `clamp(152px, 34vw, 160px)`: 121px of ink at the smallest. If the
  mark is ever used alone it needs a 36px box for its 24px of ink.
- Clear space comes from the files themselves: every viewBox carries padding
  around the ink (about 17% of the height on the horizontal lockup), and nothing
  is placed inside it.
- Favicon (32 and 16) and the app icon as `apple-touch-icon` are inlined as data
  URIs in each page, so a page still works as a single file. Each page also sets
  `theme-color` to its own background.

## Re-rendering the screenshots

```bash
google-chrome --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=2 --window-size=390,4600 \
  --virtual-time-budget=1500 --run-all-compositor-stages-before-draw \
  --screenshot=phone.png "file://$PWD/01-ledger.html"
```

390 wide is the phone, 1440 wide the desktop. The full-page shots are trimmed to
the content afterwards.
