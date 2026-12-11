# Sangati MCP on Windows

The PowerShell steps for running this tree on a Windows machine, and the things
that behave differently there. Nothing below needs a key, a server or a paid
service.

## 0. What you need

- **Node.js 24 LTS**, or anything 22.13 or newer. `node:sqlite` is why there is
  no database to install and no native build; it stopped needing a flag in
  22.13, so an older 22.x will fail on the first import.

  ```powershell
  node -v      # v22.13.0 or newer; v24.x is fine
  npm -v
  ```

  If `node` is not found, install the LTS from nodejs.org and open a new
  PowerShell window: the PATH is set at login, not in the window you already
  have.

- Put the folder somewhere OneDrive does not sync. `npm install` writes
  thousands of files into `node_modules`, and a sync client will fight it.
  `C:\code` is a good home.

## 1. Unzip

The zip has one top-level folder, `sangati-mcp\`.

```powershell
mkdir C:\code -Force
Expand-Archive -Path "$HOME\Downloads\sangati-mcp.zip" -DestinationPath C:\code -Force
cd C:\code\sangati-mcp
```

Or right-click the zip, Extract All, `C:\code`.

## 2. Install, test, seed

```powershell
npm install
npm test
node bin\sangati.mjs seed
node bin\sangati.mjs registry
```

What each should show:

- `npm install` - one dependency tree (the official MCP SDK and `zod`). No
  compiler, no native module.
- `npm test` - twelve suites, **248 checks**, every line `ok`.
- `seed` - the demo shop written into `data\sangati.db`. The folder is created
  for you; you do not make it.
- `registry` - every tool with its scope (R read, D draft, A act) and its build
  state. 100 tools across the six verticals, plus the three gate tools on each
  server.

## 3. Watch it work

```powershell
npm run demo      # the business loop, five parts, against the real server
npm run rules     # the 23 automation rules and their switches
npm run audit     # what ran, what was refused, what asked for a yes
npm run web       # the owner's console
```

`npm run web` prints a URL and, on the first run, an owner password. Open
`http://127.0.0.1:7788` in a browser yourself; the command does not open one.

