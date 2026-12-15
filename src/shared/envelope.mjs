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
    ...(fields.book !== undefined && fields.book !== null ? { book: fields.book } : {}),
    ...(fields.data !== undefined ? { data: fields.data } : {}),
    ...(fields.error !== undefined ? { error: fields.error } : {}),
    ...(fields.approval !== undefined ? { approval: fields.approval } : {}),
    ...(fields.extra || {}),
  };
}

export function ok({ tool, vertical, scope, source, data, extra, book }) {
  return base({ tool, vertical, scope, source, status: STATUS.OK, data, extra, book });
}

export function approvalRequired({ tool, vertical, scope, source, approval, note, book }) {
  return base({
    tool, vertical, scope, source, status: STATUS.APPROVAL_REQUIRED,
    error: { code: 'APPROVAL_REQUIRED', message: note || 'This tool acts. It stops here until the owner says yes.' },
    approval,
    book,
  });
}

export function denied({ tool, vertical, scope, source, code, message, extra, book }) {
  return base({ tool, vertical, scope, source, status: STATUS.DENIED, error: { code, message }, extra, book });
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

export function failure({ tool, vertical, scope, source, code, message, hint, extra, book }) {
  return base({ tool, vertical, scope, source: source || 'none: the tool failed before it reached a source', status: STATUS.ERROR, error: { code, message, ...(hint ? { hint } : {}) }, extra, book });
}
