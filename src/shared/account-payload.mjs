// The account payload, built from a licence key alone.
//
// No database, no account table, no session: the key carries its own proof, so
// a visitor who holds a valid key sees exactly the areas that key names, with
// the expiry it carries. A visitor with no key is the empty state. Nothing here
// can mint a key, because only the public half is present.
//
// This one function is the whole contract, and both the local server and the
// deployed function call it, so the two cannot drift.

import { CATALOGUE, PAISE, TOTAL_TOOLS } from './catalogue.mjs';
import { verifyToken } from './licence-key.mjs';

// The entry a buyer pastes when they run the package themselves. On a hosted
// page there is no local install path to name, and this is the line that works
// anywhere.
export function entryFor(area, token) {
  const config = {
    mcpServers: {
      [`sangati-${area}`]: {
        command: 'npx',
        args: ['-y', 'sangati-mcp', 'serve', area],
        env: { SANGATI_LICENCE: token },
      },
    },
  };
  return { area, config, text: JSON.stringify(config, null, 2) };
}

export function accountPayload(key, { now = new Date() } = {}) {
  const raw = String(key || '').trim();
  const base = {
    catalogue: CATALOGUE,
    total_tools: TOTAL_TOOLS,
    price_paise: PAISE,
    licence_enforced: true,
  };
  if (!raw) {
    return {
      ...base,
      signed_in: false,
      reason: 'no key',
      account: null,
      areas: [],
      summary: { areas: 0, price_paise: 0, renews_at: [], past_due: 0, lapsed_areas: [] },
    };
  }
  const check = verifyToken(raw, { now });
  if (!check.ok) {
    return { ...base, signed_in: false, reason: check.reason, account: null, areas: [],
      summary: { areas: 0, price_paise: 0, renews_at: [], past_due: 0, lapsed_areas: [] } };
  }
  const p = check.payload;
  const area = CATALOGUE.find((a) => a.id === p.area);
  if (!area) {
    return { ...base, signed_in: false, reason: 'the key names an area this build does not have', account: null, areas: [],
      summary: { areas: 0, price_paise: 0, renews_at: [], past_due: 0, lapsed_areas: [] } };
  }
  const areas = [{
    id: area.id,
    name: area.name,
    tools: area.tools,
    status: p.status,
    renews_at: String(p.exp).slice(0, 10),
    price_paise: p.price_paise,
    entry: entryFor(area.id, raw),
    refusal: null,
  }];
  return {
    ...base,
    signed_in: true,
    reason: null,
    account: { id: p.account, name: null },
    areas,
    summary: {
      areas: 1,
      price_paise: p.price_paise,
      renews_at: [String(p.exp).slice(0, 10)],
      past_due: 0,
      lapsed_areas: [],
    },
  };
}
