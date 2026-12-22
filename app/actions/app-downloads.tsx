import * as fs from 'node:fs'
import * as path from 'node:path'
import { openLazyFile } from 'remix/fs'
import { createFileResponse } from 'remix/response/file'
import { createController } from 'remix/router'

import { dataDir } from '../data/db.ts'
import { routes } from '../routes.ts'
import { formatSize } from '../ui/format.ts'
import { Document } from './document.tsx'

// The TMS apps to download: a page in the browser with the newest release's apps (on GitHub), and every app file in
// <data>/apps, to download for this device or to move to another one. No detecting the device: each file
// says what it's for. Files are put there by hand (or by a build): .apk (Android), .AppImage (Linux), .exe/.msi
// (Windows).
export const appsDir = path.join(dataDir, 'apps')

const RELEASE = 'https://github.com/Tumas2/tms/releases/latest'
const RELEASED = [
  { label: 'Android', file: 'tms.apk', note: 'Phones and tablets. Allow installing from this source when asked.' },
  { label: 'Windows', file: 'TMS-windows-setup.exe', note: 'Windows warns that it doesn’t know the app: More info, then Run anyway.' },
  { label: 'Linux (PC)', file: 'TMS-linux.AppImage', note: 'Any Linux. Mark it as runnable (right-click › Properties, or chmod +x), then open it.' },
  { label: 'Debian, Ubuntu', file: 'TMS-linux.deb', note: '' },
  { label: 'Fedora', file: 'TMS-linux.rpm', note: '' },
]

function kindOf(name: string): { label: string; note: string } {
  let lower = name.toLowerCase()
  let arm = /aarch64|arm64/.test(lower)
  if (lower.endsWith('.apk')) return { label: 'Android', note: 'Phones and tablets. Allow installing from this source when asked.' }
  if (lower.endsWith('.appimage'))
    return {
      label: `Linux${arm ? ' (ARM: Steam Frame, Raspberry Pi…)' : ' (PC)'}`,
      note: 'Mark it as runnable (right-click › Properties, or chmod +x), then open it.',
    }
  if (lower.endsWith('.exe') || lower.endsWith('.msi')) return { label: 'Windows', note: 'Run the installer.' }
  return { label: 'Other', note: '' }
}

function listApps() {
  try {
    return fs
      .readdirSync(appsDir)
      .filter((name) => !name.startsWith('.'))
      .map((name) => {
        let stat = fs.statSync(path.join(appsDir, name))
        return { name, size: stat.size, at: stat.mtimeMs }
      })
      .filter((file) => file.size > 0)
      .sort((a, b) => kindOf(a.name).label.localeCompare(kindOf(b.name).label) || b.at - a.at)
  } catch {
    return []
  }
}

export default createController(routes.appDownloads, {
  actions: {
    index(context) {
      let files = listApps()
      return context.render(
        <Document title="Get the TMS app" crumbs={[{ label: 'Get the TMS app' }]}>
          <h1>Get the TMS app</h1>
          <p class="muted" style="max-width: 64ch">
            The app downloads movies, shows, music and books to the device, to play away from home. Pick the version for your device, or download one here to
            move to another device.
          </p>
          <ul class="rows">
            {RELEASED.map((app) => (
              <li class="row">
                <span class="row-main">
                  <strong>{app.label}</strong>
                  <span class="muted">{app.file}</span>
                  {app.note && <span class="muted" style="font-size: 13px">{app.note}</span>}
                </span>
                <span class="row-side">
                  <a href={`${RELEASE}/download/${app.file}`} class="button primary">
                    Download
                  </a>
                </span>
              </li>
            ))}
          </ul>
          <p class="muted" style="font-size: 14px">
            From <a href={RELEASE}>the newest release</a>, so this needs the internet. The apps tell you when there’s a newer one.
          </p>
          {files.length > 0 && <h2>On this server</h2>}
          {files.length > 0 && (
            <ul class="rows">
              {files.map((file) => {
                let kind = kindOf(file.name)
                return (
                  <li class="row">
                    <span class="row-main">
                      <strong>{kind.label}</strong>
                      <span class="muted">
                        {file.name} · {formatSize(file.size)} · {new Date(file.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                      {kind.note && <span class="muted" style="font-size: 13px">{kind.note}</span>}
                    </span>
                    <span class="row-side">
                      <a href={routes.appDownloads.file.href({ name: file.name })} class="button primary" download={file.name}>
                        Download
                      </a>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </Document>,
      )
    },

    async file(context) {
      let name = context.params.name
      let full = path.join(appsDir, name)
      if (name.includes('/') || name.startsWith('.') || !fs.existsSync(full)) return new Response('Not found', { status: 404 })
      return createFileResponse(openLazyFile(full, { type: 'application/octet-stream' }), context.request, { acceptRanges: true, cacheControl: 'no-store' })
    },
  },
})
