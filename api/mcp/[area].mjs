// Remote MCP over Streamable HTTP, one endpoint per area:
//
//   https://sangati-mcp.vercel.app/api/mcp/business
//
// A host that speaks MCP (Claude, Cursor, VS Code, the Inspector) points at that
// URL with the licence key as a bearer token, and gets the same tools, the same
// scopes, the same approval gate and the same licence check as the local install.
// Stateless: every POST carries its own request, so any instance can answer it.

import '../_env.mjs';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { authorise, cors, guard, ready, limited, tooBig, keyFrom } from '../_remote.mjs';
import { buildServer } from '../../src/servers/factory.mjs';

export const config = { api: { bodyParser: false } };

export default guard(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (tooBig(req, res)) return;

  const area = String(req.query.area || '');
  const auth = await authorise(req, area);
  if (!auth.ok) {
    res.setHeader('www-authenticate', 'Bearer realm="sangati"');
    res.status(auth.status).json(auth.body);
    return;
  }
  if (await limited(req, res, keyFrom(req))) return;
  if (req.method !== 'POST') {
    // Stateless streamable HTTP: no server-initiated stream and no session to delete.
    res.setHeader('allow', 'POST, OPTIONS');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: 'This endpoint answers MCP over POST. No SSE stream and no session to delete.' });
    return;
  }

  await ready();
  const { server } = buildServer(area, {
    grants: auth.grants,
    account: auth.account,
    caller: `http:${auth.account}`,
    log: (m) => process.stderr.write(`[sangati-mcp-http] ${m}\n`),
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
  await server.connect(transport);
  // Vercel may hand the JSON body over already parsed; the transport takes it
  // either way, from the stream or from this argument.
  const parsed = req.body && typeof req.body === 'object' ? req.body : undefined;
  await transport.handleRequest(req, res, parsed);
});
