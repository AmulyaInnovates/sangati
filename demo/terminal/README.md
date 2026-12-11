# The terminal proof

Captured frames of a real run against a fresh book: a new shop linking the
`sangati-business` MCP server to its agent over stdio, the JSON-RPC frames as they
cross the pipe, a customer and an invoice each stopping at the approval gate, the
owner saying yes from the same terminal, and the book reading back 760.00.

| file | what it is |
|---|---|
| `session.mjs` | the session: it prepares an empty book, spawns the server over stdio and speaks the MCP wire protocol itself, with no SDK on the client side |
| `session.raw` | the `script(1)` transcript: the literal bytes the terminal received, carriage returns and all |
| `session.txt` | the same capture with carriage returns removed, which is what the renderer reads |
| `render.py` | draws each screen of the capture into a PNG. It drops `script`'s own start/done lines and colours lines by prefix; it adds no words |
| `frames/frame-1..5.png` | the five screens |
| `capture.sh` | runs all of the above again from nothing |

```
bash demo/terminal/capture.sh
```

Every character in the frames comes from that capture. A frame that was too long
for one screen is elided in the middle by the session script itself (never in the
renderer), and the elision says how many bytes it hid.
