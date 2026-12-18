// One MCP server for one signed-in account: every tool there is, with the areas
// in force on that account answering for real and the rest saying plainly that
// the area is not on yet.
//
// This is the difference from a per-area server. The client connects once; the
// server asks the book which areas are in force at that moment, registers every
// area's tools, and lets a call decide. An upgrade or a lapse changes what the
// next call does, with no reconnection and without a connector that greets
// someone with nothing.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VERTICALS_BY_ID } from '../shared/verticals.mjs';
import { registerGateTools, registerVerticalTools } from '../shared/registry.mjs';
import { ScopeSet } from '../shared/scopes.mjs';

// A person reading this has to be able to do something with it. Until payments
// open there is no button anywhere that adds an area back, so the sentence says
// that plainly rather than sending them to a page that cannot help.
export function notInForce(id) {
  return {
    content: [{
      type: 'text',
      text: `The ${id} tools are switched off on this account, so nothing ran. `
        + 'They can be switched back on when payments open; every other area on the account keeps working.',
    }],
  };
}

export function buildAccountServer({ account, areas, active = null, caller = 'mcp-client', log = null }) {
  const known = (areas || []).filter((id) => VERTICALS_BY_ID[id]);
  if (!known.length) throw new Error('An account server needs at least one area.');
  const inForce = new Set((active || known).map(String));
  const server = new McpServer(
    { name: 'sangati-account', version: '0.1.0' },
    {
      instructions: [
        `Sangati for one account, covering: ${known.join(', ')}.`,
        `Areas in force on this account right now: ${[...inForce].join(', ') || 'none yet'}. A tool from an area that is switched off answers with one plain sentence saying so and that it can come back when payments open; it never runs and it never invents a result.`,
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
    const live = inForce.has(id);
    const target = new Proxy(server, {
      get(t, prop, receiver) {
        if (prop === 'registerTool') {
          return (name, config, handler) => t.registerTool(multi || !live ? `${id}_${name}` : name, config, live ? handler : () => notInForce(id));
        }
        return Reflect.get(t, prop, receiver);
      },
    });
    registerVerticalTools({ server: target, vertical: VERTICALS_BY_ID[id], grants, caller, account, log: log || ((m) => process.stderr.write(`[sangati-account] ${m}\n`)) });
  }
  registerGateTools({ server, vertical: VERTICALS_BY_ID[known[0]], grants, caller: 'owner-console', account });
  return { server, grants, areas: known };
}
