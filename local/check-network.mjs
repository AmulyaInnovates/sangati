#!/usr/bin/env node
// What the network switch is actually doing, and what the far end sees.
//
//   node local/check-network.mjs
//
// Prints the switch, then asks https://check.torproject.org/api/ip over it. On a
// machine with Tor running that answer carries "IsTor": true and the exit address;
// with the switch off, or with Tor not running, it prints the refusal instead. It
// never falls back to the ordinary internet to get an answer.

import { installNetwork, policy, describePolicy, NetworkRefused } from './network.mjs';

const p = policy();
console.log(`switch: SANGATI_NETWORK=${p.asked}`);
console.log(describePolicy(p));
installNetwork();

// Two questions, in this order: what address the far end sees, and whether that
// far end is a Tor exit. The second needs check.torproject.org, which some networks
// cannot reach; when it cannot be reached the first answer still stands and the
// second is reported as unanswered rather than guessed.
try {
  const who = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(20000) });
  const seen = await who.text();
  console.log(`exit address as the far end sees it: ${seen.trim()}`);
} catch (err) {
  if (err instanceof NetworkRefused) console.log(`refused (${err.code}): ${err.message}`);
  else console.log(`exit address: could not be read (${err?.message || err})`);
}

try {
  const res = await fetch('https://check.torproject.org/api/ip', { signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  console.log(`check.torproject.org answered ${res.status}: ${text.trim()}`);
  let body = {};
  try { body = JSON.parse(text); } catch { /* not JSON: the status line is the answer */ }
  if (body.IsTor === true) console.log(`verdict: this call left through Tor, exit ${body.IP}`);
  else if (body.IsTor === false) console.log(p.mode === 'direct'
    ? `verdict: this call did NOT go through Tor; the far end saw ${body.IP}. That is what the direct setting does: the ordinary internet.`
    : `verdict: this call did NOT go through Tor; the far end saw ${body.IP}. Something is listening on ${p.proxy} and forwarding to the open internet, so the exit is not a Tor exit.`);
} catch (err) {
  if (err instanceof NetworkRefused) console.log(`tor verdict: refused (${err.code}): ${err.message}`);
  else console.log(`tor verdict: check.torproject.org could not be read from here (${err?.message || err}); the exit address above is still what the far end saw.`);
}
