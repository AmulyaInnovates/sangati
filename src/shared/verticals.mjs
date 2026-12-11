// The seven verticals, in the plan's order, with the plan's counts. Documents are not
// an area of their own: each area carries the file tools that belong to its rows.

import { businessVertical } from '../verticals/business/tools.mjs';
import { financeVertical } from '../verticals/finance/tools.mjs';
import { timeVertical } from '../verticals/time/tools.mjs';
import { healthVertical } from '../verticals/health/tools.mjs';
import { peopleVertical } from '../verticals/people/tools.mjs';
import { everydayVertical } from '../verticals/everyday/tools.mjs';
import { educationVertical } from '../verticals/education/tools.mjs';

export const VERTICALS = [businessVertical, financeVertical, timeVertical, healthVertical, peopleVertical, everydayVertical, educationVertical];

export const VERTICALS_BY_ID = Object.fromEntries(VERTICALS.map((v) => [v.id, v]));

export function totalTools() {
  return VERTICALS.reduce((sum, v) => sum + v.tools.length, 0);
}

export function builtCounts(vertical = null) {
  const list = vertical ? [VERTICALS_BY_ID[vertical]] : VERTICALS;
  const out = { real: 0, partial: 0, upstream: 0, stub: 0 };
  for (const v of list) for (const t of v.tools) out[t.built] = (out[t.built] || 0) + 1;
  return out;
}

export function planCounts(vertical = null) {
  const list = vertical ? [VERTICALS_BY_ID[vertical]] : VERTICALS;
  const out = { usable: 0, close: 0, ours: 0 };
  for (const v of list) for (const t of v.tools) out[t.status] = (out[t.status] || 0) + 1;
  return out;
}
