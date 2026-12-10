// The result envelope. Every tool returns one of these, and every one of them
// names a source and a timestamp. Rule 01 of the plan: a tool that cannot name
// its source does not ship.

import { nowIso } from './time.mjs';

export const STATUS = {
  OK: 'ok',
  APPROVAL_REQUIRED: 'approval_required',
  DENIED: 'denied',
  STUB: 'stub',
  ERROR: 'error',
};

function base(fields) {
  return {
    tool: fields.tool,
    vertical: fields.vertical,
    scope: fields.scope,
    status: fields.status,
    ok: fields.status === STATUS.OK,
    source: fields.source,
    timestamp: fields.timestamp || nowIso(),
    ...(fields.data !== undefined ? { data: fields.data } : {}),
    ...(fields.error !== undefined ? { error: fields.error } : {}),
    ...(fields.approval !== undefined ? { approval: fields.approval } : {}),
    ...(fields.extra || {}),
  };
}

export function ok({ tool, vertical, scope, source, data, extra }) {
  return base({ tool, vertical, scope, source, status: STATUS.OK, data, extra });
}

export function approvalRequired({ tool, vertical, scope, source, approval, note }) {
  return base({
    tool, vertical, scope, source, status: STATUS.APPROVAL_REQUIRED,
    error: { code: 'APPROVAL_REQUIRED', message: note || 'This tool acts. It stops here until the owner says yes.' },
    approval,
  });
}

export function denied({ tool, vertical, scope, source, code, message, extra }) {
  return base({ tool, vertical, scope, source, status: STATUS.DENIED, error: { code, message }, extra });
}

export function stub({ tool, vertical, scope, code = 'NOT_IMPLEMENTED', message, blockedOn, plannedSource, extra }) {
  return base({
    tool, vertical, scope,
    status: STATUS.STUB,
    source: plannedSource ? `none yet (stub). Planned source: ${plannedSource}` : 'none yet (stub)',
    error: { code, message, blocked_on: blockedOn },
    extra,
  });
}

export function failure({ tool, vertical, scope, source, code, message, extra }) {
  return base({ tool, vertical, scope, source: source || 'none: the tool failed before it reached a source', status: STATUS.ERROR, error: { code, message }, extra });
}

export function toContent(env) {
  return {
    content: [{ type: 'text', text: JSON.stringify(env, null, 2) }],
    isError: env.status === STATUS.ERROR,
  };
}

// Compact one-line form for the audit log and the demo transcript.
export function oneLine(env) {
  const bits = [`${env.vertical}/${env.tool}`, env.scope, env.status];
  if (env.error?.code) bits.push(env.error.code);
  if (env.approval?.id) bits.push(`approval=${env.approval.id}`);
  return bits.join(' ');
}
