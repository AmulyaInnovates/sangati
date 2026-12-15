// The catalogue, for every page that shows a count.
//
// One file, one fetch. The homepage, the explorer, the area pages and the app all
// read this, so they cannot disagree about 68 tools or 311 actions: the numbers
// come from /browse.json, which is generated from the live registry by
// tools/gen-browse.mjs. Nothing here invents a tool, a name or a count.
//
//   import { loadCatalogue, totals, areaById, flatten, search } from '/assets/catalogue.js';

let cached = null;

/** Fetch and cache /browse.json. Resolves to { total_tools, total_actions, areas }. */
export function loadCatalogue() {
  if (!cached) {
    cached = fetch('/browse.json', { headers: { accept: 'application/json' } })
      .then((res) => {
        if (!res.ok) throw new Error(`the catalogue did not load (${res.status})`);
        return res.json();
      })
      .then((data) => {
        if (!Array.isArray(data.areas) || !data.areas.length) throw new Error('the catalogue is empty');
        return data;
      })
      .catch((err) => {
        cached = null;
        throw err;
      });
  }
  return cached;
}

/** The three numbers the site quotes, from the data rather than from the markup. */
export function totals(catalogue) {
  return {
    areas: catalogue.areas.length,
    tools: catalogue.total_tools,
    actions: catalogue.total_actions,
  };
}

export function areaById(catalogue, id) {
  return catalogue.areas.find((a) => a.id === id) || null;
}

/** Every tool, with its area attached, in catalogue order. */
export function flatten(catalogue) {
  return catalogue.areas.flatMap((area) =>
    area.list.map((tool) => ({
      ...tool,
      area: area.id,
      areaName: area.name,
    })),
  );
}

/** Case-insensitive search over a tool's title, its callable name and its actions. */
export function search(tools, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return tools;
  return tools.filter((t) =>
    t.title.toLowerCase().includes(q) ||
    t.name.toLowerCase().includes(q) ||
    t.actions.some((a) => String(a).toLowerCase().includes(q)),
  );
}

/** "8 tools · 52 actions" — the site's own phrasing, singular handled. */
export function countLine(tools, actions) {
  const t = `${tools} ${tools === 1 ? 'tool' : 'tools'}`;
  const a = `${actions} ${actions === 1 ? 'action' : 'actions'}`;
  return `${t} · ${a}`;
}
