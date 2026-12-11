// The plain API underneath the MCP surface. No client library, no protocol: one
// GET to see what an area holds, one POST to run a tool.
//
//   GET  /api/v1/business/tools          every tool, with its scope and inputs
//   POST /api/v1/business/read_unpaid_invoices   {"": "…"} -> one result envelope
//
// The licence key goes in the same two places as on the MCP endpoint.

import { AREAS, cors } from '../_remote.mjs';
import { CATALOGUE } from '../../src/shared/catalogue.mjs';

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const base = `https://${req.headers.host || 'sangati-mcp.vercel.app'}`;
  res.status(200).json({
    name: 'sangati',
    what: 'Six areas of one person\'s book, as an MCP server and as a plain HTTP API.',
    auth: 'Authorization: Bearer <licence key>, or ?key=<licence key> on any endpoint.',
    documents: {
      what: 'Makes real files from the book: a PDF statement and a PowerPoint review.',
      mcp: `${base}/api/mcp/documents`,
      list: `${base}/api/v1/documents/tools`,
      call: `${base}/api/v1/documents/<tool_name>`,
      files: `${base}/api/v1/files/<document_id>`,
      note: 'Included with any licence while its price is undecided. It is not on the six-area price list.',
    },
    areas: CATALOGUE.map((a) => ({
      id: a.id,
      name: a.name,
      tools: a.tools,
      mcp: `${base}/api/mcp/${a.id}`,
      list: `${base}/api/v1/${a.id}/tools`,
      call: `${base}/api/v1/${a.id}/<tool_name>`,
    })),
    note: 'A preview key covers the areas it names. A tool that needs a value it was not given says so and runs nothing.',
    durability: 'Reads and writes are kept. The book is one SQLite file in the function instance, and it is snapshotted '
      + 'to Postgres after any request that wrote and restored before any request that reads, under a lease so two '
      + 'instances cannot overwrite each other. A write survives a cold start, a new instance and a redeploy. The hosted '
      + 'book is one shared demo book, not one book per buyer, until accounts own their own.',
  });
}
