// What a client needs to find the sign-in for this MCP endpoint.
//
// The MCP authorization spec has a client look here first (or read the same URL
// from a WWW-Authenticate header on a 401) to learn which authorization server
// issues tokens for this resource and which scopes it understands. Clerk runs the
// authorization server; this file only points at it.
import './_env.mjs';

export const RESOURCE_PATH = '/.well-known/oauth-protected-resource';

const issuer = () => String(process.env.CLERK_ISSUER || 'https://clerk.alpha-forge.dev').replace(/\/$/, '');

export function resourceDocument({ origin = null } = {}) {
  const resource = String(process.env.SANGATI_MCP_RESOURCE || (origin ? `${origin}/api/mcp-account` : '')).replace(/\/$/, '');
  return {
    resource,
    authorization_servers: [issuer()],
    scopes_supported: ['profile'],
    bearer_methods_supported: ['header'],
    resource_documentation: `${resource ? resource.replace(/\/api\/mcp-account$/, '') : ''}/account`,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') {
    res.setHeader('allow', 'GET, OPTIONS');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }
  res.setHeader('cache-control', 'public, max-age=300');
  res.setHeader('content-type', 'application/json');
  const proto = String(req.headers['x-forwarded-proto'] || 'https');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  res.status(200).json(resourceDocument({ origin: host ? `${proto}://${host}` : null }));
}
