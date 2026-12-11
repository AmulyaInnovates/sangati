# Landing pages

Three versions of the same page, for one person's whole book rather than a
developer. A shop owner, a freelancer, a student, anyone: business and finance
are for the person who runs something, time, health, people and everyday are for
everyone. Pick one; they are not meant to be merged.

| file | what leads it | the picker |
|---|---|---|
| `01-ledger.html` | One column, read like a spec sheet: a ruled index, square checkboxes, numbers in mono. The problem sits in a ruled band under the headline. | Six ruled rows with real checkboxes. The count strip and the setup sheet under them follow the ticks. |
| `02-gate.html` | Two columns. The headline and the problem on the left, the approval card on the right, sticky as you scroll. | Six square chips, two up on a phone and six across on a desktop, each with a green baseline when picked. The card above changes to the first area picked and the config follows. |
| `03-doors.html` | The deep blue page. Six areas as a hairline grid, all on by default, with a green band carrying the one-yes promise. | Six tiles in a hairline grid, three by two on a desktop and two by three on a phone, with a sticky bar counting what is on. |

## The look

- Colours, exactly three: Wicked Green `#9ED14B`, Morrow White `#FBFBCC`, Orient
  Blue `#006887`. Green and cream carry the calm, blue anchors. Nothing else, no
  tints invented beyond opacity on a hairline.
- Green is never used for small text on cream (it fails contrast). It is a fill,
  a mark, a rule or a band, with blue on top.
- Type: TeX Gyre Adventor, a geometric face in the Futura line, in two weights.
  It is subset to Latin and embedded as a base64 WOFF data URI, about 7 KB each,
  so there is still no external request and no CDN. Licence is the GUST Font
  License, which allows embedding. The stack falls back to Century Gothic,
  Futura, Avenir Next, then system-ui if the embedded face ever fails.
- Shapes are square. No rounded corners on cards, chips, buttons or inputs, no
  shadows, no gradients, no pills, no emoji. Hairlines do the separating.
- Space is generous and the contrast is deliberately low in the body copy
  (opacity .85 to .92 on blue over cream); only the headline and the one-yes
  promise are loud.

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
