// Generated from src/shared/verticals.mjs so the public catalogue cannot drift
// from the servers. Pure data: safe to import in a serverless function.

export const CATALOGUE = [
  {
    "id": "business",
    "name": "Business and entrepreneurship",
    "tools": 26
  },
  {
    "id": "finance",
    "name": "Financial management",
    "tools": 10
  },
  {
    "id": "time",
    "name": "Time and productivity",
    "tools": 12
  },
  {
    "id": "health",
    "name": "Health and wellbeing",
    "tools": 15
  },
  {
    "id": "people",
    "name": "People and relationships",
    "tools": 16
  },
  {
    "id": "everyday",
    "name": "Everyday operations",
    "tools": 21
  }
];

export const TOTAL_TOOLS = CATALOGUE.reduce((n, a) => n + a.tools, 0);

// The price ladder, one list, same numbers as the page and the licence doc.
export const PAISE = [0, 9900, 19800, 29700, 39600, 49500, 49900];

export const short = (a) => a.id.charAt(0).toUpperCase() + a.id.slice(1);
