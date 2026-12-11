# Remote MCP and the plain API

The primary way in is a URL. No install, no npm package, no build step.

## What a buyer gets

For each area they hold, one hosted MCP endpoint and one key:

```json
{
  "mcpServers": {
    "sangati-business": {
      "type": "http",
      "url": "https://sangati-mcp.vercel.app/api/mcp/business",
      "headers": { "Authorization": "Bearer <licence key>" }
    }
  }
}
```

A host that only takes a URL can carry the key in the query string instead, and
this is a fallback, not a second way in:

```
https://sangati-mcp.vercel.app/api/mcp/business?key=<licence key>
```

Prefer the header. RFC 6750 section 2.3 says a bearer token should not go in a
URL, because URLs are written down: server access logs, proxy logs, browser
history, Referer headers. Our own logging drops the query string, and our
responses send `Referrer-Policy: no-referrer` and `Cache-Control: no-store`, but
the host's own access log is not ours to strip. A key that has travelled in a
query string anywhere should be treated as exposed and replaced.

The key is the licence. It is signed, it names its areas, and it is the only
thing that has to stay private.

## The plain API underneath

Same key, same tools, no protocol:

```
GET  /api/v1                                    every area, its endpoints, its tool count
GET  /api/v1/<area>/tools                       the tool list, with scope and input schema
POST /api/v1/<area>/<tool_name>                 run one tool, JSON body of arguments
GET  /api/v1/<area>/tools                       (Authorization: Bearer, or ?key= as a fallback)
```

The response is the same envelope the MCP surface returns: `tool`, `vertical`,
`scope`, `status`, `ok`, `source`, `timestamp`, then `data` or `error`.

An `A` tool (one that acts) stops and returns `APPROVAL_REQUIRED` with the exact
words and recipient it is bound to. It runs only when called again with the
approval token the owner's side issued. The result says which yes it needs:
`decidable_in_chat` and `decide_where`.

- `decide_where: "chat or page"` is a write into the owner's own book. Over MCP,
  `gate_decide` can decide it with `gate:chat`, and the tool then runs.
- `decide_where: "page"` is anything that leaves the account, reaches a person,
  writes through a connected account, or moves money. `gate_decide` refuses it
  over MCP with `PAGE_REQUIRED`, names the approval id, and says the owner has to
  tap it on the signed-in account page. The approval stays waiting and nothing
  runs. `POST /api/v1/<area>/approvals` is the page's path and needs a Clerk
  session in `x-owner-session` as well as the licence key.

The tier is decided by the tool and the action, in `src/shared/chat-tier.mjs`,
never by the approval's channel or recipient.

## What is true of the hosted surface

- The licence check is the same one the local install runs: the public key
  verifies the token, the token must name the area, and no key means no run.
- Scopes are the same R/D/A set the local install grants, and `gate:owner` is
  never granted to a connection.
- The book is SQLite in the function's `/tmp`, seeded on a cold start. Reads are
  real. A write lands in the instance that took it and is not durable across
  instances, so writes are preview-grade until the book moves to a real database.
- Stateless streamable HTTP: every POST carries its own request. `GET` returns
  405 (no server-initiated stream), `DELETE` returns 405 (no session to end).

## A document link a person can open

A generated document comes back with two links, and they are not the same thing.

- `link` is the gated one: `/api/v1/files/<id>` and it needs the licence key. The
  page uses it, so the page keeps its own key.
- `open_link` is for the person in the chat: the same file with `?t=<token>`, and
  no key. The token names the file, the account and the minute it stops working
  (fifteen minutes), and it is signed with `SANGATI_DOWNLOAD_SECRET`, a secret only
  the deployment holds. A link that has expired, was edited, or names another file
  answers `410` with one plain sentence.

`open_link` is `null` when the deployment has no `SANGATI_DOWNLOAD_SECRET`, and the
tool says so next to it rather than handing back a link that cannot work. The
token opens exactly one file and nothing else: it is not a licence and it cannot
be widened by editing it, because the signature covers the whole payload.
