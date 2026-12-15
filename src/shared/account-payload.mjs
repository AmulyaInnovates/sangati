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

// The entry a buyer pastes. The primary one is the hosted MCP endpoint: a URL
// and the key, no install and no package to publish. The local npx form stays
// beside it for anyone who would rather run the server themselves.
export const HOSTED_BASE = process.env.SANGATI_PUBLIC_URL || 'https://sangati.alpha-forge.dev';

export function entryFor(area, token) {
  const remoteUrl = `${HOSTED_BASE}/api/mcp/${area}`;
  const remote = {
    mcpServers: {
      [`sangati-${area}`]: {
        type: 'http',
        url: remoteUrl,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  };
  const local = {
    mcpServers: {
      [`sangati-${area}`]: {
        command: 'npx',
        args: ['-y', 'sangati-mcp', 'serve', area],
        env: { SANGATI_LICENCE: token },
      },
    },
  };
  return {
    area,
    remote_url: remoteUrl,
    config: remote,
    text: JSON.stringify(remote, null, 2),
    local: { config: local, text: JSON.stringify(local, null, 2), published: false },
  };
}

const ZERO = { areas: 0, price_paise: 0, renews_at: [], past_due: 0, lapsed_areas: [] };

// The connect entry is the real line a buyer pastes, but the package it names is
// not on npm yet, so running it today fails. Every surface that shows the entry
// says so until this flips. Flip it when `npm view sangati-mcp version` answers.
const PACKAGE_PUBLISHED = false;
const NOT_PUBLISHED = 'sangati-mcp is not on npm yet, so this local command fails today. '
  + 'The hosted entry above needs no install and works now.';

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
        published: true,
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
    // A demo key reports the demo book, not the account its payload was signed
    // with: that account is where one person's records live, and the demo key is
    // held by anyone. Everything downstream keys off this, so it has to be true
    // here rather than corrected later.
    account: { id: p.demo ? DEMO_BOOK_ACCOUNT : p.account, name: null },
    // The buyer's own key, once, in one place: what it is, what it unlocks and
    // when it stops. The same token the connect entries carry.
    licence: {
      key: raw,
      covers: ids,
      expires: areas.map((a) => a.renews_at).sort().slice(-1)[0] || null,
      filed_under: me ? (me.email || me.id) : null,
      signed_to_user: !!tied,
    },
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

// The demo book. Every published demo key names one book, and until now that name
// was "preview", the same account one person's own records had been filed under.
// A demo key is a shared key anyone can hold, so its book has to be a book nobody's
// records are in: this one, empty, created the first time it is used.
export const DEMO_BOOK_ACCOUNT = 'demo-book';

// The book a key names, as opposed to the book a session names. A demo key always
// names the demo book, whatever account its payload was signed with.
export function keyBookAccount(payload) {
  if (!payload) return null;
  if (payload.demo) return DEMO_BOOK_ACCOUNT;
  return payload.account && payload.account.id ? String(payload.account.id) : null;
}

// Which book a dashboard reads. The verified session decides it, never a key: a
// key presented in a browser may have been left there by somebody else, and
// reading its book is how one account came to see another account's records and
// files. Signed in, it is that person's own book. Not signed in, it is the key's
// own book, because a key is the only thing a visitor has. Neither, and there is
// no book: the caller must show an empty state rather than a shared default one.
export function storedAccountFor(user, payload) {
  const me = user && user.id ? String(user.id) : null;
  if (me) return me;
  return keyBookAccount(payload);
}

// The book a hosted request runs in, decided from the verified key alone. The
// guard and the MCP endpoint both go through this, so a demo key cannot read or
// write a person's book by any route.
export function bookAccountForKeyCheck(check) {
  return check && check.ok ? keyBookAccount(check.payload) : null;
}

// The book a visitor with no session may read. A demo key reads the demo book,
// which holds nobody's records. Any other key reads the book it names only while
// that book is nobody's: once a book is bound to a person, a key that names it
// gets nothing, which is the rule that keeps a key from becoming a read path.
export function signedOutBook(payload, { bound = false } = {}) {
  const book = keyBookAccount(payload);
  if (!book) return null;
  if (payload && payload.demo) return book;
  return bound ? null : book;
}
