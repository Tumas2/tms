import type { Handle, RemixNode } from 'remix/component'

import { routes } from '../routes.ts'
import { tileColour } from './public/icons.tsx'

export type CoverShape = 'poster' | 'square' | 'wide'

// An item's image, or a coloured tile with its title when it has none.
// imageId is one of our images; imageUrl an outside one (podcast artwork).
export function Cover(
  handle: Handle<{ title: string; shape: CoverShape; imageId?: string; imageUrl?: string | null; large?: boolean; children?: RemixNode }>,
) {
  return () => {
    let { title, shape, imageId, imageUrl, large, children } = handle.props
    let src = imageId ? routes.images.show.href({ imageId, size: large ? 'large' : 'small' }) : imageUrl
    return (
      <span class={`cover cover-${shape}`} style={src ? undefined : `background: ${tileColour(title)}`}>
        {src ? <img src={src} alt="" loading="lazy" /> : <span class="cover-title">{coverText(title)}</span>}
        {children}
      </span>
    )
  }
}

// The title as a label on a tile: "1 - Some Show：  Part One! - Part 1.mkv"
// → "Some Show: Part One! - Part 1". The full title is shown next to the tile.
export function coverText(title: string): string {
  let text = title
    .normalize('NFKC')
    // Downloaders write "/" as a look-alike, since it can't be in a file name.
    .replace(/[⧸∕]/g, '/')
    .replace(/\.(mkv|mp4|m4v|avi|mov|webm|ts|m4b|m4a|mp3|aac|flac|ogg|opus)$/i, '')
    .replace(/[_\s]+/g, ' ')
    .replace(/^\d{1,3}\s*[-–—.)]\s+/, '')
    .trim()
  return text || title
}

// Overlays for a cover.
export function CoverProgress(handle: Handle<{ fraction: number; light?: boolean }>) {
  return () => (
    <span class="cover-progress">
      <span
        class={handle.props.light ? 'light' : undefined}
        style={`width: ${(Math.min(1, Math.max(0, handle.props.fraction)) * 100).toFixed(1)}%`}
      />
    </span>
  )
}

export function CoverBadge(handle: Handle<{ children?: RemixNode }>) {
  return () => <span class="cover-badge">{handle.props.children}</span>
}

export function WatchedTick(handle: Handle<{ label?: string }>) {
  return () => (
    <span class="cover-tick" role="img" aria-label={handle.props.label ?? 'Watched'}>
      <Tick />
    </span>
  )
}

export function Tick(handle: Handle<{ size?: number }>) {
  return () => (
    <svg width={String(handle.props.size ?? 14)} height={String(handle.props.size ?? 14)} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M5 12l5 5 9-10" />
    </svg>
  )
}

// A cover with its title and a line under it, linking to the item.
export function Card(handle: Handle<{ href: string; title: string; sub?: RemixNode; dim?: boolean; children?: RemixNode }>) {
  return () => {
    let { href, title, sub, dim, children } = handle.props
    return (
      <a href={href} class={dim ? 'card dim' : 'card'}>
        {children}
        <span class="card-title">{title}</span>
        {sub && <span class="card-sub">{sub}</span>}
      </a>
    )
  }
}

// Rare actions (remove…) behind a "…" button. Works without JavaScript.
export function MoreMenu(handle: Handle<{ label: string; children?: RemixNode }>) {
  return () => (
    <details class="more-menu">
      <summary class="button" aria-label={handle.props.label}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="5" cy="12" r="2" fill="currentColor" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
          <circle cx="19" cy="12" r="2" fill="currentColor" />
        </svg>
      </summary>
      <div class="more-menu-list">{handle.props.children}</div>
    </details>
  )
}

// A small ⓘ that opens a short explanation when tapped or clicked (works without JavaScript).
export function InfoTip(handle: Handle<{ label: string; children?: RemixNode }>) {
  return () => (
    <details class="info-tip">
      <summary aria-label={handle.props.label} title={handle.props.label}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 11v6" stroke-linecap="round" />
          <circle cx="12" cy="7.5" r="1.3" fill="currentColor" stroke="none" />
        </svg>
      </summary>
      <div class="info-tip-text">{handle.props.children}</div>
    </details>
  )
}

