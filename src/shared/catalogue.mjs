// Generated from src/shared/verticals.mjs so the public catalogue cannot drift
// from the servers. Pure data: safe to import in a serverless function.
// Regenerate with: node tools/gen-catalogue.mjs

export const CATALOGUE = [
  {
    "id": "business",
    "name": "Business and entrepreneurship",
    "tools": 7,
    "actions": 32
  },
  {
    "id": "finance",
    "name": "Financial management",
    "tools": 10,
    "actions": 39
  },
  {
    "id": "time",
    "name": "Time and productivity",
    "tools": 7,
    "actions": 20
  },
  {
    "id": "health",
    "name": "Health and wellbeing",
    "tools": 9,
    "actions": 32
  },
  {
    "id": "people",
    "name": "People and relationships",
    "tools": 8,
    "actions": 24
  },
  {
    "id": "everyday",
    "name": "Everyday operations",
    "tools": 10,
    "actions": 42
  },
  {
    "id": "education",
    "name": "Education",
    "tools": 3,
    "actions": 8
  }
];

export const TOTAL_TOOLS = CATALOGUE.reduce((n, a) => n + a.tools, 0);
export const TOTAL_ACTIONS = CATALOGUE.reduce((n, a) => n + a.actions, 0);

// The price ladder, one list, same numbers as the page and the licence doc.
export const PAISE = [0, 9900, 19800, 29700, 39600, 49500, 49900];

export const short = (a) => a.id.charAt(0).toUpperCase() + a.id.slice(1);
