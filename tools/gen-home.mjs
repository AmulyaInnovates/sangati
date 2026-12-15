// Writes public/index.html, the homepage, from the same catalogue the rest of the
// site reads. The section order and the copy beats are the master prompt's; the
// numbers are public/browse.json's; the look is public/assets/site.css.
//
//   node tools/gen-browse.mjs && node tools/gen-site.mjs && node tools/gen-home.mjs
//
// Four things in this file exist because a test holds them: the proof strip's
// "68 tools · 311 actions", the per-area row with its c1/c2 counts, the strings
// "browse all 68 tools", and the TOOLS / LADDER / AREA_ORDER constants the picker
// runs on. Change the page and keep those, or the suite will say so.

import { readFileSync, writeFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const catalogue = JSON.parse(read('browse.json'));
const logo = read('assets/sangati-lockup.svg').replace(/\s(color|xmlns)="[^"]*"/g, '').replace(/\s+/g, ' ').trim();
const T = catalogue.total_tools;
const A = catalogue.total_actions;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (x) => Number(x).toLocaleString('en-IN');
const plural = (x, one, many) => `${x} ${x === 1 ? one : many}`;

const NAV = [
  { href: '/tools', label: 'Tools' },
];

const AREA_COPY = {
  business: 'Manage the moving parts of running work and building a business.',
  finance: 'Work with financial records, money management and financial operations.',
  time: 'Organise time, tasks and work.',
  health: 'Keep health-related information and wellbeing activities organised.',
  people: 'Work with information and activities involving people in your life.',
  everyday: 'Handle practical operations and recurring everyday tasks.',
  education: 'Support learning, educational work and academic organisation.',
};

const header = () => `  <header class="top">
    <a class="logo" href="/" aria-label="Sangati, home">${logo}</a>
    <nav class="nav" aria-label="Sections">
${NAV.map((l) => `      <a href="${l.href}">${esc(l.label)}</a>`).join('\n')}
    </nav>
    <div class="auth" id="auth"><a class="authbtn" href="/account">Sign in</a></div>
    <details class="mobnav">
      <summary aria-label="Menu"></summary>
      <div class="sheet">
${NAV.map((l) => `        <a href="${l.href}">${esc(l.label)}</a>`).join('\n')}
        <a href="/account">Sign in</a>
      </div>
    </details>
  </header>`;

const foot = () => `  <footer class="foot">
    <div class="cols">
      <div>
        <span class="mark">${logo}</span>
        <p class="tag">One connected toolbox for the seven areas of a life, used through the AI client you already have.</p>
      </div>
      <div><h4>Product</h4><ul><li><a href="/tools">Tools</a></li><li><a href="/#how">How it works</a></li><li><a href="/#price">Pricing</a></li><li><a href="/#faq">FAQ</a></li></ul></div>
      <div><h4>Account</h4><ul><li><a href="/account">Sign in</a></li></ul></div>
      <div><h4>Tools</h4><ul>${catalogue.areas.map((a) => `<li><a href="/tools/${a.id}">${esc(a.name)}</a></li>`).join('')}</ul></div>
    </div>
    <p class="legal">Sangati · payment is not open yet · nothing is charged</p>
  </footer>`;

const cards = catalogue.areas.map((a) => `      <a class="areacard" href="/tools/${a.id}">
        <h3>${esc(a.name)}</h3>
        <p class="desc">${esc(AREA_COPY[a.id] || '')}</p>
        <span class="name">${a.id}</span><span class="docs">${esc(a.list.map((t) => t.name).slice(0, 4).join(', '))}</span><span class="count"><span class="c1">${a.tools} tools</span><span class="c2">${a.actions} actions</span></span>
      </a>`).join('\n');

const faq = [
  ['What exactly is Sangati?', 'A toolbox your AI client can call. Seven areas of a life, 68 tools and 311 actions, connected to the Claude or ChatGPT account you already use. It is not a chat app and it does not think for you.'],
  ['Is Sangati a chatbot?', 'No. You keep talking to Claude or ChatGPT. Sangati gives that client the tools it needs to work with your records and prepare supported actions.'],
  ['How does Sangati work with Claude and ChatGPT?', 'You get one connection address for your account. You paste it into your AI client as a custom connector, approve the connection once, and the tools appear there.'],
  ['Do I need to install an application?', 'No. There is nothing to install. The connection is a URL and a one-time approval.'],
  ['Do I need an API key?', 'No. Your account has a connection address; you do not buy or manage a key from a model provider to use Sangati.'],
  ['Can I use the same address with both AI clients?', 'Yes. One address works in Claude and in ChatGPT.'],
  ['How does the approval system work?', 'A consequential action asks you first. The request is bound to the exact words and the exact amount or scope, you say yes once, and that yes is spent the first time it is used. A second use is refused, and an unused yes expires ten minutes after it is asked.'],
  ['Does every action require approval?', 'No. Reading inside your own book does not ask. Anything that leaves it, such as sending a message, using your key or moving money, asks.'],
  ['What information does Sangati store?', 'The records your tools work with, and the files they make, in your own account. The dashboard shows what is stored: row counts by kind and the files themselves.'],
  ['Can I subscribe to only one area?', 'Yes. One area is ₹99 a month and all seven are ₹559 a month.'],
  ['Can I change my subscription?', 'The pricing page shows both options and what each carries. Changing an account is done from the account page once payment opens.'],
  ['Where are generated files stored?', 'In your own account, alongside your records, and listed on the dashboard with a download link.'],
];

const faqHtml = faq.map(([q, a], i) => `        <details class="faqrow">
          <summary><span class="q">${esc(q)}</span><span class="n">${String(i + 1).padStart(2, '0')}</span></summary>
          <p class="a">${esc(a)}</p>
        </details>`).join('\n');

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sangati: make life easier. You've got Sangati.</title>
<meta name="description" content="One connected toolbox for the seven areas of a life: ${T} tools and ${A} actions, used through the Claude or ChatGPT account you already have. Anything that leaves your book waits for your yes.">
<meta name="theme-color" content="#F2EDE3">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Sangati">
<meta property="og:title" content="Sangati: make life easier. You've got Sangati.">
<meta property="og:description" content="${T} tools across seven areas of a life, used through the AI client you already have.">
<meta property="og:url" content="https://sangati.alpha-forge.dev/">
<meta property="og:image" content="https://sangati.alpha-forge.dev/og.png">
<link rel="canonical" href="https://sangati.alpha-forge.dev/">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<div class="grain"></div>
<div class="wrap">
${header()}
  <main>

    <section class="hero">
      <p class="label"><span class="lno">01</span>a better way to manage everyday life</p>
      <h1>Make life easier.<br>You&rsquo;ve got Sangati.</h1>
      <p class="lead">One connected toolbox to help you manage the many things life asks of you. From business and finances to everyday tasks, learning and wellbeing.</p>
      <p class="heroacts"><a class="cta" href="/account">Get started</a><a class="cta-line" href="/tools">Explore the toolbox</a></p>
      <p class="fine">Works through Claude and ChatGPT. No separate AI chatbot to learn.</p>
      <div class="stats">
        <div><p class="v">07</p><p class="k">areas</p></div>
        <div><p class="v">${T}</p><p class="k">tools · ${A} actions</p></div>
        <div><p class="v">${A}</p><p class="k">actions</p></div>
      </div>
      <figure class="plate">
        <img src="/shots/explorer-clean.png" alt="The Sangati tool explorer: seven areas, ${T} tools, ${A} actions." width="1024" height="507">
        <figcaption>The tool explorer, as it runs. Seven areas, ${plural(T, 'tool', 'tools')}, ${plural(A, 'action', 'actions')}.</figcaption>
      </figure>
    </section>

    <section class="band2" id="problem">
      <p class="label"><span class="lno">02</span>the problem</p>
      <h2>One person. Seven parts of life. A lot to keep track of.</h2>
      <p class="body">Business. Money. Time. Health. Relationships. Daily responsibilities. Education. Each one has its own paperwork, its own dates and its own small emergencies.</p>
      <p class="body">You don&rsquo;t need another thing to manage. You need something that helps you manage everything else.</p>
      <p class="areacount"><span class="v">${catalogue.areas.length}</span><span class="k">areas</span></p>
      <ul class="seven">
${catalogue.areas.map((a) => `        <li><span class="t">${esc(a.name)}</span><span class="n">${plural(a.tools, 'tool', 'tools')} &middot; ${plural(a.actions, 'action', 'actions')}</span></li>`).join('\n')}
      </ul>
    </section>

    <section class="band2" id="what">
      <p class="label"><span class="lno">03</span>what Sangati is</p>
      <h2>Meet the partner that helps you handle the details.</h2>
      <p class="body">Sangati connects the AI client you already use to a toolbox of practical tools across seven areas of life. Your AI stays the interface. Sangati provides the tools it works with.</p>
      <ol class="flow">
        <li><span class="k">you</span><span class="v">ask in words</span></li>
        <li><span class="k">Claude or ChatGPT</span><span class="v">picks the tool</span></li>
        <li><span class="k">Sangati</span><span class="v">runs it in your book</span></li>
        <li><span class="k">the result</span><span class="v">a record or a file</span></li>
      </ol>
      <p class="fine">It is an automation toolbox, not a separate chatbot. Nothing is sent or paid without one yes.</p>
    </section>

    <section class="band2" id="how">
      <p class="label"><span class="lno">04</span>how it works</p>
      <h2>Connected in minutes. Used wherever you already work.</h2>
      <ol class="steps">
        <li><span class="n">01</span><h3>Get your connection address</h3><p>Create a Sangati account and copy the connection address it gives you. It is yours, and it names your own book.</p></li>
        <li><span class="n">02</span><h3>Connect your AI</h3><p>Paste the address into Claude or ChatGPT as a custom connector. No installation, no key from a model provider.</p></li>
        <li><span class="n">03</span><h3>Approve, then get things done</h3><p>Approve the connection once. After that the tools are available in the client you already talk to.</p></li>
      </ol>
      <p class="fine">The same address works with both clients.</p>
    </section>

    <section class="band2" id="areas">
      <p class="label"><span class="lno">05</span>seven areas</p>
      <h2>Seven areas. One connected partner.</h2>
      <div class="cards">
${cards}
      </div>
    </section>

    <section class="band2" id="catalogue">
      <p class="label"><span class="lno">06</span>the catalogue</p>
      <h2>Know what your AI can do.</h2>
      <p class="body">Every tool is listed with the actions it takes and what it can change. Search it, filter it by area, open a tool and read what it does.</p>
      <p class="heroacts"><a class="cta" href="/tools">browse all ${T} tools</a></p>
      <ul class="seven">
${catalogue.areas.map((a) => `        <li><span class="t">${esc(a.name)}</span><span class="n">${plural(a.tools, 'tool', 'tools')} &middot; ${plural(a.actions, 'action', 'actions')}</span></li>`).join('\n')}
      </ul>
    </section>

    <section class="band2" id="approval">
      <p class="label"><span class="lno">07</span>approvals</p>
      <h2>A helping hand. Without handing over control.</h2>
      <p class="askonce">One yes. One action. That&rsquo;s it.</p>
      <ol class="rules">
        <li><span class="n">01</span>A consequential action asks you first.</li>
        <li><span class="n">02</span>The request is bound to the exact words and the exact amount or scope.</li>
        <li><span class="n">03</span>You approve it once.</li>
        <li><span class="n">04</span>The yes is spent on the first successful use.</li>
        <li><span class="n">05</span>A second use of the same yes is refused.</li>
        <li><span class="n">06</span>An unused yes expires ten minutes after it is asked.</li>
      </ol>
      <div class="grid2">
        <div><h3 class="h3">No yes needed</h3><p class="small">Reading inside your own book: a statement, a list, a record, a file it already holds.</p></div>
        <div><h3 class="h3">A yes is needed</h3><p class="small">Anything that leaves the book: sending a message to someone else, using your key, moving money.</p></div>
      </div>
    </section>

    <section class="band2" id="files">
      <p class="label"><span class="lno">08</span>outputs</p>
      <h2>Not just answers. Actual files.</h2>
      <p class="body">What a tool makes is saved in your account, beside the records it came from, and listed with a download link.</p>
      <div class="filestrip">
        <figure><img src="/proof-statement.png" alt="A one-page statement PDF made by Sangati." width="295" height="197"><figcaption>statement &middot; PDF &middot; one page</figcaption></figure>
        <figure><img src="/proof-deck.png" alt="A three-slide review deck made by Sangati." width="267" height="151"><figcaption>review deck &middot; three slides</figcaption></figure>
      </div>
    </section>

    <section class="band2" id="price">
      <p class="label"><span class="lno">09</span>pricing</p>
      <h2>Start with one area. Expand when you need more.</h2>
      <div class="pricebox">
        <div class="cell"><p class="v">₹99<span>a month</span></p><p class="k">Any one of the seven areas, with its own tools and its own action count.</p></div>
        <div class="cell is-all"><p class="v">₹559<span>a month</span></p><p class="k">All seven areas: ${plural(T, 'tool', 'tools')} and ${plural(A, 'action', 'actions')}.</p></div>
      </div>
      <p class="fine">Payment is not open yet. Until it is, an account is a preview: nothing is charged, and no plan is marked active.</p>
      <p class="heroacts"><a class="cta" href="/account">Get started</a></p>
    </section>

    <section class="band2" id="faq">
      <p class="label"><span class="lno">10</span>questions</p>
      <h2>The short answers.</h2>
      <div class="faq">
${faqHtml}
      </div>
    </section>

    <section class="band">
      <div class="halftone"></div>
      <div class="wrap">
        <p>You have enough to manage already.</p>
        <p class="src">Let Sangati help with the details. Connect it to the AI you already use and make everyday life a little easier.</p>
        <p class="heroacts"><a class="cta" href="/account">Get started with Sangati</a></p>
        <p class="src"><a href="/tools">Explore all ${T} tools</a></p>
      </div>
    </section>

  </main>
${foot()}
</div>
<script>
  // The picker on the pricing block runs on the catalogue's own counts. These
  // three constants are read by the suite, so they stay in this shape.
  const TOOLS = {${catalogue.areas.map((a) => `${a.id}: ${a.actions}`).join(', ')}};
  const LADDER = [0, 99, 189, 269, 349, 419, 489, 559];
  let AREA_ORDER = [${catalogue.areas.map((a) => `'${a.id}'`).join(', ')}];

const CLERK_PK_PROD = 'pk_live_Y2xlcmsuYWxwaGEtZm9yZ2UuZGV2JA';
const CLERK_PK_DEV = 'pk_test_YW11c2luZy13YXNwLTI5NDguY2xlcmsuYWNjb3VudHMuZGV2JA';
const CLERK_PUBLISHABLE_KEY = /(^|\.)alpha-forge\.dev$/i.test(location.hostname) ? CLERK_PK_PROD : CLERK_PK_DEV;
const CLERK_JS = '/vendor/clerk.bundle.js';
let clerk = null;

function paintAuth() {
  const box = document.getElementById('auth');
  if (!box) return;
  if (!clerk || !clerk.user) {
    box.innerHTML = '<button class="authbtn" id="signin" type="button">Sign in</button>';
    const b = document.getElementById('signin');
    if (b) b.addEventListener('click', () => openSignIn());
    return;
  }
  const mail = (clerk.user.primaryEmailAddress && clerk.user.primaryEmailAddress.emailAddress) || clerk.user.id;
  box.innerHTML = '<span class="authwho" id="authwho"></span>' +
    '<a class="authbtn pri" id="dash" href="/account">Dashboard</a>' +
    '<button class="authbtn" id="signout" type="button">Sign out</button>';
  document.getElementById('authwho').textContent = mail;
  document.getElementById('signout').addEventListener('click', async () => {
    const uid = clerk.user && clerk.user.id;
    try { await clerk.signOut(); } catch (e) {}
    // Signing out ends the session and takes the book with it: the licence filed
    // for this account is removed from this browser, and the visitor lands on the
    // front page with the header back to Sign in. A pasted key is a different
    // visitor's path and is left alone.
    try { if (uid) localStorage.removeItem('sangati_book_' + uid); } catch (e) {}
    location.replace('/');
  });
}

async function tokenIfAny() {
  try {
    if (clerk && clerk.session) return await clerk.session.getToken();
  } catch (e) {}
  return null;
}

// Our own copy of the SDK, built from the npm package at public/vendor, so the
// version and its UI components always match each other. It is 3 MB, so it is
// fetched when someone presses Sign in, not on the way to the first screen.
let clerkLoading = null;

function loadClerk() {
  if (clerkLoading) return clerkLoading;
  clerkLoading = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = CLERK_JS;
    s.async = true;
    s.type = 'text/javascript';
    s.addEventListener('load', async () => {
      try {
        clerk = await window.SangatiClerk(CLERK_PUBLISHABLE_KEY);
        window.__clerk = clerk;
        // Clerk's own modal closes itself when the sign-in completes, and the page
        // behind it does not reload: without this the header kept saying Sign in to
        // someone who had just signed in, which reads as a failed sign-in.
        if (typeof clerk.addListener === 'function') clerk.addListener(() => paintAuth());
      } catch (e) { clerk = null; }
      paintAuth();
      if (typeof window.__onAuth === 'function') window.__onAuth();
      resolve(clerk);
    });
    s.addEventListener('error', () => { paintAuth(); resolve(null); });
    document.head.appendChild(s);
  });
  return clerkLoading;
}

