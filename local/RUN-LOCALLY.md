# Local mode

Sangati on your own machine: one MCP server, your own book in a file, no sign-in, no
key, and nothing of ours in the path. It works with the network unplugged.

## What it is

- One server, all seven areas and the approval gate, spoken over stdio to whatever
  local AI client you use.
- Your book is a SQLite file at `~/.sangati/book.db` (or wherever `SANGATI_HOME` /
  `SANGATI_DB` points). Documents are written to `~/.sangati/documents`.
- No sign-in, no licence key, no call to any server of ours. That is why it runs
  with the network off.

The local book and a hosted book are two different books. The server removes any
hosted database setting it finds in the environment (`DATABASE_URL`, `POSTGRES_URL`,
`SANGATI_DB_URL`) before it opens anything, so a machine that also holds a
deployment's `.env` cannot silently merge the two. Moving rows between them is a
decision you make, never something that happens on start.

## Requirements

- Node 22.13 or newer (`node -v`). Nothing else: the book uses the SQLite built into
  Node, and the PDFs are made in pure JavaScript.

## Start it

```bash
node /absolute/path/to/sangati-mcp/local/server.mjs
```

It prints one line to stderr and then waits for MCP on stdin/stdout:

```
[sangati-local] local mode · book /home/you/.sangati/book.db · 76 tools in 7 areas + the gate · network: tor - ...
```

On the first run it puts the demo shop into the book so there is something to read.
An empty book is also fine; every area works on your own rows.

## Connect a client

**Claude Desktop** — `claude_desktop_config.json` (Settings → Developer → Edit
Config). The same block is in `local/clients/claude-desktop.json`:

```json
{
  "mcpServers": {
    "sangati": {
      "command": "/usr/local/bin/node",
      "args": ["/absolute/path/to/sangati-mcp/local/server.mjs"],
      "env": { "SANGATI_NETWORK": "tor", "SANGATI_HOME": "/Users/you/.sangati" }
    }
  }
}
```

**Claude Code** — one command:

```bash
claude mcp add sangati /usr/local/bin/node /absolute/path/to/sangati-mcp/local/server.mjs \
  --env SANGATI_NETWORK=tor
```

**Cursor** — `.cursor/mcp.json` in the project, or the same file under your home
directory. The block is `local/clients/cursor.json`, identical to the Claude Desktop
one.

Use the full path to `node` (`which node`) and the full path to `server.mjs`. A
client starts the server from its own working directory, so a relative path that
works in your terminal will not work there.

## The network switch

`SANGATI_NETWORK` decides what a tool may do when it needs the internet:

| value | what happens |
| --- | --- |
| `tor` (default) | every outbound call goes through a SOCKS5 proxy, Tor at `127.0.0.1:9050` unless `SANGATI_TOR_SOCKS` says otherwise. If the proxy is not there, the call is refused. There is no fallback to the ordinary internet. |
| `off` | nothing leaves the machine. A tool that needs the internet refuses in a sentence and names the switch; every tool that only touches your book keeps working. |
| `direct` | the ordinary internet. A developer setting for debugging a connector; the banner says so. |

Almost every Sangati tool only reads or writes your own book. The switch is for the
few that reach out: reading a page off the web, a Google or Zapier call, a public
lookup, a message leaving your account.

See what the far end sees:

```bash
SANGATI_NETWORK=tor node local/check-network.mjs
```

With Tor running it prints the exit address and `"IsTor": true`. With Tor stopped it
prints the refusal instead of quietly going out over the clear net.

## Prove it yourself

```bash
# the whole thing with no network at all
unshare -rn node local/client.mjs          # Linux; on macOS turn Wi-Fi off

# the outbound path, through a SOCKS proxy that logs every CONNECT
node local/prove-tor-path.mjs
```

## Where the files are

| what | where |
| --- | --- |
| the book | `~/.sangati/book.db` |
| documents it makes | `~/.sangati/documents/` |
| the server | `local/server.mjs` |
| the network switch | `local/network.mjs` |
| a real MCP client, for checking | `local/client.mjs` |
| the exit check | `local/check-network.mjs` |
