// The header and the footer, once, for the pages that are not the homepage.
import { readFileSync } from 'node:fs';
import { NAV } from './site-copy.mjs';

const logo = readFileSync(new URL('../public/assets/sangati-lockup.svg', import.meta.url), 'utf8')
  .replace(/\s(color|xmlns)="[^"]*"/g, '').replace(/\s+/g, ' ').trim();

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function header(current = '') {
  const links = NAV.map((l) => `      <a href="${l.href}"${l.href === current ? ' aria-current="page"' : ''}>${esc(l.label)}</a>`).join('\n');
  const sheet = NAV.map((l) => `        <a href="${l.href}">${esc(l.label)}</a>`).join('\n');
  return `  <header class="top">
    <a class="logo" href="/" aria-label="Sangati, home">${logo}</a>
    <nav class="nav" aria-label="Sections">
${links}
    </nav>
    <div class="auth" id="auth"><a class="authbtn" href="/account">Sign in</a></div>
    <details class="mobnav">
      <summary aria-label="Menu"></summary>
      <div class="sheet">
${sheet}
        <a href="/account">Sign in</a>
      </div>
    </details>
  </header>`;
}

export function foot() {
  return `  <footer class="foot">
    <div class="cols">
      <div>
        <span class="mark">${logo}</span>
        <p class="tag">One connected toolbox for the seven areas of a life, used through the AI client you already have.</p>
      </div>
      <div><h4>Product</h4><ul><li><a href="/tools">Tools</a></li><li><a href="/how-it-works">How it works</a></li><li><a href="/pricing">Pricing</a></li><li><a href="/faq">FAQ</a></li></ul></div>
      <div><h4>Account</h4><ul><li><a href="/account">Sign in</a></li></ul></div>
    </div>
    <p class="legal">Sangati · payment is not open yet · nothing is charged</p>
  </footer>`;
}

export function page({ title, description, canonical, current, body }) {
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
  <main>
${body}
  </main>
${foot()}
</div>
</body>
</html>
`;
}

export const esc2 = esc;
