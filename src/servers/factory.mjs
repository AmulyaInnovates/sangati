// One MCP server per vertical. The factory is the only thing a server file has to
// do: name the vertical, get its scopes, register its tools and the owner's gate,
// and listen on stdio.
//
// stdout is the MCP transport. Nothing here may print to it. Diagnostics go to
// stderr.

import '../shared/env.mjs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { VERTICALS_BY_ID } from '../shared/verticals.mjs';
import { registerGateTools, registerVerticalTools } from '../shared/registry.mjs';
import { resolveGrants } from '../shared/scopes.mjs';
import { dbLabel, ensureSeeded } from '../shared/db.mjs';
import { totalTools } from '../shared/verticals.mjs';

export function buildServer(verticalId, { caller = 'mcp-client', grants: givenGrants = null, log = null, account = 'demo' } = {}) {
  const vertical = VERTICALS_BY_ID[verticalId];
  if (!vertical) throw new Error(`Unknown vertical "${verticalId}". Try: business, finance, time, health, people, everyday, education.`);

  const resolved = givenGrants ? { grants: givenGrants, mode: 'token' } : resolveGrants(verticalId);
  const { grants, mode } = resolved;
  const server = new McpServer(
    { name: vertical.mcpName, version: '0.1.0' },
    {
      instructions: [
        `${vertical.name} vertical of the Sangati MCP tree.`,
        `Every tool is marked R (read), D (draft) or A (act). An A tool stops and returns APPROVAL_REQUIRED with the exact words and recipient it is bound to; call it again with approval_token once the owner approves. The result says which yes it needs: decidable_in_chat true means a write into the owner's own book, which gate_decide can decide here; false means it leaves the account, reaches a person or moves money, and only the owner's own tap on the signed-in account page can decide it (gate_decide answers PAGE_REQUIRED and the approval stays waiting).`,
        `Every result carries source and timestamp. A tool that cannot reach its source refuses by name (NOT_CONFIGURED, NOT_FOUND) and says what is missing; no tool invents data.`,
      ].join(' '),
    },
  );

  registerVerticalTools({ server, vertical, grants, caller, account, log: log || ((m) => process.stderr.write(`[${vertical.mcpName}] ${m}\n`)) });
  registerGateTools({ server, vertical, grants, caller: 'owner-console', account });

  if (mode === 'dev-open') {
    process.stderr.write(`[${vertical.mcpName}] SANGATI_SCOPES is not set: granting ${verticalId}:R,D,A and gate:read. gate:owner is never granted. Set SANGATI_SCOPES to narrow this.\n`);
  }

  return { server, vertical, grants, mode };
}

export async function serve(verticalId, { caller = 'mcp-client' } = {}) {
  const seeded = await ensureSeeded();
  if (seeded) process.stderr.write(`[sangati] seeded the demo shop into ${dbLabel}\n`);
  const { server, vertical } = buildServer(verticalId, { caller });
  await server.connect(new StdioServerTransport());
  process.stderr.write(`[${vertical.mcpName}] listening on stdio · ${vertical.tools.length} tools + 3 gate tools · of ${totalTools()} in the tree\n`);
  return server;
}
