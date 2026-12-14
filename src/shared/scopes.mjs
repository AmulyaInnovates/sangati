// Scope model.
//
// Every tool declares one or more of R (read), D (draft), A (act). An act asks for a
// yes when it leaves the account; a write inside the owner's own book runs and is
// undoable, so the label carries no promise of its own.
// A connection carries a grant list, e.g. "business:R,business:D,business:A".
// Enforcement happens in the registry before the handler runs, so a tool cannot
// forget to check its own scope.
//
// gate:read and gate:owner are the owner's side of the approval gate. They are
// never granted by default: the agent's connection must not be able to approve
// its own request.

export const R = 'R';
export const D = 'D';
export const A = 'A';

export const SCOPE_LABEL = {
  R: 'read',
  D: 'draft',
  A: 'act',
};

export class ScopeSet {
  constructor(grants) { this.grants = new Set(grants); }
  has(s) { return this.grants.has(s); }
  list() { return [...this.grants].sort(); }
}

// Parses SANGATI_SCOPES. Bare "R" means this server's vertical.
export function parseGrants(raw, vertical) {
  const out = [];
  for (const tokenRaw of String(raw || '').split(/[,\s]+/)) {
    const token = tokenRaw.trim();
    if (!token) continue;
    if (/^[RDA]$/.test(token)) out.push(`${vertical}:${token}`);
    else out.push(token);
  }
  return out;
}

// Dev mode: no SANGATI_SCOPES set. Grant the vertical's three scopes and
// gate:read, never gate:owner. Say so loudly on stderr.
export function resolveGrants(vertical, env = process.env) {
  const raw = env.SANGATI_SCOPES;
  if (raw === undefined || raw.trim() === '') {
    return {
      grants: new ScopeSet([`${vertical}:R`, `${vertical}:D`, `${vertical}:A`, 'gate:read']),
      mode: 'dev-open',
    };
  }
  return { grants: new ScopeSet(parseGrants(raw, vertical)), mode: 'explicit' };
}

export function requiredGrants(vertical, scope) {
  return String(scope).split(/[·+]/).map((s) => `${vertical}:${s.trim()}`).filter(Boolean);
}
