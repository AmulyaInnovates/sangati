// Settings from a .env at the repo root.
//
// `Copy-Item .env.example .env` should mean something on Windows PowerShell as
// well as on bash, so the tree reads the file itself instead of asking the shell
// to export it. Nothing in the file is required: with no .env every default
// stands, and a variable already set in the environment wins over the file, so a
// client's own `env` block (Claude Desktop, Cursor) still decides for that
// client.
//
// This module is imported for its side effect, first, by bin/sangati.mjs and by
// src/servers/factory.mjs, so it runs before any module reads process.env at
// import time.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(import.meta.url), '../../..');

export function loadDotEnv(file = join(ROOT, '.env')) {
  if (!existsSync(file)) return { loaded: false, file };
  try {
    process.loadEnvFile(file);
    return { loaded: true, file };
  } catch (err) {
    // A malformed line is not worth stopping a server over: say it on stderr,
    // which is not the MCP transport, and carry on with what did load.
    process.stderr.write(`sangati: could not read ${file}: ${err.message}\n`);
    return { loaded: false, file };
  }
}

loadDotEnv();
