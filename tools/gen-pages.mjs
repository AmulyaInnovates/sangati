// Writes the pages that are made of words and the catalogue's numbers:
// /how-it-works, /pricing and /faq. Each one is real copy, no placeholder.
//
//   node tools/gen-pages.mjs

import { writeFileSync } from 'node:fs';
import { page, esc2 as esc } from './site-shell.mjs';
import { FAQ } from './site-copy.mjs';
import { PAISE } from '../src/shared/licence.mjs';

const catalogue = JSON.parse(
  (await import('node:fs')).readFileSync(new URL('../public/browse.json', import.meta.url), 'utf8'),
);
const T = catalogue.total_tools;
const A = catalogue.total_actions;
const rupees = (paise) => `₹${paise / 100}`;
const ladder = PAISE.slice(1).map((paise, i) => ({ areas: i + 1, price: rupees(paise) }));

const write = (file, html) => writeFileSync(new URL(`../public/${file}`, import.meta.url), html);

/* ------------------------------------------------------------ how it works */

const how = page({
  title: 'How it works: one address, one approval · Sangati',
  description: 'Get a connection address, paste it into Claude or ChatGPT as a custom connector, approve once, and the tools are available in the client you already use.',
  canonical: '/how-it-works',
  current: '/how-it-works',
  body: `    <p class="label"><span class="lno">01</span>how it works</p>
    <h1>Connected in minutes. Used wherever you already work.</h1>
    <p class="lead">Sangati does not replace your AI client. It gives that client tools to work with your records, and it asks you before anything leaves your book.</p>

    <ol class="steps">
      <li><span class="n">01</span><h3>Get your connection address</h3><p>Create a Sangati account and copy the connection address it gives you. That address names your own book and nothing else. There is no separate installation and no key from a model provider.</p></li>
      <li><span class="n">02</span><h3>Connect your AI</h3><p>Paste the address into Claude or ChatGPT as a custom connector. The client registers it. The same address works in both, so a second client needs no second account.</p></li>
      <li><span class="n">03</span><h3>Approve, then get things done</h3><p>Approve the connection once, on a Sangati page. After that the tools are available in the conversation you already have, and anything that leaves your book still asks you first.</p></li>
    </ol>

    <section class="band2" id="approval">
      <p class="label"><span class="lno">02</span>the approval</p>
      <h2>One yes. One action. That&rsquo;s it.</h2>
      <p class="body">A consequential action asks before it happens. The request is bound to the exact words and the exact amount or scope, and your yes is spent the first time it is used. A second use of the same yes is refused, and an unused yes expires ten minutes after it is asked.</p>
      <div class="grid2">
        <div><h3 class="h3">No yes needed</h3><p class="small">Reading inside your own book: a statement, a list, a record, a file it already holds.</p></div>
        <div><h3 class="h3">A yes is needed</h3><p class="small">Anything that leaves it: sending a message to someone else, using your key, moving money.</p></div>
      </div>
    </section>

    <section class="band2" id="next">
      <p class="label"><span class="lno">03</span>where to go next</p>
      <h2>Read the catalogue, or see the price.</h2>
      <p class="heroacts"><a class="cta" href="/tools">browse all ${T} tools</a><a class="cta-line" href="/pricing">See the price</a></p>
    </section>`,
});

/* ---------------------------------------------------------------- pricing */

const priceRows = ladder.map((l) => `        <tr><td>${l.areas === 1 ? '1 area' : `${l.areas} areas`}</td><td>${l.price}</td><td>${l.areas === 7 ? `all ${T} tools, all ${A} actions` : 'the tools of those areas, and their actions'}</td></tr>`).join('\n');

const pricing = page({
  title: 'Pricing: one area or all seven · Sangati',
  description: `One area is ₹99 a month and all seven are ₹559 a month. ${T} tools and ${A} actions in all. Payment is not open yet, so nothing is charged.`,
  canonical: '/pricing',
  current: '/pricing',
  body: `    <p class="label"><span class="lno">01</span>pricing</p>
    <h1>Start with one area. Expand when you need more.</h1>
    <p class="lead">Pricing follows the number of areas you hold. Each area carries its own tools and its own actions, and every count below is the catalogue&rsquo;s.</p>

    <div class="pricebox">
      <div class="cell"><p class="v">${ladder[0].price}<span>a month</span></p><p class="k">Any one of the seven areas, with its own tools and actions.</p></div>
      <div class="cell is-all"><p class="v">${ladder[6].price}<span>a month</span></p><p class="k">All seven areas: ${T} tools and ${A} actions.</p></div>
    </div>

    <p class="fine">Payment is not open yet. Until it is, an account is a preview: nothing is charged and no plan is marked active.</p>

    <section class="band2" id="ladder">
      <p class="label"><span class="lno">02</span>every step</p>
      <h2>What each number of areas costs.</h2>
      <table class="ladder">
        <thead><tr><th scope="col">Areas</th><th scope="col">A month</th><th scope="col">What it carries</th></tr></thead>
        <tbody>
${priceRows}
        </tbody>
      </table>
      <p class="fine">No trial, no annual plan, no discount. The price is the price, and it is the same for everyone.</p>
    </section>

    <section class="band2" id="what">
      <p class="label"><span class="lno">03</span>what is in it</p>
      <h2>Seven areas, counted.</h2>
      <ul class="seven">
${catalogue.areas.map((a) => `        <li><span class="t"><a href="/tools/${a.id}">${esc(a.name)}</a></span><span class="n">${a.tools} tools &middot; ${a.actions} actions</span></li>`).join('\n')}
      </ul>
      <p class="heroacts"><a class="cta" href="/account">Get started</a><a class="cta-line" href="/tools">browse all ${T} tools</a></p>
    </section>`,
});

/* -------------------------------------------------------------------- faq */

const faq = page({
  title: 'Questions, answered · Sangati',
  description: 'What Sangati is, how it works with Claude and ChatGPT, what an approval covers, and what is stored.',
  canonical: '/faq',
  current: '/faq',
  body: `    <p class="label"><span class="lno">01</span>questions</p>
    <h1>The short answers.</h1>
    <p class="lead">If something here is not answered, the catalogue shows exactly what every tool does.</p>
    <div class="faq">
${FAQ.map(([q, a], i) => `      <details class="faqrow"${i === 0 ? ' open' : ''}>
        <summary><span class="q">${esc(q)}</span><span class="n">${String(i + 1).padStart(2, '0')}</span></summary>
        <p class="a">${esc(a)}</p>
      </details>`).join('\n')}
    </div>
    <p class="heroacts"><a class="cta" href="/tools">browse all ${T} tools</a><a class="cta-line" href="/pricing">See the price</a></p>`,
});

write('how-it-works.html', how);
write('pricing.html', pricing);
write('faq.html', faq);
console.log('wrote how-it-works.html, pricing.html, faq.html · ladder', ladder.map((l) => l.price).join(' '));
