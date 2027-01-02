import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const dist = new URL('../dist/', import.meta.url);
const assets = await readdir(new URL('assets/', dist));
const worklets = await readdir(new URL('worklets/', dist));
const files = ['/', '/index.html', '/manifest.webmanifest', '/icons/studio-192.png', '/icons/studio-512.png',
  ...assets.map((f) => `/assets/${f}`), ...worklets.map((f) => `/worklets/${f}`)];
const hash = createHash('sha256').update(JSON.stringify(files)).update(await readFile(new URL('index.html', dist)));
for (const file of worklets) hash.update(await readFile(join(fileURLToPath(dist), 'worklets', file)));
const version = hash.digest('hex').slice(0, 12);
const worker = `const CACHE = 'lumacast-shell-${version}';
const SHELL = ${JSON.stringify(files)};
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL))); });
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('lumacast-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.open(CACHE).then(cache => cache.match('/index.html'))));
    return;
  }
  if (!/^\\/(assets|worklets|icons|bible)\\//.test(url.pathname) && url.pathname !== '/manifest.webmanifest') return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(request);
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  }));
});\n`;
await writeFile(new URL('sw.js', dist), worker);
