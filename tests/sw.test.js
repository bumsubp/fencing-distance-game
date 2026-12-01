import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { sep } from 'node:path';
import { precacheInfo, readGenerated } from '../tools/build-sw.mjs';
import { viewSize } from '../app/src/render/size.js';

const sw = readGenerated(readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8'));

test('every file under app/src is in the precache list', () => {
  const src = new URL('../app/src/', import.meta.url);
  const files = readdirSync(src, { recursive: true })
    .filter((f) => statSync(new URL(f, src)).isFile())
    .map((f) => `./src/${f.split(sep).join('/')}`);
  assert.ok(files.length > 10);
  for (const f of files) assert.ok(sw.urls.includes(f), `${f} missing from PRECACHE (run npm run build:sw)`);
});

test('page shell, manifest and icons are precached; dev/ and host files are not', () => {
  for (const f of ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-180.png']) {
    assert.ok(sw.urls.includes(f), f);
  }
  assert.ok(!sw.urls.some((u) => u.startsWith('./dev/') || u === './sw.js' || u === './_headers'));
});

test('sw.js is up to date: list and content hash match the files on disk (run npm run build:sw)', () => {
  const now = precacheInfo();
  assert.deepEqual(sw.urls, now.urls);
  assert.equal(sw.hash, now.hash);
});

test('viewSize reads CSS size when the backing store is dpr-scaled, else canvas size', () => {
  assert.deepEqual(viewSize({ canvas: { width: 2360, height: 1640, cssW: 1180, cssH: 820 } }), { W: 1180, H: 820 });
  assert.deepEqual(viewSize({ canvas: { width: 1040, height: 600 } }), { W: 1040, H: 600 });
});

test('offline navigation falls back to the cached "./" page, then ./index.html', () => {
  const src = readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8');
  assert.equal(sw.urls[0], './');
  assert.match(src, /mode === 'navigate'\) return \(await cache\.match\('\.\/'\)\) \|\| cache\.match\('\.\/index\.html'\)/);
});

test('robots.txt allows crawling so crawlers can see the noindex header and meta', () => {
  const read = (f) => readFileSync(new URL(`../app/${f}`, import.meta.url), 'utf8');
  assert.equal(read('robots.txt'), 'User-agent: *\nAllow: /\n');
  assert.match(read('_headers'), /X-Robots-Tag: noindex/);
  assert.match(read('index.html'), /<meta name="robots" content="noindex">/);
});