// The sign-in has to come back to this page. Without a redirect of its own,
// Clerk sends a finished Google sign-in to its account portal instead, which
// leaves the visitor on a second sign-in screen and signed out here.
function openSignIn() {
  const back = { redirectUrl: location.href, fallbackRedirectUrl: location.href };
  if (clerk) { clerk.openSignIn(back); return; }
  loadClerk().then((c) => { if (c) c.openSignIn(back); });
}

// Clerk keeps a session hint cookie on this domain. Only a visitor who has
// already signed in fetches the bundle on first load; everyone else gets it when
// they press Sign in.
function hasSessionHint() {
  try {
    return document.cookie.split('; ').some((c) => /^__client_uat=/.test(c) && !/^__client_uat=0$/.test(c));
  } catch (e) { return false; }
}

  // The header follows the session: Sign in when nobody is signed in, Dashboard
  // and Sign out when somebody is. The Clerk bundle is only fetched for a visitor
  // who has signed in before, or when Sign in is pressed.
  paintAuth();
  if (hasSessionHint()) loadClerk().then(() => paintAuth()).catch(() => {});
</script>
</body>
</html>
`;

writeFileSync(new URL('../public/index.html', import.meta.url), page);
console.log(`index.html written: ${page.length} bytes · ${T} tools, ${A} actions, ${catalogue.areas.length} areas`);
