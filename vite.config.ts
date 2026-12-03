import { createHash } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';

/**
 * Erzeugt beim Build `sw.js`: einen Service Worker, der alle Dateien des Builds vorab
 * speichert. Damit läuft die App nach dem ersten Aufruf auch ohne Netz (Keller, Baustelle).
 * Die Versionsnummer ergibt sich aus dem Inhalt; jeder neue Build ersetzt den alten Speicher.
 */
function serviceWorker(): Plugin {
  return {
    name: 'stromplan-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const publicFiles = ['manifest.webmanifest', 'favicon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];
      const hash = createHash('sha256');
      for (const f of files.sort()) {
        const c = bundle[f];
        hash.update(f).update(c.type === 'chunk' ? c.code : c.source);
      }
      const version = hash.digest('hex').slice(0, 12);
      const precache = ['./', ...[...files, ...publicFiles].filter((f) => f !== 'index.html').map((f) => `./${f}`)];
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(version, precache) });
    },
  };
}

function swSource(version: string, precache: string[]) {
  return `// Automatisch erzeugt (vite.config.ts) – nicht von Hand ändern
const CACHE = 'stromplan-${version}';
const PRECACHE = ${JSON.stringify(precache)};

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('stromplan-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  const url = new URL(req.url);
  // Von einer anderen App geteilt (share_target im Manifest): ablegen und die App öffnen
  if (req.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/teilen-empfangen')) {
    ev.respondWith(
      (async () => {
        const form = await req.formData();
        const file = form.get('datei');
        const shared = file && typeof file !== 'string'
          ? { name: file.name, text: await file.text() }
          : { name: String(form.get('title') || 'Geteilter Plan'), text: String(form.get('text') || '') };
        const cache = await caches.open('geteilt-stromplan');
        await cache.put('geteilt', new Response(JSON.stringify(shared), { headers: { 'Content-Type': 'application/json' } }));
        return Response.redirect('./?geteilt', 303);
      })(),
    );
    return;
  }
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // Seite: erst Netz (höchstens 3 s, damit schwaches Netz nicht hängt), sonst gespeicherte Fassung
    ev.respondWith(
      new Promise((resolve) => {
        let done = false;
        const fallback = () => caches.match('./', { cacheName: CACHE, ignoreVary: true }).then((r) => { if (!done && r) { done = true; resolve(r); } });
        const timer = setTimeout(fallback, 3000);
        // no-cache: am Browser-Cache vorbei beim Server nachfragen (GitHub Pages hält HTML sonst 10 min)
        fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
          .then((r) => { clearTimeout(timer); if (!done) { done = true; resolve(r); } })
          .catch(() => { clearTimeout(timer); fallback().then(() => { if (!done) resolve(Response.error()); }); });
      }),
    );
    return;
  }
  // Dateien mit Prüfsumme im Namen ändern sich nie: aus dem Speicher, sonst Netz.
  // ignoreVary: Skript/CSS werden mit crossorigin geladen, manche Server antworten mit „Vary: Origin“.
  ev.respondWith(caches.match(req, { cacheName: CACHE, ignoreVary: true }).then((r) => r || fetch(req)));
});
`;
}

// Relative Pfade, damit der Build in jedem Unterverzeichnis (oder als Datei) läuft.
export default defineConfig({
  base: './',
  plugins: [serviceWorker()],
});
