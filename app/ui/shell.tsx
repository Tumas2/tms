import type { Handle, RemixNode } from 'remix/component'

import { Bell } from '../actions/notifications.tsx'
import type { NotificationsView } from '../data/notifications.ts'
import type { Topic } from '../media/versions.ts'
import { routes } from '../routes.ts'
import { Icon } from './public/icons.tsx'
import type { IconName } from './public/icons.tsx'
import { LiveReload } from './public/live.tsx'
import { MiniPlayer } from './public/player-ui.tsx'
import { QueuesButton, QueuesPanel } from './public/queues.tsx'
import { SearchKey } from './public/search-key.tsx'
import { BoxLink } from './public/box.tsx'
import { AppUpdate } from './public/app-update.tsx'
import { BridgeNotice } from './public/bridge-notice.tsx'
import { DeviceSheet } from './public/device.tsx'
import type { ServerBridge } from './public/bridge.ts'
import { TvSwitch, TvView } from './public/tv.tsx'
import { ImportOffer } from './public/import-offer.tsx'

// The page shell (menus, top bar, breadcrumbs, player bar), shared by the server's pages and the
// app's offline pages. Everything it shows comes in as props: the server reads them from the
// request (app/actions/document.tsx), the app from its own copy of the data (app/offline/).

export interface Crumb {
  label: string
  href?: string
}

export type NavKey =
  | 'home'
  | 'movies'
  | 'shows'
  | 'anime'
  | 'music'
  | 'audiobooks'
  | 'podcasts'
  | 'youtube'
  | 'games'
  | 'box'
  | 'manage'
  | 'users'
  | 'report'
  // The phone tabs' own pages.
  | 'watch'
  | 'listen'
  | 'offline'
  | 'more'

export interface DocumentProps {
  children?: RemixNode
  title?: string
  // Which menu entry is highlighted.
  nav?: NavKey
  // Where the page sits, e.g. Shows > A Show > Season 1. The last one is the current page.
  crumbs?: Crumb[]
  // Background work this page shows; its content refreshes by itself when that changes.
  live?: Topic[]
  // Only the page itself, without the menu, bars and search (the full-screen video player).
  bare?: boolean
  // Where Back goes in the TV view: one level up, whatever came before. By default the
  // last linked breadcrumb, or Home.
  up?: string
}

export interface ShellProps extends DocumentProps {
  // The active user, for the menu.
  userName: string | null
  // Files waiting in New files, for the badge on Manage.
  newFiles: number
  // The bell; null when there's nothing to show it with.
  notifications: NotificationsView | null
  // Reports about problems are on: "Something's wrong?" is in the menu. Left out offline.
  reports?: boolean
  // What was searched for, to keep it in the search box.
  query: string
  // The page's path, so the player bar can hide itself on the play page it belongs to.
  path: string
  // The change counters the page was built with (see LiveReload); null where nothing changes.
  built: Record<Topic, number> | null
  // Shown above the page content (e.g. "Away from home" in the app).
  banner?: RemixNode
  // The server's bridge level, to warn an app or box that doesn't fit. Left out
  // offline: the app checks its offline pages itself.
  bridge?: ServerBridge
}

// The sidebar entry for a page, from where its breadcrumbs start (e.g. Shows › …).
export function navForCrumbs(crumbs: Crumb[]): NavKey {
  let first = crumbs[0]?.label
  let byLabel: Record<string, NavKey> = {
    Movies: 'movies',
    Shows: 'shows',
    Anime: 'anime',
    Music: 'music',
    Audiobooks: 'audiobooks',
    Podcasts: 'podcasts',
    YouTube: 'youtube',
    Games: 'games',
    Manage: 'manage',
  }
  return byLabel[first ?? ''] ?? 'home'
}

interface Section {
  key: NavKey
  label: string
  href: string
  icon: IconName
}

const SECTIONS: Section[] = [
  { key: 'home', label: 'Home', href: routes.home.href(), icon: 'home' },
  { key: 'movies', label: 'Movies', href: routes.movies.href(), icon: 'movies' },
  { key: 'shows', label: 'Shows', href: routes.shows.href(), icon: 'shows' },
  { key: 'anime', label: 'Anime', href: routes.anime.href(), icon: 'anime' },
  { key: 'music', label: 'Music', href: routes.musicPages.index.href(), icon: 'music' },
  { key: 'audiobooks', label: 'Audiobooks', href: routes.audiobooks.href(), icon: 'audiobooks' },
  { key: 'podcasts', label: 'Podcasts', href: routes.podcasts.href(), icon: 'podcasts' },
  { key: 'youtube', label: 'YouTube', href: routes.youtube.href(), icon: 'youtube' },
  { key: 'games', label: 'Games', href: routes.gamePages.index.href(), icon: 'games' },
]

