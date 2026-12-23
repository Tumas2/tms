import { unsafeHTML } from 'remix/component'
import type { Handle } from 'remix/component'
import { ImportMap } from 'remix/component/server'
import { getContext } from 'remix/middleware/async-context'

import { scriptEntry } from '../assets.ts'
import { getVersions } from '../media/versions.ts'
import { routes } from '../routes.ts'
import { Shell } from '../ui/shell.tsx'
import { PAGE_ERRORS } from '../ui/public/page-errors.ts'
import { TV_BOOT } from '../ui/public/tv-boot.ts'
import type { DocumentProps } from '../ui/shell.tsx'
import { STYLE } from '../ui/styles.ts'
import { serverBridge } from '../data/server-info.ts'

export { navForCrumbs } from '../ui/shell.tsx'
export type { Crumb, DocumentProps, NavKey } from '../ui/shell.tsx'

// The active user, for the menu. Pages rendered outside a request (tests) just show no user.
function activeUserName(): string | null {
  try {
    return getContext().user?.name ?? null
  } catch {
    return null
  }
}

// What the shell shows on every page (see app/middleware/shell.ts); null outside a page request.
function shellCounts() {
  try {
    return getContext().shell ?? null
  } catch {
    return null
  }
}

// Files waiting in New files, for the badge on Manage.
function newFilesCount(): number {
  return shellCounts()?.newFiles ?? 0
}

// What was searched for, to keep it in the search box.
function currentQuery(): string {
  try {
    let url = getContext().url
    return url.pathname === routes.search.href() ? (url.searchParams.get('q') ?? '') : ''
  } catch {
    return ''
  }
}

// The page's path, so the player bar can hide itself on the play page it belongs to.
function currentPath(): string {
  try {
    return getContext().url.pathname
  } catch {
    return ''
  }
}

// False here; true in the app's offline pages (app/offline/document.tsx replaces this file there), for hints that
// only make sense with TMS at hand.
export const AWAY_FROM_HOME = false

// A whole server page: <head> with the styles and scripts, and the shared shell (app/ui/shell.tsx).
export function Document(handle: Handle<DocumentProps>) {
  return () => {
    let { title, live } = handle.props
    let { href, importMap, preloads } = scriptEntry

    return (
      <html lang="en" data-rmx-preserve-attrs="data-tv style">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          <meta name="color-scheme" content="dark" />
          <meta name="theme-color" content="#16171a" />
          <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
          <link rel="preload" href="/fonts/figtree-latin.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
          <title>{title ? `${title} - TMS` : 'TMS'}</title>
          <style innerHTML={unsafeHTML(STYLE)} />
          <script innerHTML={unsafeHTML(PAGE_ERRORS)} />
          <script innerHTML={unsafeHTML(TV_BOOT)} />
          <ImportMap value={importMap} />
          {preloads.map((preloadHref) => (
            <link key={preloadHref} rel="modulepreload" href={preloadHref} />
          ))}
          <script type="module" src={href}></script>
        </head>
        {handle.props.bare ? (
          <body class="bare">{handle.props.children}</body>
        ) : (
          <body>
            <Shell
              {...handle.props}
              userName={activeUserName()}
              newFiles={newFilesCount()}
              notifications={shellCounts()?.notifications ?? null}
              reports={shellCounts()?.reports ?? false}
              query={currentQuery()}
              path={currentPath()}
              built={live && live.length > 0 ? getVersions() : null}
              bridge={serverBridge()}
            />
          </body>
        )}
      </html>
    )
  }
}

// The tabs at the top of every Manage page.
export function ManageTabs(handle: Handle<{ active: 'review' | 'libraries' | 'music' | 'queue' | 'backups' | 'export' | 'import' | 'updates' | 'online' | 'trash' | 'devices' | 'reports' }>) {
  return () => {
    let { active } = handle.props
    let newFiles = newFilesCount()
    let tabs = [
      { key: 'review', label: 'New files', href: routes.manage.review.index.href() },
      { key: 'libraries', label: 'Libraries', href: routes.manage.libraries.index.href() },
      { key: 'music', label: 'Music', href: routes.musicEdit.missing.href() },
      { key: 'queue', label: 'Queue', href: routes.manage.queue.href() },
      { key: 'devices', label: 'Devices', href: routes.devicesPages.index.href() },
      { key: 'backups', label: 'Backups', href: routes.manage.backups.href() },
      { key: 'export', label: 'Export', href: routes.transfer.exportPage.href() },
      { key: 'import', label: 'Import', href: routes.transfer.importPage.href() },
      { key: 'updates', label: 'Updates', href: routes.manage.updates.href() },
      { key: 'reports', label: 'Reports', href: routes.reports.manage.href() },
      { key: 'online', label: 'Online info', href: routes.manage.online.href() },
      { key: 'trash', label: 'Trash', href: routes.manage.trash.href() },
    ]
    return (
      <nav aria-label="Manage" class="segmented scroll-row">
        {tabs.map((tab) => (
          <a key={tab.key} href={tab.href} aria-current={active === tab.key ? 'page' : undefined}>
            {tab.label}
            {tab.key === 'review' && newFiles > 0 && <span class="chip-count on">{newFiles}</span>}
          </a>
        ))}
      </nav>
    )
  }
}
