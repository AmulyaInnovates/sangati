// Generated from src/shared/verticals.mjs so the public catalogue cannot drift
// from the servers. Pure data: safe to import in a serverless function.
// Regenerate with: node tools/gen-catalogue.mjs

export const CATALOGUE = [
  {
    "id": "business",
    "name": "Business and entrepreneurship",
    "tools": 7,
    "actions": 35
  },
  {
    "id": "finance",
    "name": "Financial management",
    "tools": 10,
    "actions": 47
  },
  {
    "id": "time",
    "name": "Time and productivity",
    "tools": 7,
    "actions": 22
  },
  {
    "id": "health",
    "name": "Health and wellbeing",
    "tools": 9,
    "actions": 35
  },
  {
    "id": "people",
    "name": "People and relationships",
    "tools": 7,
    "actions": 27
  },
  {
    "id": "everyday",
    "name": "Everyday operations",
    "tools": 13,
    "actions": 57
  },
  {
    "id": "education",
    "name": "Education",
    "tools": 3,
    "actions": 22
  }
];

export const TOTAL_TOOLS = CATALOGUE.reduce((n, a) => n + a.tools, 0);
export const TOTAL_ACTIONS = CATALOGUE.reduce((n, a) => n + a.actions, 0);

// The price ladder, copied from src/shared/licence.mjs at generation time. It is
// the only ladder in the build; a test fails if the two ever disagree.
export const PAISE = [0,9900,18900,27500,35500,42900,49900,55900];

export const short = (a) => a.id.charAt(0).toUpperCase() + a.id.slice(1);
