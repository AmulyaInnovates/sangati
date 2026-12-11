// The links that leave Sangati and open somebody else's app.
//
// Every shape here was opened and read on 2026-12-11 before it was shipped. A
// platform whose search URL could not be confirmed is not in this file at all;
// it is named in DROPPED with the reason, so the list of what is missing is as
// visible as the list of what works. Nothing here books, orders or pays: a link
// opens the platform and the person finishes there, in their own account.

const VERIFIED_ON = '2026-12-11';

const enc = (s) => encodeURIComponent(String(s ?? '').trim());

export const PLATFORMS = [
  {
    id: 'swiggy',
    name: 'Swiggy',
    kind: 'food',
    about: 'Restaurants and dishes near the delivery address.',
    build: ({ query }) => `https://www.swiggy.com/search?query=${enc(query)}`,
    verified: 'Opened https://www.swiggy.com/search?query=biryani in a real browser on 2026-12-11: the Swiggy search page loaded, the query stayed in the URL, and the word was in the page.',
    limit: 'Swiggy asks for the delivery address itself. The link carries the search, not the address.',
  },
  {
    id: 'blinkit',
    name: 'Blinkit',
    kind: 'groceries',
    about: 'Groceries and household items delivered in minutes.',
    build: ({ query }) => `https://blinkit.com/s/?q=${enc(query)}`,
    verified: 'Opened https://blinkit.com/s/?q=milk in a real browser on 2026-12-11: the page title came back as "Buy milk Online | blinkit", so the query was read by the site.',
    limit: 'Blinkit asks for the delivery location first, then shows the results for the term.',
  },
  {
    id: 'bigbasket',
    name: 'BigBasket',
    kind: 'groceries',
    about: 'Groceries by the week, with brands and packs.',
    build: ({ query }) => `https://www.bigbasket.com/ps/?q=${enc(query)}`,
    verified: 'Fetched https://www.bigbasket.com/ps/?q=milk on 2026-12-11: 200, and the term was in the page that came back.',
    limit: 'The site picks the nearest store from the address saved in the account.',
  },
  {
    id: 'flipkart',
    name: 'Flipkart',
    kind: 'shopping',
    about: 'Products, prices and delivery dates.',
    build: ({ query }) => `https://www.flipkart.com/search?q=${enc(query)}`,
    verified: 'Fetched https://www.flipkart.com/search?q=milk on 2026-12-11: 200, and the page title came back as "Milk- Buy Products Online at Best Price in India".',
    limit: 'Search only. The cart and the address live in the Flipkart account.',
  },
];

// Checked, and not shipped. A guessed URL shape is worse than a missing one:
// the person taps it, lands on a home page, and trusts the next link less.
export const DROPPED = [
  { name: 'Amazon.in', tried: 'https://www.amazon.in/s?k=<term>', why: 'answered 503 to every fetch, from a plain request and from a real browser, so the page could not be read and the shape stays unconfirmed.' },
  { name: 'Zomato', tried: 'https://www.zomato.com/search?q=<term> and https://www.zomato.com/ncr/search?q=<term>', why: 'the first redirected to a city goodbye page and the second came back as Zomato\'s own 404.' },
  { name: 'Zepto', tried: 'https://www.zeptonow.com/search?query=<term>', why: 'the page loads as an empty shell and the term never appears in it, so there is nothing to confirm.' },
  { name: 'Uber Eats', tried: 'https://www.ubereats.com/search?q=<term>', why: 'the search URL redirects to the Uber Eats home page with the query left in a next= parameter, which is not a search.' },
  { name: 'Practo', tried: 'https://www.practo.com/search/doctors?q=<term>&city=<city>', why: 'answered Access Denied from its edge network on every attempt.' },
  { name: 'IRCTC', tried: 'https://www.irctc.co.in/nget/train-search', why: 'its train search is a form that posts, and there is no documented URL that carries a station or a date, so no link is shipped.' },
  { name: 'MakeMyTrip', tried: 'https://www.makemytrip.com/flight/search?itinerary=DEL-BOM-<date>&tripType=O&...', why: 'the search URL answered with a raw 200 and no page, so the parameters could not be confirmed.' },
  { name: 'Urban Company', tried: 'https://www.urbancompany.com/search?q=<term>', why: 'the page loads, but the term is not in the URL it settles on and not in the page, so it is not a search link.' },
];

export const VERIFIED = VERIFIED_ON;

export function platformsFor(kind) {
  if (!kind || kind === 'any') return PLATFORMS;
  return PLATFORMS.filter((p) => p.kind === kind);
}

export function buildLink(platformId, { query }) {
  const p = PLATFORMS.find((x) => x.id === platformId);
  if (!p) return null;
  return { id: p.id, name: p.name, kind: p.kind, url: p.build({ query }), about: p.about, limit: p.limit };
}

// ---- Uber ---------------------------------------------------------------
//
// Uber's own developer documentation is the source for every parameter name
// below (developer.uber.com/docs/riders/ride-requests/tutorials/deep-links):
// action=setPickup, pickup and dropoff as latitude/longitude/nickname, and
// pickup=my_location for the rider's own position. There is no booking here:
// the rider confirms the trip in the app, and a partner client_id plus an Uber
// account would be needed for anything more.

function qs(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') sp.append(k, String(v));
  return sp.toString();
}

export function uberLinks({ toName = null, toLat = null, toLon = null, fromName = null, fromLat = null, fromLon = null } = {}) {
  const params = { action: 'setPickup' };
  if (fromLat !== null && fromLon !== null) {
    params['pickup[latitude]'] = fromLat;
    params['pickup[longitude]'] = fromLon;
    if (fromName) params['pickup[nickname]'] = fromName;
  } else {
    params.pickup = 'my_location';
  }
  if (toLat !== null && toLon !== null) {
    params['dropoff[latitude]'] = toLat;
    params['dropoff[longitude]'] = toLon;
  }
  if (toName) params['dropoff[nickname]'] = toName;
  const query = qs(params);
  return {
    universal: `https://m.uber.com/ul/?${query}`,
    app: `uber://?${query}`,
    web: `https://m.uber.com/?${query}`,
    pinned: toLat !== null && toLon !== null,
  };
}
