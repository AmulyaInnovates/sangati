// GET /api/v1/<area>/tools — the tool list an agent host would see, as plain JSON.

import '../../_env.mjs';
import { authorise, cors, guard, ready, verticalFor, limited, keyFrom } from '../../_remote.mjs';
import { inputJsonSchema } from '../../../src/shared/registry.mjs';

export default guard(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (await limited(req, res, keyFrom(req))) return;
  const area = String(req.query.area || '');
  const auth = await authorise(req, area);
  if (!auth.ok) { res.status(auth.status).json(auth.body); return; }
  await ready();
  const vertical = verticalFor(area);
  const tools = vertical.tools.map((t) => ({
    name: t.name,
    title: t.title,
    scope: t.scope,
    ops: t.ops || [t.name],
    built: t.built,
    description: t.description,
    input: inputJsonSchema(t),
  }));
  res.status(200).json({
    area,
    server: vertical.mcpName,
    count: tools.length,
    how_to_call: `POST /api/v1/${area}/<tool_name> with a JSON body of arguments. An A tool stops and returns APPROVAL_REQUIRED.`,
    tools,
  });
});
