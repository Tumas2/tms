import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

import { STYLE } from '../ui/styles.ts'
import { TV_BOOT } from '../ui/public/tv-boot.ts'

// Builds the app's offline pages (app/offline/entry.tsx) into one script. The server builds it
// itself and the app downloads it while connected (see app/actions/offline.tsx), so the offline
// pages always match the server's version: a change to a page is made once.

const appDir = fileURLToPath(new URL('../', import.meta.url))
const rootDir = path.dirname(appDir)
const offlineDir = path.join(appDir, 'offline')

// Server-only modules swapped for their offline versions.
const SWAPS: Record<string, string> = {
  [path.join(appDir, 'actions/document.tsx')]: path.join(offlineDir, 'document.tsx'),
}

// Node modules the SQLite driver imports but never uses with an in-memory database. Only packages
// get these; app code importing Node fails the build.
const SHIMS: Record<string, string> = {
  'node:path': path.join(offlineDir, 'shims/path.ts'),
  'node:fs/promises': path.join(offlineDir, 'shims/fs-promises.ts'),
  'node:timers/promises': path.join(offlineDir, 'shims/timers-promises.ts'),
}

// Away from home, hide what needs the server instead of leading to "Not available": every form
// that posts (they go to the server; those marked data-offline work on the phone, e.g. playlists), editing, finding online and removing, Manage, users, adding podcasts,
// clearing Up next, dragging to reorder (except where it works away from home: playlists), and the bell.
const SERVER_ONLY_CSS = `
form[method="post"]:not([data-offline]), a[href^="/manage"], a[href^="/users"], a[href$="/edit"], a[href$="/remove"], a[href$="/online"], a[href*="/edit?"], a[href^="/music/album-edit"],
a[href^="/podcasts/add"], a[href^="/up-next/all/clear"], .more-menu:has(a[href$="/remove"]),
[data-drag-handle]:not([data-offline]), details.bell { display: none !important; }
`

// Other files the offline pages need, downloaded as they are from public/.
const PUBLIC_FILES = ['/favicon.svg', '/fonts/figtree-latin.woff2', '/fonts/figtree-latin-ext.woff2']

export interface OfflineFile {
  body: Uint8Array
  type: string
}

export interface OfflineApp {
  version: string
  // The page the app shows for every offline address (it starts the router).
  index: string
  // Path → file, for everything under /offline-app/<version>/.
  files: Map<string, OfflineFile>
  // Every path the app should download (these files and PUBLIC_FILES).
  manifest: string[]
}

function migrationsModule(): string {
  let dir = path.join(rootDir, 'db/migrations')
  let migrations = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => {
      let [, id, slug] = name.match(/^(\d+)_(.+)$/) ?? []
      if (!id) throw new Error(`Unexpected migration folder: ${name}`)
      return { id, name: slug, up: fs.readFileSync(path.join(dir, name, 'up.sql'), 'utf8') }
    })
  return `export default ${JSON.stringify(migrations)}`
}

const offlinePlugin: esbuild.Plugin = {
  name: 'tms-offline',
  setup(build) {
    build.onResolve({ filter: /^tms:migrations$/ }, () => ({ path: 'migrations', namespace: 'tms' }))
    build.onLoad({ filter: /.*/, namespace: 'tms' }, () => ({ contents: migrationsModule(), loader: 'js' }))
    build.onResolve({ filter: /^node:/ }, (args) => {
      let shim = SHIMS[args.path]
      if (shim && args.importer.includes('/node_modules/')) return { path: shim }
      // Anything else from Node means a shared page imports server-only code.
      return { errors: [{ text: `${args.path} is server-only (imported by ${path.relative(rootDir, args.importer)})` }] }
    })
    build.onResolve({ filter: /^\.\.?\// }, (args) => {
      let full = path.resolve(args.resolveDir, args.path)
      if (SWAPS[full]) return { path: SWAPS[full] }
      // Server-only folders: the queue, ffmpeg, feeds, the database file.
      let relative = path.relative(appDir, full)
      if (relative.startsWith('media/') || relative === 'data/db.ts' || relative.startsWith('middleware/') || relative === 'assets.ts') {
        return { errors: [{ text: `app/${relative} is server-only (imported by ${path.relative(rootDir, args.importer)})` }] }
      }
    })
  },
}

export async function buildOfflineApp(options: { minify?: boolean } = {}): Promise<OfflineApp> {
  let result = await esbuild.build({
    entryPoints: [path.join(offlineDir, 'entry.tsx')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'remix/component',
    minify: options.minify ?? true,
    outfile: 'entry.js',
    logLevel: 'silent',
    plugins: [offlinePlugin],
  })
  let script = result.outputFiles[0].contents
  let wasm = fs.readFileSync(path.join(rootDir, 'node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm'))
  let version = createHash('sha256').update(script).update(wasm).update(STYLE).update(SERVER_ONLY_CSS).update(TV_BOOT).digest('hex').slice(0, 12)
  let base = `/offline-app/${version}`
  let html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#16171a">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="preload" href="/fonts/figtree-latin.woff2" as="font" type="font/woff2" crossorigin="anonymous">
<title>TMS</title>
<style>${STYLE}${SERVER_ONLY_CSS}</style>
<script>${TV_BOOT}</script>
<script type="module" src="${base}/entry.js"></script>
</head>
<body></body>
</html>
`
  let files = new Map<string, OfflineFile>([
    [`${base}/index.html`, { body: new TextEncoder().encode(html), type: 'text/html; charset=utf-8' }],
    [`${base}/entry.js`, { body: script, type: 'text/javascript; charset=utf-8' }],
    [`${base}/sqlite3.wasm`, { body: new Uint8Array(wasm), type: 'application/wasm' }],
  ])
  return { version, index: `${base}/index.html`, files, manifest: [...files.keys(), ...PUBLIC_FILES] }
}
