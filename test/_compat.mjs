// Test shim for the merged surface.
//
// The suites were written when every action had its own tool name. The surface
// is now one tool per noun with an `op`, so a suite that asks for
// read_medicine_list is asking for medicines with op list. This hands back the
// merged tool with an input schema that injects the op, so the same suite proves
// the same behaviour through the merged tool, with the same arguments.
import { resolveOld } from '../src/shared/merge.mjs';

export function compatTool(vertical, name) {
  const direct = vertical.tools.find((t) => t.name === name);
  if (direct) return direct;
  const hit = resolveOld(vertical, name);
  if (!hit) return undefined;
  const proxy = Object.create(hit.tool);
  Object.defineProperty(proxy, 'input', {
    // The old name becomes __op so a caller that passes the inner tool's own op
    // (google_read + op gmail_search) keeps it.
    value: { parse: (v) => ({ ...(v || {}), __op: hit.op }) },
    enumerable: true,
  });
  Object.defineProperty(proxy, 'scopeFor', {
    // The scope of the op actually called, not the first op of the group.
    value: (args) => String(hit.tool.scopeFor
      ? hit.tool.scopeFor({ ...(args || {}), __op: (args && args.__op) || hit.op })
      : hit.tool.scope),
    enumerable: true,
  });
  delete proxy.schema;
  return proxy;
}

export function compatArgs(tool, args) {
  return args;
}
