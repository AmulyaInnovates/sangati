// POST /api/v1/<area>/<tool> — run one tool and return the envelope the MCP
// surface returns. Same scopes, same licence check, same approval gate, same
// source and timestamp on the result.

import '../../_env.mjs';
import { authorise, cors, guard, ready, verticalFor } from '../../_remote.mjs';
import { dispatch } from '../../../src/shared/registry.mjs';

export default guard(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST, OPTIONS');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: 'Run a tool with POST and a JSON body of arguments.' });
    return;
  }
  const area = String(req.query.area || '');
  const name = String(req.query.tool || '');
  const auth = await authorise(req, area);
  if (!auth.ok) { res.status(auth.status).json(auth.body); return; }
  await ready();
  const vertical = verticalFor(area);
  const tool = vertical.tools.find((t) => t.name === name);
  if (!tool) {
    res.status(404).json({ error: 'UNKNOWN_TOOL', message: `${area} has no tool "${name}". GET /api/v1/${area}/tools lists them.` });
    return;
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const envelope = await dispatch({
    vertical, tool, args: body, grants: auth.grants, account: auth.account,
    caller: `api:${auth.account}`,
    log: (m) => process.stderr.write(`[sangati-api] ${m}\n`),
  });
  res.status(200).json(envelope);
});
