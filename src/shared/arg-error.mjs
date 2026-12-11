// One sentence for a wrong argument, then the machine detail.
//
// A model reads the sentence and fixes the call; a client reads the detail and
// maps the field. The sentence names the field and the type it wants, in the
// words the schema uses, and lists the fields the tool does take.
import { ToolError } from './tool-error.mjs';

const TYPE_WORDS = {
  string: 'a string',
  number: 'a number',
  int: 'a whole number',
  boolean: 'true or false',
  array: 'a list',
  object: 'an object',
};

function wanted(issue) {
  const t = issue.expected || issue.type || (issue.values ? 'one of the listed values' : null);
  if (issue.code === 'invalid_value' && Array.isArray(issue.values)) {
    return `one of: ${issue.values.slice(0, 12).join(', ')}`;
  }
  return TYPE_WORDS[t] || t || 'a different value';
}

export function badArguments(err, { tool = null, fields = [] } = {}) {
  const issues = Array.isArray(err && err.issues) ? err.issues : [];
  const list = fields.length ? fields.filter(Boolean) : [];
  const tail = list.length ? ` Fields: ${list.join(', ')}.` : '';
  if (!issues.length) {
    return new ToolError('BAD_ARGUMENTS', `${tool ? `${tool} ` : ''}could not use those arguments: ${err && err.message}${tail}`);
  }
  const named = issues.slice(0, 3).map((issue) => {
    const where = Array.isArray(issue.path) && issue.path.length ? issue.path.join('.') : 'the body';
    if (issue.code === 'invalid_type') return `${where} (${wanted(issue)})`;
    if (issue.code === 'too_small') return `${where} (at least ${issue.minimum}${issue.type === 'array' ? ' item' : ''})`;
    if (issue.code === 'too_big') return `${where} (at most ${issue.maximum})`;
    if (issue.code === 'invalid_value') return `${where} (${wanted(issue)})`;
    return `${where} (${issue.message})`;
  });
  const sentence = `${tool ? `${tool} ` : ''}needs ${named.join(', ')}.${tail}`;
  const detail = issues.map((i) => ({
    field: Array.isArray(i.path) ? i.path.join('.') : '',
    code: i.code,
    expected: i.expected || null,
    message: i.message,
  }));
  const out = new ToolError('BAD_ARGUMENTS', sentence);
  out.extra = { issues: detail };
  return out;
}
