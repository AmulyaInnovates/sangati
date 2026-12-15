// Writes the pages that are made of catalogue data: /tools and /tools/<area>.
//
// One source: public/browse.json, which tools/gen-browse.mjs generates from the
// live registry. Every count on these pages comes from it, so a page cannot
// quote a number the product does not have. Run both, in this order, after
// changing any area's tools:
//
//   node tools/gen-browse.mjs && node tools/gen-site.mjs
//
// The pages are static HTML with every tool written into the markup, so the
// catalogue is readable with no script at all. The only script on /tools filters
// what is already there.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const write = (p, body) => {
  const url = new URL(`../public/${p}`, import.meta.url);
  mkdirSync(new URL('.', url), { recursive: true });
  writeFileSync(url, body);
};

const catalogue = JSON.parse(read('browse.json'));
const logo = read('assets/sangati-lockup.svg')
  .replace(/\scolor="[^"]*"/, '')
  .replace(/\sxmlns="[^"]*"/, '')
  .replace(/\s+/g, ' ')
  .trim();

// The routes that exist. A link only appears once its page is real, so the site
// never ships a dead link; each later stage adds its own entry here.
const NAV = [
  { href: '/tools', label: 'Tools' },
];

// The seven areas, in the prompt's words. Kept here, next to the counts, so the
// area page and the explorer describe an area the same way.
const AREA_COPY = {
  business: 'Manage the moving parts of running work and building a business.',
  finance: 'Work with financial records, money management and financial operations.',
  time: 'Organise time, tasks and work.',
  health: 'Keep health-related information and wellbeing activities organised.',
  people: 'Work with information and activities involving people in your life.',
  everyday: 'Handle practical operations and recurring everyday tasks.',
  education: 'Support learning, educational work and academic organisation.',
};

// The short name, for a filter chip on a phone. The full name is on the page a
// reader lands on, so the chip does not have to carry it.
const SHORT = {
  business: 'Business',
  finance: 'Finance',
  time: 'Time',
  health: 'Health',
  people: 'People',
  everyday: 'Everyday',
  education: 'Education',
};

