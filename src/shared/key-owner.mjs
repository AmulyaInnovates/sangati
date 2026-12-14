// Who owns a licence account, for the dashboard's key controls.
//
// A licence key is issued by the operator with an account name in it, and that
// name is not a Clerk user id: it is whatever the key was issued for. The signed-
// in person and the key's account therefore have to be bound somewhere, or the
// dashboard cannot tell whether the person holding the key is the person it was
// issued to.
//
// The binding is made the first time a signed-in person acts on a key: the key
// proves the account, the session proves the person, and the pair is written down.
// From then on only that person can act on that account's keys. Someone else who
// presents the same key is refused by name, and an operator can move the binding
// by editing the row.
//
// This is not an escalation: a person who holds a working key could already use
// it. What the binding stops is one signed-in account acting on another account's
// keys.
import { get, run } from './db.mjs';
import { nowIso } from './time.mjs';

const CREATE = `CREATE TABLE IF NOT EXISTS licence_owner (
  account text primary key,
  sub text not null,
  claimed_at text not null
)`;

export function ownerOf(account) {
  const who = String(account || '').trim();
  if (!who) return null;
  try {
    return get('SELECT account, sub, claimed_at FROM licence_owner WHERE account = ?', who) || null;
  } catch {
    return null;
  }
}

// The owner, claiming the account for this session if nobody has yet.
export function claimOwner({ account, sub, now = null }) {
  const who = String(account || '').trim();
  const person = String(sub || '').trim();
  if (!who || !person) return { ok: false, reason: 'a claim needs both an account and a person' };
  const at = now || nowIso();
  const existing = ownerOf(who);
  if (existing && existing.sub !== person) {
    return { ok: false, reason: 'this account is already bound to another signed-in person', owner: existing.sub, claimed_at: existing.claimed_at };
  }
  if (!existing) {
    run(CREATE);
    run('INSERT OR REPLACE INTO licence_owner (account, sub, claimed_at) VALUES (?, ?, ?)', who, person, at);
  }
  return { ok: true, account: who, sub: person, claimed_at: existing ? existing.claimed_at : at, claimed: !existing };
}