// Phone tabs group the sections. Games has a tab and Downloads is
// under More: away from home the app shows only what's downloaded anyway.
const TABS: { label: string; href: string; icon: IconName; keys: NavKey[] }[] = [
  { label: 'Home', href: routes.home.href(), icon: 'home', keys: ['home'] },
  { label: 'Watch', href: routes.watchSections.href(), icon: 'shows', keys: ['watch', 'movies', 'shows', 'anime', 'youtube'] },
  { label: 'Listen', href: routes.listenSections.href(), icon: 'listen', keys: ['listen', 'music', 'audiobooks', 'podcasts'] },
  { label: 'Games', href: routes.gamePages.index.href(), icon: 'games', keys: ['games'] },
  { label: 'More', href: routes.more.href(), icon: 'more', keys: ['more', 'offline', 'manage', 'users', 'report'] },
]

function SideLink(handle: Handle<{ href: string; active: boolean; children?: RemixNode }>) {
  return () => (
    <a href={handle.props.href} class="side-link" aria-current={handle.props.active ? 'page' : undefined}>
      {handle.props.children}
    </a>
  )
}

function Logo() {
  return () => (
    <a href={routes.home.href()} class="logo">
      <span class="logo-mark" />
      TMS
    </a>
  )
}

// What goes inside <body>.
export function Shell(handle: Handle<ShellProps>) {
  return () => {
    let { children, nav, crumbs = [], live, userName, newFiles, notifications, query, path, built, banner, bridge, reports } = handle.props
    let up = handle.props.up ?? [...crumbs.slice(0, -1)].reverse().find((crumb) => crumb.href)?.href ?? (path === '/' ? undefined : routes.home.href())

    // New for every page the server sends, so the bar and the queues know the page changed (a button may have changed a queue).
    let page = crypto.randomUUID()
    return (
      <>
        <div class="app">
          <aside class="sidebar">
            <Logo />
            <nav aria-label="Sections" class="side-nav">
              {SECTIONS.map((section) => (
                <SideLink key={section.key} href={section.href} active={nav === section.key}>
                  <Icon name={section.icon} />
                  {section.label}
                </SideLink>
              ))}
            </nav>
            <nav aria-label="Manage and user" class="side-nav side-nav-bottom">
              <BoxLink href={routes.box.href()} active={nav === 'box'} />
              <TvSwitch />
              <SideLink href={routes.manage.index.href()} active={nav === 'manage'}>
                <Icon name="manage" />
                Manage
                {newFiles > 0 && <span class="side-badge">{newFiles} new</span>}
              </SideLink>
              {reports && (
                <SideLink href={routes.reports.index.href()} active={nav === 'report'}>
                  <Icon name="help" />
                  Something’s wrong?
                </SideLink>
              )}
              <SideLink href={routes.users.index.href()} active={nav === 'users'}>
                <span class="avatar">{userName ? userName.slice(0, 1).toUpperCase() : '?'}</span>
                {userName ?? 'Pick a user'}
              </SideLink>
            </nav>
          </aside>

          <main class="content">
            <div class="topbar">
              <Logo />
              <form method="get" action={routes.search.href()} class="search" role="search">
                <Icon name="search" />
                <label class="visually-hidden" for="topbar-q">
                  Search
                </label>
                <input id="topbar-q" type="search" name="q" value={query} placeholder="Search movies, shows, music, books, podcasts, games…" />
                <kbd class="search-key" title="Press / to search">/</kbd>
                <SearchKey />
              </form>
              {/* On a phone the box doesn't fit; the icon opens the search page. */}
              <a href={routes.search.href()} class="button icon-button search-link" aria-label="Search">
                <Icon name="search" size={20} />
              </a>
              {userName !== null && <QueuesButton page={page} />}
              <Bell view={notifications} here={path} hasUser={userName !== null} />
            </div>
            {banner}
            {crumbs.length > 0 && (
              <nav aria-label="Breadcrumb" class="crumbs">
                {crumbs.map((crumb, i) => {
                  let last = i === crumbs.length - 1
                  return (
                    <span key={String(i)}>
                      {i > 0 && (
                        <span class="sep" aria-hidden="true">
                          /
                        </span>
                      )}
                      {crumb.href && !last ? (
                        <a href={crumb.href}>{crumb.label}</a>
                      ) : (
                        <span aria-current={last ? 'page' : undefined}>{crumb.label}</span>
                      )}
                    </span>
                  )
                })}
              </nav>
            )}
            {live && live.length > 0 && built && <LiveReload watch={live} built={built} />}
            {bridge && <BridgeNotice server={bridge} manageUpdates={routes.manage.updates.href()} />}
            {bridge && <AppUpdate />}
            {bridge && <DeviceSheet listUrl={routes.devicesApi.list.href()} saveUrl={routes.devicesApi.save.href({ deviceId: 'DEVICE' })} />}
            {children}
            {up && <span hidden data-up={up} />}
          </main>
        </div>

        <nav aria-label="Sections" class="tabbar">
          {TABS.map((tab) => (
            <a key={tab.label} href={tab.href} class="tab" aria-current={nav && tab.keys.includes(nav) ? 'page' : undefined}>
              <Icon name={tab.icon} size={22} />
              {tab.label}
            </a>
          ))}
        </nav>
        <MiniPlayer path={path} page={page} />
        <QueuesPanel page={page} />
        <TvView />
        <ImportOffer />
      </>
    )
  }
}
