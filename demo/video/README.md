# Six work cases, filmed off the real backend

One video per area, about thirty seconds each, portrait 720x1280, H.264, silent,
with the captions burned in. Every number on screen comes out of a tool result from
a real run: `make.mjs` drives the vertical's MCP server over stdio, and `stories.mjs`
builds each scene from the envelope that came back. No frame is typed by hand.

| video | the case | what it shows |
|---|---|---|
| `out/business/business.mp4` | a credit sale becomes an invoice | the draft, the gate bound to the exact words, the owner's yes, `INV-…` in the book, the dues list |
| `out/finance/finance.mp4` | bills due, and what repeats | 3 bills, 8 subscriptions, one price rise found in the statement, the worst month |
| `out/everyday/everyday.mp4` | a warranty about to lapse | 9 days left, the paper filed after a yes, its hash, its own words found by search |
| `out/people/people.mp4` | a reply still owed | who is waiting, what she asked, the draft, the gate, the outbox |
| `out/time/time.mp4` | what is late and where the room is | 3 overdue tasks, today's meetings, the free stretch, the focus block it picks |
| `out/health/health.mp4` | a new lab report against the last one | November's HbA1c, the new paper filed after a yes, 7.4 → 7.6, the range on the paper |

```
bash demo/video/build.sh          # all six, from nothing
node demo/video/make.mjs finance  # one story → out/finance/story.json
python3 demo/video/render.py finance
python3 demo/video/encode.py finance
```

| file | what it is |
|---|---|
| `lib.mjs` | a small MCP client: spawns one vertical's server over stdio, calls tools, gives the owner's yes through the CLI |
| `stories.mjs` | the six stories, each a list of scenes built from real envelopes |
| `make.mjs` | runs a story in its own process (the store is a module-level singleton) and writes `out/<domain>/story.json` |
| `render.py` | draws each scene into `out/<domain>/frames/scene-NN.png`, 720x1280 |
| `encode.py` | holds each frame for its scene's time and encodes the MP4 with ffmpeg |
| `fixtures/` | the two lab reports and the cash memo the everyday and health stories file |
| `out/<domain>/story.json` | every line of the video, with the envelope values it came from |

Timing: title 3.5s, a step 5s, the yes 4s, the closing line 4.5s.

## What the videos do not claim

- The captions say what the tool returned, including the parts that are not flattering: the
  draft is a template, the message went to the outbox because no WhatsApp account is linked,
  the health file was filed unencrypted because no key is set on that machine.
- Finance and time write nothing, so their videos have no yes moment. Business, everyday,
  people and health each stop at the gate and only write after the owner's yes.
- The books are the demo shop's, seeded from `src/verticals/*/seed.mjs`. The health and
  everyday stories file their own paper from `fixtures/`.