Nothing leaves the machine in this mode. A message that would be sent is
written to `outbox\` as the exact request that would have gone out.

## 4. Cursor

Cursor reads an `mcpServers` block from either file:

- every project: `%USERPROFILE%\.cursor\mcp.json`
- this project only: `C:\code\sangati-mcp\.cursor\mcp.json`

Settings, MCP, "Add new global MCP server" opens the first one.

All six servers, ready to paste. JSON needs the doubled backslashes:

```json
{
  "mcpServers": {
    "sangati-business": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\code\\sangati-mcp\\src\\servers\\business.mjs"],
      "env": {
        "SANGATI_SCOPES": "business:R,business:D,business:A",
        "SANGATI_DB": "C:\\code\\sangati-mcp\\data\\sangati.db"
      }
    },
    "sangati-finance": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\code\\sangati-mcp\\src\\servers\\finance.mjs"],
      "env": { "SANGATI_SCOPES": "finance:R,finance:D,finance:A" }
    },
    "sangati-time": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\code\\sangati-mcp\\src\\servers\\time.mjs"],
      "env": { "SANGATI_SCOPES": "time:R,time:D,time:A" }
    },
    "sangati-health": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\code\\sangati-mcp\\src\\servers\\health.mjs"],
      "env": { "SANGATI_SCOPES": "health:R,health:D,health:A" }
    },
    "sangati-people": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\code\\sangati-mcp\\src\\servers\\people.mjs"],
      "env": { "SANGATI_SCOPES": "people:R,people:D,people:A" }
    },
    "sangati-everyday": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\code\\sangati-mcp\\src\\servers\\everyday.mjs"],
      "env": { "SANGATI_SCOPES": "everyday:R,everyday:D,everyday:A" }
    }
  }
}
```

`SANGATI_DB` on the first server is there to make the point that the path is
absolute; every server defaults to `data\sangati.db` inside the repo, so the
other five do not need it.

If Node lives anywhere other than `C:\Program Files\nodejs`,
`(Get-Command node).Source` prints the path to put in `command`.

To write the file without a byte-order mark - Windows PowerShell's
`Set-Content -Encoding utf8` adds one, and not every JSON reader accepts it -
paste the block into a here-string and write it with .NET:

```powershell
$json = @'
{ ...the block above... }
'@
$path = "$env:USERPROFILE\.cursor\mcp.json"
New-Item -ItemType Directory -Force -Path (Split-Path $path) | Out-Null
[System.IO.File]::WriteAllText($path, $json)
```

Check that it parses, and that it names six servers:

```powershell
(Get-Content $path -Raw | ConvertFrom-Json).mcpServers.PSObject.Properties.Name
```

Then reload the window (Command Palette, "Developer: Reload Window"); the six
servers appear in Cursor's MCP panel with their tools.

## 5. Claude Desktop

Settings, Developer, "Edit Config" opens
`%APPDATA%\Claude\claude_desktop_config.json`. Put the same `mcpServers` block
in it, beside anything already there - one `"mcpServers"` key holds all of them,
so do not add a second. Then quit Claude Desktop completely (right-click the tray icon, Quit) and
start it again. Closing the window is not a restart.

If a server does not appear, its log is the place to look:

```powershell
Get-ChildItem "$env:APPDATA\Claude\logs" -Filter "mcp*.log"
Get-Content "$env:APPDATA\Claude\logs\mcp-server-sangati-business.log" -Tail 40
```

The usual cause is a relative path, or `node` not being on the PATH the app was
started with. The full path to `node.exe` removes the second one.

## 6. Scopes

Every tool declares R, D or A, and the server checks the grant before the
handler runs:

```powershell
$env:SANGATI_SCOPES = 'business:R'
node src\servers\business.mjs      # reads only; a write answers SCOPE_DENIED
```

Leave it unset and the server grants `<vertical>:R,D,A` and says so on stderr.
That is dev convenience, not a policy.

## 7. Settings: `.env`, or the client's `env` block

```powershell
Copy-Item .env.example .env
```

A `.env` at the repo root is read when a server or the CLI starts, and a
variable already set in the environment wins over the file, so a client's own
`env` block still decides for that client. Nothing in the file is required.

For one PowerShell session, if you would rather not keep a file:

```powershell
Get-Content .env | Where-Object { $_ -match '^\s*[A-Za-z_][A-Za-z0-9_]*\s*=' } | ForEach-Object {
  $k, $v = $_ -split '=', 2
  Set-Item -Path "env:$($k.Trim())" -Value $v.Trim()
}
```

What needs a key, and what each tool does without one, is in
[`status.md`](status.md). Every leaf that needs a credential refuses with
`NOT_CONFIGURED` and names the variable instead of returning an empty result.

## 8. What does not work on Windows as it stands

- `npm run demo:cli` runs `demo/demo-cli.sh`, which is bash. Use `npm run demo`
  (`node demo/demo-business.mjs`), the same loop in one process.
- `demo/terminal/capture.sh` and `demo/video/build.sh` are bash scripts, and
  `demo/terminal/render.py` and `demo/video/*.py` need Python with Pillow, plus
  ffmpeg for the videos. None of that is needed to run or test the servers, and
  the recorded frames and videos are not in this zip.
- Reading the text out of a **PDF** (`read_document_text`, and `read_page` on a
  PDF URL) shells out to `pdftotext`. On Windows that means installing poppler
  and putting `pdftotext.exe` on the PATH. Without it the tool refuses and says
  so; it never returns empty text as if the file were blank. Text, CSV and HTML
  need none of it.
- Running a server by hand (`node src\servers\business.mjs`) prints Node's
  `node:sqlite` experimental warning on stderr. The npm scripts suppress it. It
  is stderr, so it cannot corrupt the MCP stream either way.
- The console and the HTTP servers bind to `127.0.0.1` only. Reaching the
  console from another machine means changing `SANGATI_WEB_HOST`, and that is on
  purpose.
- The owner's console password is printed once, on the first run. Set
  `SANGATI_WEB_PASSWORD` before that if you would rather choose it.
- If a client calls a tool with an argument its schema does not allow, the error
  arrives as `MCP error -32603` from the SDK's own validation, which runs before
  Sangati's `BAD_ARGUMENTS` envelope. The message still names the field.
