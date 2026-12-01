// Writes the precache list into app/sw.js: every file under app/ except dev/, sw.js itself,
// and the host-only _headers/robots.txt. The version (dg-v<N>) bumps when the file list or any
// file's content changes. Usage: node tools/build-sw.mjs   (npm run build:sw)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(fileURLToPath(new URL('../app', import.meta.url)));
const swPath = join(appDir, 'sw.js');
const SKIP = new Set(['sw.js', '_headers', 'robots.txt']);
const BEGIN = '// BEGIN GENERATED\n', END = '// END GENERATED\n';

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    return d.isDirectory() ? (d.name === 'dev' && dir === appDir ? [] : walk(p)) : [p];
  });
}

/**
 * Files to precache as URLs relative to sw.js, sorted, plus a content hash over all of them.
 * './' comes first: the host (Cloudflare Pages) 308-redirects /index.html to /, so the page is
 * served and cached as './', and sw.js's offline navigation fallback reads './' first.
 */
export function precacheInfo() {
  const files = walk(appDir).map((p) => relative(appDir, p).split(sep).join('/'))
    .filter((f) => !SKIP.has(f)).sort();
  const h = createHash('sha256');
  for (const f of files) h.update(f).update('\0').update(readFileSync(join(appDir, f).replace(/\//g, sep))).update('\0');
  return { urls: ['./', ...files.map((f) => `./${f}`)], hash: h.digest('hex').slice(0, 16) };
}

export function readGenerated(src) {
  const block = src.slice(src.indexOf(BEGIN) + BEGIN.length, src.indexOf(END));
  return {
    version: Number(/VERSION = 'dg-v(\d+)'/.exec(block)[1]),
    hash: /HASH = '([0-9a-f]*)'/.exec(block)[1],
    urls: JSON.parse(/PRECACHE = (\[[\s\S]*?\]);/.exec(block)[1]),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const src = readFileSync(swPath, 'utf8').replace(/\r\n/g, '\n');
  const cur = readGenerated(src);
  const { urls, hash } = precacheInfo();
  const version = hash === cur.hash ? cur.version : cur.version + 1;
  const block = `const VERSION = 'dg-v${version}';\nconst HASH = '${hash}';\nconst PRECACHE = ${JSON.stringify(urls, null, 2)};\n`;
  const out = src.slice(0, src.indexOf(BEGIN) + BEGIN.length) + block + src.slice(src.indexOf(END));
  if (out !== src) writeFileSync(swPath, out);
  console.log(`dg-v${version}: ${urls.length} files${out === src ? ' (unchanged)' : ''}`);
}
