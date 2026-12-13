// The dashboard folds its history instead of printing all of it, and the logo is
// the way home.
//
// Amulya's request: the page is long, so each thing the agent made should be one
// closed line with its area and date, opening to the file's name, where it is
// kept, and the undo. Nothing was removed; it is folded.
//
//   node test/dashboard-compact.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const account = readFileSync(join(root, 'public/account.html'), 'utf8');
const home = readFileSync(join(root, 'public/index.html'), 'utf8');
const madeApi = readFileSync(join(root, 'api/v1/made.mjs'), 'utf8');

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok    ${name}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

const made = account.slice(account.indexOf('async function renderMade()'), account.indexOf("  box.querySelectorAll('[data-undo]')"));

ok('each thing the agent made is a closed disclosure, not an open row',
  /<details>/.test(made) && /<summary>/.test(made) && !/<li class="[^"]*">\s*<p class="s">/.test(made));
ok('the closed line shows the area and the date at a glance',
  /class="m-area"/.test(made) && /class="m-when"/.test(made) && made.indexOf('m-area') < made.indexOf('m-body'));
ok('opening it shows the file name, where it is kept, open and undo',
  /class="m-body"/.test(made) && /open the file/.test(made) && /data-undo=/.test(made) && /kept in your book/.test(made));
ok('an undone item still says so on the closed line',
  /undone/.test(made) && /made-item' \+ \(m\.undone_at \? ' gone' : ''\)/.test(made));
ok('the stored files list is folded behind its own summary',
  /<details class="stored-files"><summary>/.test(account));
ok('the made list carries the file facts the disclosure shows',
  /file_id: r\.file_id \|\| null, mime: r\.mime \|\| null, byte_size: r\.byte_size \|\| null/.test(madeApi));
ok('the dashboard logo links home instead of sitting inert',
  /<a class="logo" href="\/" aria-label="Sangati, home">/.test(account));
ok('and the homepage logo does the same',
  /<a class="logo" href="\/" aria-label="Sangati, home">/.test(home));
ok('neither page signs anyone out to get home: the link is a plain link',
  !/href="\/"[^>]*onclick/.test(account) && !/href="\/"[^>]*onclick/.test(home));

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
