// The field an action cannot run without, said in words before anything is
// looked up. Without this a handler searches for "undefined" and reports a row
// that was never named, which reads as a missing record rather than a missing
// argument.

import { ToolError } from './tool-error.mjs';

export function requireGiven(args, names, what) {
  const given = (names || []).filter((n) => args && args[n] !== undefined && args[n] !== null && String(args[n]).trim() !== '');
  if (!given.length) {
    const list = (names || []).join(' or ');
    throw new ToolError('BAD_ARGUMENTS', `${what} needs ${list}. Nothing ran.`);
  }
  return args[given[0]];
}
