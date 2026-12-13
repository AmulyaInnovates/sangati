import '../_env.mjs';
import { cors, guard, limited } from '../_remote.mjs';
import { OWNER_REQUIRED, ownerForLicence } from '../_owner.mjs';
import { areasOf, verifyToken } from '../../src/shared/licence-key.mjs';
import { ownerRules, ownerRevokeRule } from '../../src/shared/owner-rules.mjs';

export default guard(async (req, res) => {
  cors(res);
  res.setHeader('cache-control', 'no-store');
  res.setHeader('access-control-allow-headers', 'authorization, content-type, x-owner-session');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const key = /^Bearer\s+([^\s]+)$/i.exec(String(req.headers.authorization || ''))?.[1];
  const check = key ? verifyToken(key) : null;
  if (!check?.ok || check.payload.demo || ['preview', 'demo', 'buyer-test'].includes(check.payload.account)) { res.status(403).json(OWNER_REQUIRED); return; }
  if (await limited(req, res, key)) return;
  const owner = await ownerForLicence(req, check.payload);
  if (!owner) { res.status(403).json(OWNER_REQUIRED); return; }
  const areas = areasOf(check.payload);
  if (req.method === 'GET') { res.status(200).json({ rules:ownerRules(areas) }); return; }
  if (req.method !== 'POST') { res.setHeader('allow', 'GET, POST, OPTIONS'); res.status(405).json({error:'METHOD_NOT_ALLOWED'}); return; }
  const { action, rule_id } = req.body || {};
  if (action !== 'revoke' || typeof rule_id !== 'string' || !/^rule_[a-f0-9]{1,16}$/.test(rule_id)) { res.status(400).json({ error:'BAD_REQUEST', message:'Choose a saved rule to turn off.' }); return; }
  if (!ownerRevokeRule({ areas, ruleId:rule_id, owner:owner.id })) { res.status(404).json({ error:'RULE_NOT_FOUND', message:'That rule is not in this book.' }); return; }
  res.status(200).json({ ok:true });
});
