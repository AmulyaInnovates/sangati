// What a client needs to find the sign-in for this MCP endpoint.
//
// The MCP authorization spec has a client look here first (or read the same URL
// from a WWW-Authenticate header on a 401) to learn which authorization server
// issues tokens for this resource and which scopes it understands. Clerk runs the
// authorization server; this file only points at it.
import '../../api/_env.mjs';

export const RESOURCE_PATH = '/.well-known/oauth-protected-resource';

const issuer = () => String(process.env.CLERK_ISSUER || 'https://clerk.alpha-forge.dev').replace(/\/$/, '');

// The one value this deployment is allowed to call itself. It comes from
// configuration only. It is never derived from the request, because a Host header
// is whatever the caller sends, and an audience a caller can choose is no
// audience at all.
export function configuredResource() {
  return String(process.env.SANGATI_MCP_RESOURCE || '').trim().replace(/\/$/, '') || null;
}

export function oauthSelf() {
  return String(process.env.SANGATI_OAUTH_SELF || '') === '1';
}

export function resourceDocument() {
  const resource = configuredResource();
  // Our own authorization server once it is switched on; Clerk until then, so a
  // half-finished sign-in is never advertised to a client.
  const self = resource ? resource.replace(/\/api\/mcp-account\/?$/, '').replace(/\/$/, '') : null;
  return {
    resource,
    authorization_servers: [oauthSelf() && self ? self : issuer()],
    // The same scope the authorization server advertises, so a client asking for
    // what this document lists is asking for what the token endpoint grants.
    scopes_supported: ['mcp'],
    bearer_methods_supported: ['header'],
    resource_documentation: resource ? `${resource.replace(/\/api\/mcp-account$/, '')}/account` : null,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') {
    res.setHeader('allow', 'GET, OPTIONS');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }
  const doc = resourceDocument();
  if (!doc.resource) {
    // Nothing to advertise: a client that reads a made-up resource here would
    // request a token for it and then be refused, which looks like a broken
    // product instead of a deployment that was never told what it serves.
    res.setHeader('cache-control', 'no-store');
    res.status(503).json({
      error: 'MCP_NOT_CONFIGURED',
      message: 'This deployment has not been told which resource it serves, so it advertises no sign-in. No call is served until SANGATI_MCP_RESOURCE is set.',
    });
    return;
  }
  res.setHeader('cache-control', 'public, max-age=300');
  res.setHeader('content-type', 'application/json');
  res.status(200).json(doc);
}
