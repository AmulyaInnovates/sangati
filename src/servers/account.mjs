// One MCP server for one signed-in account: every tool from the areas that
// account has paid for, and nothing else.
//
// This is the difference from a per-area server. The client connects once; the
// server asks the book which areas are in force at that moment, registers those
// areas' tools, and re-checks on every call. An upgrade or a lapse changes what
// the next request sees, with no reconnection.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VERTICALS_BY_ID } from '../shared/verticals.mjs';
import { registerGateTools, registerVerticalTools } from '../shared/registry.mjs';
import { ScopeSet } from '../shared/scopes.mjs';

export function buildAccountServer({ account, areas, caller = 'mcp-client', log = null }) {
  const known = (areas || []).filter((id) => VERTICALS_BY_ID[id]);
  if (!known.length) throw new Error('An account server needs at least one area.');
  const server = new McpServer(
    { name: 'sangati-account', version: '0.1.0' },
    {
      instructions: [
        `Sangati for one account, covering: ${known.join(', ')}.`,
        'Every tool is marked R (read), D (draft) or A (act). An A tool stops and returns APPROVAL_REQUIRED with the exact words and recipient it is bound to; call it again with approval_token once the owner approves.',
        'The areas on this connection are decided by the account and checked again on every call, so a tool that is missing here is an area this account has not paid for. When more than one area is on the connection, every tool name starts with its area, such as business_documents. A service the owner has not connected, such as Gmail or Calendar, refuses by name and says it is not connected; signing in to Sangati is not consent for those.',
      ].join(' '),
    },
  );
  const grants = new ScopeSet([
    ...known.flatMap((id) => [`${id}:R`, `${id}:D`, `${id}:A`]),
    'gate:read',
    'gate:chat',
  ]);
  // Two areas can each have a tool called "documents", so when a connection covers
  // more than one area every tool is named for its area: business_documents,
  // everyday_documents. A single-area connection keeps the plain names it has today.
  const multi = known.length > 1;
  for (const id of known) {
    const target = multi
      ? new Proxy(server, {
        get(t, prop, receiver) {
          if (prop === 'registerTool') return (name, config, handler) => t.registerTool(`${id}_${name}`, config, handler);
          return Reflect.get(t, prop, receiver);
        },
      })
      : server;
    registerVerticalTools({ server: target, vertical: VERTICALS_BY_ID[id], grants, caller, account, log: log || ((m) => process.stderr.write(`[sangati-account] ${m}\n`)) });
  }
  registerGateTools({ server, vertical: VERTICALS_BY_ID[known[0]], grants, caller: 'owner-console', account });
  return { server, grants, areas: known };
}
