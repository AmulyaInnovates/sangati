# Cloud AI, local book: the relay over Tor

Design note. Nothing here is built, nothing here is in the 09:30 deploy.
Question from the owner: "Tor works on local only but try and find a way to make
it work on cloud too."

## The constraint that decides the shape

ChatGPT and Claude run on servers that speak HTTPS to a public hostname. They do
not egress through Tor, so no configuration makes them dial a `.onion`. Anything
that works has to invert the direction: a public endpoint accepts the AI's
request, and that endpoint dials the hidden service.

## The shape that would work

1. AI client to relay: HTTPS, the same MCP over HTTP the hosted route speaks
   today, with a bearer token.
2. Relay to the person's machine: a Tor client connection to the v3 onion
   address, carrying the JSON-RPC.
3. The person's machine: `tor` running a `HiddenServicePort` that points at a
   small HTTP listener wrapping the local MCP server, because local clients speak
   stdio and the onion speaks TCP.
4. v3 client authorization: the relay holds the x25519 key for that onion, so
   only our relay can resolve or connect to it. The descriptor is useless to
   anyone else.
5. The reverse direction: the onion service verifies a signature made with our
   relay key on every request, so it is talking to us and not to whoever copied
   the address.

That is coherent. The problem is what it costs and what it sees.

## Hard question 1: is it buildable on what we have?

The buyer's side is the expensive half. A hidden service means a `tor` process on
their machine: either we bundle one per platform (roughly 10-15 MB each, signed
and notarised, updated on a schedule, started at login, and able to say plainly
when it failed) or we tell them to install Tor themselves and write a config,
which is a support burden dressed as documentation. That is a second thing to
ship and support on top of the local server we already have to ship.

The relay side does not fit where the product runs. A Vercel function cannot hold
a Tor circuit or a long-lived TCP stream, so the relay has to be a persistent
process somewhere else. That is new infrastructure and the first recurring bill
after Vercel and Neon.

## Hard question 2: what does the relay see?

Everything, in plaintext.

The relay must terminate TLS, because it is the one holding a certificate for a
hostname under our control; the person's machine cannot have one. Tor's own
encryption ends at the onion service, not at the relay. So the relay holds the
JSON-RPC body in the clear between those two points:

- every tool name and every argument: customer names, amounts, phone numbers,
  the exact words of a message, a bill's vendor, a medicine's name
- every result: invoices, GST rows, ageing figures, medical rows, the approval
  sentences
- every document: a 128 KB statement PDF, a review deck, a claim pack
- timing, and which account asked

No design removes this while the public hostname is ours. The middle mode is
therefore strictly weaker than local mode, and at rest no stronger than hosted:
we would hold the data in flight instead of on disk.

## Hard question 3: latency and reliability

- A first circuit to a hidden service takes seconds; after that expect 300 ms to
  1.5 s added per round trip. Every tool call is at least one round trip, and
  document generation becomes seconds instead of milliseconds.
- A freshly started hidden service takes 30-90 s to publish its descriptor, so
  the first minute after the machine boots is "unreachable".
- A laptop that sleeps takes the book offline with no notice. The AI sees a
  transport error in the middle of a conversation.
- A stalled circuit needs a timeout and a plain sentence: "your machine is
  asleep", not "the tool failed".

## Hard question 4: auth

- The relay proves itself to the onion with a per-person relay key, rotated when
  the pairing is removed.
- The onion proves itself to the relay through Tor v3 client authorization plus
  its own keypair as identity.
- The person proves themselves to the relay with the Clerk session or licence
  key we already have.

It works. It is also a third identity system to keep correct, next to Clerk and
the licence keys.

## Hard question 5: cost

- The relay host: about $5-6 a month for a small always-on box, plus Tor daemon
  operations. The owner is at zero spend today, so this is the first standing
  cost the product would carry.
- The bundled tor binaries and their updates: engineering time, and a permanent
  one.

## The three modes side by side

| mode | what it promises |
| --- | --- |
| local, stdio, no network | the book is a file on the person's machine, nothing leaves it, and it works with the cable pulled |
| local reached through our relay | the book stays on the person's machine, but every request, result and document passes through us in plaintext, and the machine has to be awake and online |
| plain hosted | the book is on our servers, we hold it at rest, and any client anywhere reaches it |

## Recommendation: do not build the middle one

The argument that settles it is that the job is already done by the local mode.
Claude Desktop, Claude Code and Cursor start a local MCP server themselves: the
model runs in the cloud and the book sits on the machine, with no relay, no Tor
and nothing to install beyond the server. We have proved that path already —
`demo/walkthrough/transcript.md` is our own server driven over stdio by the
official MCP SDK client, the same client those apps use.

The relay adds something only for a browser-only client, such as chatgpt.com in
a tab, that cannot start a local process. For that case the hosted route already
exists and is the stronger product, because its promise matches what it does.

So: build the local mode, keep the hosted route, skip the relay. If it is wanted
later anyway, the page has to say that we read everything in transit, and that is
a weaker offer than either mode we already sell.

One thing this is not: a tunnel. The owner has already ruled that out, and the
relay above is not one — nothing of the person's network is published. The cost
is the plaintext at the relay, not the exposure of their address.