// A small card with a label on top, e.g. Audio / English · 5.1.
export function InfoCard(handle: Handle<{ label: string; children?: RemixNode }>) {
  return () => (
    <div class="info-card">
      <span class="eyebrow">{handle.props.label}</span>
      {handle.props.children}
    </div>
  )
}

// A thin bar with "1 h 05 min left" beside it.
export function ProgressBar(handle: Handle<{ fraction: number; label?: string }>) {
  return () => (
    <div class="progress-row">
      <span class="progress-bar">
        <span style={`width: ${(Math.min(1, Math.max(0, handle.props.fraction)) * 100).toFixed(1)}%`} />
      </span>
      {handle.props.label && <span class="muted">{handle.props.label}</span>}
    </div>
  )
}

// "2 h 53 min", "45 min".
export function formatDuration(seconds: number): string {
  let minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
}

// "1 h 05 min left", from the position and the total length.
export function timeLeft(position: number, total: number): string {
  return `${formatDuration(Math.max(60, total - position))} left`
}

// A channel's picture, shown round (uploaded square, like on YouTube), or its initials when it has none.
export function Avatar(handle: Handle<{ title: string; imageId?: string; big?: boolean }>) {
  return () => {
    let { title, imageId, big } = handle.props
    let size = big ? 'channel-avatar big' : 'channel-avatar'
    return imageId ? (
      <img class={size} src={routes.images.show.href({ imageId, size: big ? 'large' : 'small' })} alt="" />
    ) : (
      <span class={size} style={`background: ${tileColour(title)}`} aria-hidden="true">
        {initials(title)}
      </span>
    )
  }
}

// "Some Channel" → "SC", for channel tiles.
export function initials(title: string): string {
  let words = title.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word))
  return words
    .slice(0, 2)
    .map((word) => [...word.replace(/^[^\p{L}\p{N}]+/u, '')][0] ?? '')
    .join('')
    .toUpperCase()
}

export interface Choice {
  value: string
  label: string
}

// Filter and sort for a list page, as links (no JavaScript needed; the address keeps the choice).
// The first choice of each is the default and is left out of the address.
export function ListControls(
  // keep: other choices in the address that the links keep (e.g. the genre).
  handle: Handle<{ path: string; filters?: Choice[]; filter?: string; sorts: Choice[]; sort: string; keep?: Record<string, string> }>,
) {
  return () => {
    let { path, filters, filter, sorts, sort, keep } = handle.props
    let href = (nextFilter: string | undefined, nextSort: string) => {
      let params = new URLSearchParams(keep)
      if (filters && nextFilter && nextFilter !== filters[0].value) params.set('show', nextFilter)
      if (nextSort !== sorts[0].value) params.set('sort', nextSort)
      let query = params.toString()
      return query ? `${path}?${query}` : path
    }
    return (
      <div class="list-controls">
        {filters && (
          <nav aria-label="Show" class="segmented">
            {filters.map((choice) => (
              <a key={choice.value} href={href(choice.value, sort)} aria-current={choice.value === filter ? 'true' : undefined}>
                {choice.label}
              </a>
            ))}
          </nav>
        )}
        <nav aria-label="Sort" class="segmented">
          <span class="segmented-label">Sort</span>
          {sorts.map((choice) => (
            <a key={choice.value} href={href(filter, choice.value)} aria-current={choice.value === sort ? 'true' : undefined}>
              {choice.label}
            </a>
          ))}
        </nav>
      </div>
    )
  }
}

// The chosen value from the address, or the first (default) choice.
export function pick(params: URLSearchParams, name: string, choices: Choice[]): string {
  let value = params.get(name)
  return choices.some((choice) => choice.value === value) ? value! : choices[0].value
}

// The grip for dragging a row (see DragList).
// offline: shown in the app away from home too (where dragging works there, e.g. playlists).
export function DragHandle(handle: Handle<{ offline?: boolean }>) {
  return () => (
    <span class="drag-handle" data-drag-handle data-offline={handle.props.offline ? 'yes' : undefined} title="Drag to reorder" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
        <path d="M5 9h14M5 15h14" />
      </svg>
    </span>
  )
}
