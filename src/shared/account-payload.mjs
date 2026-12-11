// The account payload, built from a licence key, plus the Clerk user the server
// has already verified (or nothing at all).
//
// No database and no account table: the key carries its own proof, so a visitor
// who holds a valid key sees exactly the areas that key names, with the expiry
// it carries. A visitor with no key is the empty state. Nothing here can mint a
// key, because only the public half is present.
//
// `user` never comes from the browser. api/account.mjs checks the Clerk session
// token and passes the verified subject in; a key that names a `uid` is only
// honoured when that verified subject matches it. The page may show whatever it
// likes about who it is, but nothing here trusts it.
//
// This one function is the whole contract, and both the local server and the
// deployed function call it, so the two cannot drift.

import { CATALOGUE, PAISE, TOTAL_TOOLS } from './catalogue.mjs';
import { areasOf, verifyToken } from './licence-key.mjs';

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

const ZERO = { areas: 0, price_paise: 0, renews_at: [], past_due: 0, lapsed_areas: [] };

// The connect entry is the real line a buyer pastes, but the package it names is
// not on npm yet, so running it today fails. Every surface that shows the entry
// says so until this flips. Flip it when `npm view sangati-mcp version` answers.
const PACKAGE_PUBLISHED = false;
const NOT_PUBLISHED = 'sangati-mcp is not on npm yet, so this command fails today. '
  + 'It is the entry a buyer will paste once the package is published.';

export function accountPayload(key, { now = new Date(), user = null } = {}) {
  const raw = String(key || '').trim();
  const me = user && user.id ? { id: String(user.id), email: user.email || null } : null;
  const base = {
    catalogue: CATALOGUE,
    total_tools: TOTAL_TOOLS,
    price_paise: PAISE,
    licence_enforced: true,
    package_published: PACKAGE_PUBLISHED,
    user: me,
    key_tied: false,
    demo: false,
  };
  const refused = (reason, extra = {}) => ({
    ...base, signed_in: false, reason, account: null, areas: [], summary: { ...ZERO }, ...extra,
  });

  if (!raw) return refused('no key');
  const check = verifyToken(raw, { now });
  if (!check.ok) return refused(check.reason);

  const p = check.payload;
  const ids = areasOf(p);
  const known = ids.filter((id) => CATALOGUE.some((a) => a.id === id));
  if (known.length !== ids.length) return refused('the key names an area this build does not have');

  // A key can carry the Clerk user it was issued to. Without a verified session
  // that names the same user, the key is not shown at all.
  const tied = typeof p.uid === 'string' && p.uid ? p.uid : null;
  if (tied) {
    if (!me) {
      return refused('this key is tied to a Sangati account. Sign in to use it.',
        { key_tied: true, demo: !!p.demo });
    }
    if (me.id !== tied) {
      return refused('this key is tied to a different Sangati account',
        { key_tied: true, demo: !!p.demo });
    }
  }

  const areas = ids.map((id) => {
    const area = CATALOGUE.find((a) => a.id === id);
    return {
      id: area.id,
      name: area.name,
      tools: area.tools,
      status: p.status,
      renews_at: String(p.exp).slice(0, 10),
      price_paise: ids.length === 1 ? p.price_paise : null,
      entry: {
        ...entryFor(area.id, raw),
        published: PACKAGE_PUBLISHED,
        note: PACKAGE_PUBLISHED ? null : NOT_PUBLISHED,
      },
      refusal: null,
    };
  });

  return {
    ...base,
    key_tied: !!tied,
    demo: !!p.demo,
    signed_in: true,
    reason: null,
    account: { id: p.account, name: null },
    areas,
    summary: {
      areas: areas.length,
      price_paise: p.price_paise,
      renews_at: [String(p.exp).slice(0, 10)],
      past_due: 0,
      lapsed_areas: [],
    },
  };
}
