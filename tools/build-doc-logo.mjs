// Renders the site's own logo SVG to the PNG the documents embed.
//
// The asset is not redrawn and not recoloured: it is the exact <svg> lifted from
// public/index.html, and the only change made at render time is that its
// stroke="currentColor" is resolved to the site's own --ink token (#141210), which
// is what the header does with it too.
//
//   node tools/build-doc-logo.mjs
//
// Runs on a machine with ImageMagick, which is a build-time tool: the deployed
// function only ever reads the PNG this writes.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SVG = resolve(ROOT, 'src/documents/assets/sangati-logo.svg');
const PNG = resolve(ROOT, 'src/documents/assets/sangati-logo.png');
const INK = '#141210';

const svg = readFileSync(SVG, 'utf8');
const inked = svg.replaceAll('currentColor', INK);
const tmp = resolve(ROOT, 'src/documents/assets/.logo-render.svg');
writeFileSync(tmp, inked);
mkdirSync(dirname(PNG), { recursive: true });
execFileSync('magick', ['-background', 'none', '-density', '300', tmp, '-resize', '1600x', PNG]);
console.log(`wrote ${PNG} from ${SVG}`);