const AREA_TAG = {
  business: 'business',
  finance: 'finance',
  time: 'time',
  health: 'health',
  people: 'people',
  everyday: 'everyday',
  education: 'education',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (x) => Number(x).toLocaleString('en-IN');
const plural = (x, one, many) => `${n(x)} ${x === 1 ? one : many}`;

const T = catalogue.total_tools;
const A = catalogue.total_actions;

function head({ title, description, canonical, current }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#F2EDE3">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Sangati">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<link rel="canonical" href="https://sangati.alpha-forge.dev${canonical}">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<div class="grain"></div>
<div class="wrap">
${header(current)}
`;
}

function header(current) {
  const links = NAV.map(
    (l) => `      <a href="${l.href}"${l.href === current ? ' aria-current="page"' : ''}>${esc(l.label)}</a>`,
  ).join('\n');
  const sheet = NAV.map((l) => `      <a href="${l.href}">${esc(l.label)}</a>`).join('\n');
  return `  <header class="top">
    <a class="logo" href="/" aria-label="Sangati, home">${logo}</a>
    <nav class="nav" aria-label="Sections">
${links}
    </nav>
    <div class="auth"><a class="authbtn" href="/account">Sign in</a></div>
    <details class="mobnav">
      <summary aria-label="Menu"></summary>
      <div class="sheet">
${sheet}
        <a href="/account">Sign in</a>
      </div>
    </details>
  </header>`;
}

function foot() {
  const product = NAV.map((l) => `<li><a href="${l.href}">${esc(l.label)}</a></li>`).join('');
  return `  <footer class="foot">
    <div class="cols">
      <div>
        <span class="mark">${logo}</span>
        <p class="tag">One connected toolbox for the seven areas of a life, used through the AI client you already have.</p>
      </div>
      <div><h4>Product</h4><ul>${product}<li><a href="/">Home</a></li></ul></div>
      <div><h4>Account</h4><ul><li><a href="/account">Sign in</a></li></ul></div>
    </div>
    <p class="legal">Sangati · payment is not open yet</p>
  </footer>
</div>
</body>
</html>
`;
}

function statStrip(cells) {
  return `      <div class="stats">
${cells.map(([v, k]) => `        <div><p class="v">${v}</p><p class="k">${k}</p></div>`).join('\n')}
      </div>`;
}

function toolRow(tool, areaId) {
  const changes = tool.changes
    ? 'It writes into your own book, so it is listed on your page and can be undone.'
    : 'It only reads.';
  const acts = tool.actions.map((a) => `            <li>${esc(a)}</li>`).join('\n');
  const search = esc(`${tool.title} ${tool.name} ${tool.actions.join(' ')}`.toLowerCase());
  return `        <details class="trow" id="${esc(areaId)}-${esc(tool.name)}" data-search="${search}">
          <summary>
            <span class="tt">${esc(tool.title)}</span>
            <span class="tn">${esc(tool.name)}</span>
            <span class="tc">${plural(tool.actions.length, 'action', 'actions')}</span>
          </summary>
          <div class="tbody">
            <p class="about">${esc(tool.about)}</p>
            <p class="actslab">${tool.actions.length === 1 ? 'the action' : 'the actions'}</p>
            <ul class="acts">
${acts}
            </ul>
            <p class="callnote">Your agent calls it by that name, with one of those actions: <b>${esc(tool.name)} · ${esc(tool.actions[0])}</b>. ${changes}</p>
          </div>
        </details>`;
}

/* ---------------------------------------------------------------- /tools */

function toolsPage() {
  const rail = catalogue.areas
    .map(
      (a) => `        <a href="#${a.id}">${esc(a.name)}<span class="n">${plural(a.tools, 'tool', 'tools')} · ${plural(a.actions, 'action', 'actions')}</span></a>`,
    )
    .join('\n');

  const chips = [
    `        <button type="button" class="chipf" data-area="" aria-pressed="true">All seven</button>`,
    ...catalogue.areas.map(
      (a) => `        <button type="button" class="chipf" data-area="${a.id}" aria-pressed="false">${esc(SHORT[a.id] || a.name)}</button>`,
    ),
  ].join('\n');

  const blocks = catalogue.areas
    .map(
      (a) => `      <section class="areablock" id="${a.id}" data-area="${a.id}">
        <div class="areahead">
          <h2><a href="/tools/${a.id}">${esc(a.name)}</a></h2>
          <span class="n" data-tools="${a.tools}" data-actions="${a.actions}">${plural(a.tools, 'tool', 'tools')} · ${plural(a.actions, 'action', 'actions')}</span>
        </div>
${a.list.map((t) => toolRow(t, a.id)).join('\n')}
      </section>`,
    )
    .join('\n');

  return `${head({
    title: `Every tool, and the actions it takes · Sangati`,
    description: `All ${T} Sangati tools across seven areas, with the actions each one takes. ${A} actions in all, read from the same catalogue the product runs on.`,
    canonical: '/tools',
    current: '/tools',
  })}
  <main>
    <p class="label"><span class="lno">01</span>the catalogue</p>
    <h1>Know what your AI can do.</h1>
    <p class="lead">Every tool here is one your AI client can call once it is connected. Seven areas of a life, ${T} tools, ${A} actions, and each one says what it can change.</p>
${statStrip([
  [String(catalogue.areas.length).padStart(2, '0'), 'areas'],
  [n(T), 'tools'],
  [n(A), 'actions'],
])}
    <div class="toolbar">
      <label class="sr" for="q">Search the tools</label>
      <input class="search" id="q" type="search" placeholder="Search tools or actions" autocomplete="off" spellcheck="false">
      <div class="filters" role="group" aria-label="Filter by area">
${chips}
      </div>
      <p class="countline" id="count" aria-live="polite">${plural(T, 'tool', 'tools')} · ${plural(A, 'action', 'actions')}</p>
    </div>
    <div class="explorer">
      <aside class="rail">
        <p class="rlabel">Seven areas · tools · actions</p>
${rail}
      </aside>
      <div class="listing" id="listing">
${blocks}
        <p class="nores" id="nores" hidden>No tool in the catalogue matches that. Try a shorter word, or one of the seven areas.</p>
      </div>
    </div>
    <section class="band">
      <div class="halftone"></div>
      <div class="wrap">
        <p>One area, or all seven. The catalogue is the same either way.</p>
        <p class="src">An account holds the areas you pick. Each area carries its own tools and its own actions, and the counts above are what it carries.</p>
        <a class="cta" href="/account">Get started</a>
      </div>
    </section>
  </main>
${foot()}
<script type="module">
  const q = document.getElementById('q');
  const chips = [...document.querySelectorAll('.chipf')];
  const blocks = [...document.querySelectorAll('.areablock')];
  const count = document.getElementById('count');
  const nores = document.getElementById('nores');
  let area = '';

  const apply = () => {
    const term = q.value.trim().toLowerCase();
    let tools = 0;
    let actions = 0;
    for (const block of blocks) {
      const inArea = !area || block.dataset.area === area;
      let shown = 0;
      for (const row of block.querySelectorAll('.trow')) {
        const hit = inArea && (!term || row.dataset.search.includes(term));
        row.hidden = !hit;
        if (hit) {
          shown += 1;
          actions += Number(row.querySelector('.tc').textContent.split(' ')[0]);
        }
      }
      block.hidden = shown === 0;
      const head = block.querySelector('.areahead .n');
      const all = Number(head.dataset.tools);
      head.textContent = shown === all
        ? all + (all === 1 ? ' tool · ' : ' tools · ') + head.dataset.actions + (head.dataset.actions === '1' ? ' action' : ' actions')
        : shown + ' of ' + all + ' tools shown';
      tools += shown;
    }
    const t = tools === 1 ? 'tool' : 'tools';
    const a = actions === 1 ? 'action' : 'actions';
    count.textContent = (term || area) ? tools + ' ' + t + ' · ' + actions + ' ' + a + ' shown' : tools + ' ' + t + ' · ' + actions + ' ' + a;
    nores.hidden = tools !== 0;
  };

  q.addEventListener('input', apply);
  for (const chip of chips) {
    chip.addEventListener('click', () => {
      area = chip.dataset.area;
      for (const c of chips) c.setAttribute('aria-pressed', String(c === chip));
      apply();
    });
  }
</script>
</body>
</html>
`;
}

/* ------------------------------------------------------------ /tools/<id> */

function areaPage(area, index) {
  const prev = catalogue.areas[(index - 1 + catalogue.areas.length) % catalogue.areas.length];
  const next = catalogue.areas[(index + 1) % catalogue.areas.length];
  const copy = AREA_COPY[area.id] || '';
  const priceOne = 99;
  const priceAll = 559;
  return `${head({
    title: `${area.name}: ${area.tools} tools, ${area.actions} actions · Sangati`,
    description: `${area.name} in Sangati: ${copy} ${area.tools} tools and ${area.actions} actions, on their own for ₹${priceOne} a month or with all seven areas for ₹${priceAll}.`,
    canonical: `/tools/${area.id}`,
    current: '/tools',
  })}
  <main>
    <p class="label"><span class="lno">02</span>an area</p>
    <h1>${esc(area.name)}</h1>
    <p class="lead">${esc(copy)}</p>
${statStrip([
  [n(area.tools), 'tools'],
  [n(area.actions), 'actions'],
  [`₹${priceOne}`, 'a month, on its own'],
])}
    <p class="body">This is the whole area, tool by tool, with the actions each one takes. Open a tool to see what it does and how your agent calls it.</p>
    <div class="listing">
${area.list.map((t) => toolRow(t, area.id)).join('\n')}
    </div>
    <div class="pricebox">
      <div class="cell">
        <p class="v">₹${priceOne}<span>a month</span></p>
        <p class="k">This area on its own: ${plural(area.tools, 'tool', 'tools')} and ${plural(area.actions, 'action', 'actions')}.</p>
      </div>
      <div class="cell is-all">
        <p class="v">₹${priceAll}<span>a month</span></p>
        <p class="k">All seven areas: ${plural(T, 'tool', 'tools')} and ${plural(A, 'action', 'actions')}.</p>
      </div>
    </div>
    <a class="cta" href="/account">Get started with this area</a>
    <p class="fine">Payment is not open yet. Until it is, an account is a preview: nothing is charged.</p>
    <nav class="pager" aria-label="The seven areas">
      <a href="/tools/${prev.id}">← ${esc(prev.name)}</a>
      <a href="/tools">All ${T} tools</a>
      <a href="/tools/${next.id}">${esc(next.name)} →</a>
    </nav>
  </main>
${foot()}`;
}

/* ---------------------------------------------------------------- write */

write('tools.html', toolsPage());
catalogue.areas.forEach((area, i) => write(`tools/${area.id}.html`, areaPage(area, i)));
console.log(`tools.html + ${catalogue.areas.length} area pages · ${T} tools, ${A} actions`);
console.log(catalogue.areas.map((a) => `  /tools/${a.id}  ${a.tools} tools ${a.actions} actions`).join('\n'));
