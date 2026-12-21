import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { buildOfflineApp } from './build.ts'

// The app's offline pages are the server's own pages, built for the browser. This fails as soon as
// a shared page imports server-only code (Node, app/media/, the database file), naming the import,
// instead of offline quietly breaking later.
describe('offline pages', () => {
  it('build without server-only code', async () => {
    let app = await buildOfflineApp({ minify: false })
    let paths = [...app.files.keys()]
    assert.ok(paths.includes(app.index))
    assert.ok(paths.some((path) => path.endsWith('/entry.js')))
    assert.ok(paths.some((path) => path.endsWith('/sqlite3.wasm')))
    assert.ok(app.manifest.includes('/fonts/figtree-latin.woff2'))
  })

  // The pages run in the app's web view, which has no `process`: a module-level process.env stopped the whole
  // offline page (a black screen away from home). Reads inside functions that never run there are
  // fine; this runs every module's top level with no process around.
  it('load without Node globals', async () => {
    let app = await buildOfflineApp({ minify: false })
    for (let [path, file] of app.files) {
      if (!path.endsWith('.js')) continue
      let text = new TextDecoder().decode(file.body)
      let topLevel = text.split('\n').filter((line) => /^(var|let|const) [^=]+= ?[^(]*\bprocess\.env\b/.test(line))
      assert.deepEqual(topLevel, [], `${path} reads process.env when it loads`)
    }
  })
})
