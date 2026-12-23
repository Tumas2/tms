import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { exportDate, formatSize, KIND_LABELS } from './transfer.tsx'
import type { FoundExport, Places } from './transfer.tsx'
import { tvOn } from './tv.tsx'

// On the TV: a drive with an export is plugged in,
// so TMS asks "Import from this drive?", with where
// each kind goes (a library, or kept on the drive), Choose what, and then how far it is. A sheet, so the remote stays
// in it and Back is "Not now" or "Back".

interface ImportJob {
  status: 'copying' | 'done' | 'failed' | 'stopped'
  bytesTotal: number
  bytesDone: number
  current: string | null
  done: string[]
  skipped: number
  items: number
  error: string | null
}

type Step = { name: 'ask' } | { name: 'where'; kind: string } | { name: 'choose'; kind: string } | { name: 'importing' }

const ASK_EVERY = 8000

export const ImportOffer = clientEntry(import.meta.url, function ImportOffer(handle: Handle) {
  let offer: FoundExport | null = null
  let places: Places = {}
  let step: Step = { name: 'ask' }
  let to: Record<string, string> = {}
  let picked = new Set<string>()
  let job: ImportJob | null = null
  let problem: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  function focusFirst() {
    setTimeout(() => document.querySelector<HTMLElement>('.tv-import .primary, .tv-import button')?.focus(), 0)
  }

  async function check() {
    timer = null
    if (tvOn() && document.visibilityState === 'visible' && !offer) {
      let answer = (await fetch('/api/import', { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => null)) as { offer: FoundExport | null; places: Places; status: ImportJob | null } | null
      if (answer?.offer && !offer) {
        offer = answer.offer
        places = answer.places
        step = { name: 'ask' }
        problem = null
        picked = new Set(offer.items.filter((item) => !item.here).map((item) => item.id))
        to = {}
        for (let item of offer.items) to[item.kind] ??= biggest(item.kind) ?? 'drive'
        handle.update()
        focusFirst()
      }
    }
    if (!offer && !handle.signal.aborted) timer = setTimeout(() => void check(), ASK_EVERY)
  }

  // The library of that kind with the most room.
  function biggest(kind: string): string | null {
    return [...(places[kind] ?? [])].sort((a, b) => b.free - a.free)[0]?.id ?? null
  }

  function close() {
    offer = null
    job = null
    handle.update()
    timer ??= setTimeout(() => void check(), ASK_EVERY)
  }

  async function notNow() {
    if (offer) await fetch(`/api/import/dismiss/${encodeURIComponent(offer.id)}`, { method: 'POST' }).catch(() => {})
    close()
  }

  async function poll() {
    job = (await fetch('/api/import/status', { cache: 'no-store' })
      .then((r) => r.json())
      .catch(() => job)) as ImportJob | null
    handle.update()
    if (job?.status === 'copying') setTimeout(() => void poll(), 1500)
    else focusFirst()
  }

  async function start(itemIds: string[]) {
    if (!offer) return
    problem = null
    let response = await fetch('/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exportId: offer.id, itemIds, to }),
    }).catch(() => null)
    let answer = (await response?.json().catch(() => null)) as (ImportJob & { error?: string }) | null
    if (!response?.ok) {
      problem = answer?.error ?? 'It didn’t start.'
      handle.update()
      return
    }
    job = answer
    step = { name: 'importing' }
    handle.update()
    focusFirst()
    void poll()
  }

  function placeName(kind: string): string {
    if (to[kind] === 'drive') return `Keep on this drive (${offer?.driveName ?? 'the drive'})`
    return places[kind]?.find((p) => p.id === to[kind])?.name ?? 'Pick a place'
  }

  return () => {
    let mounted = (
      <span
        hidden
        mix={ref(() => {
          if (!timer && !offer) timer = setTimeout(() => void check(), 1500)
        })}
      />
    )
    if (!offer) return mounted
    let items = offer.items
    let kinds = [...new Set(items.map((item) => item.kind))]
    let chosen = items.filter((item) => picked.has(item.id))
    let bytes = (kind: string) => chosen.filter((item) => item.kind === kind).reduce((sum, item) => sum + item.bytes, 0)
    let fits = (kind: string) => to[kind] === 'drive' || bytes(kind) < (places[kind]?.find((p) => p.id === to[kind])?.free ?? 0)
    let here = items.filter((item) => item.here)
    let counts = kinds.map((kind) => `${chosen.filter((i) => i.kind === kind).length} ${(KIND_LABELS[kind] ?? kind).toLowerCase()}`).join(', ')

    let body
    if (step.name === 'importing' && job) {
      let percent = job.bytesTotal > 0 ? Math.floor((job.bytesDone / job.bytesTotal) * 100) : job.status === 'done' ? 100 : 0
      body =
        job.status === 'copying' ? (
          <>
            <h2>Importing from the drive</h2>
            <strong style="font-size: 1.6em">{percent} %</strong>
            <span class="progress-bar">
              <span style={`width: ${percent}%`} />
            </span>
            <p class="muted">
              {job.done.length} of {job.items} in{job.current ? ` · now: ${job.current}` : ''}. Each one can be used as soon as it's in. You can
              go back to TMS meanwhile.
            </p>
            <button type="button" class="primary" mix={on('click', close)}>
              Back to TMS
            </button>
          </>
        ) : (
          <>
            <h2>{job.status === 'done' ? `${job.done.length} ${job.done.length === 1 ? 'is' : 'are'} in` : 'The import stopped'}</h2>
            <p class="muted">
              {job.status === 'done'
                ? `They're on this box now, with their pictures and info.${job.skipped > 0 ? ` ${job.skipped} ${job.skipped === 1 ? 'was' : 'were'} here already (skipped).` : ''} ${Object.values(to).includes('drive') ? 'Keep the drive plugged in for the ones kept on it.' : 'You can unplug the drive.'}`
                : (job.error ?? 'Stopped.')}
            </p>
            <button type="button" class="primary" mix={on('click', close)}>
              Done
            </button>
          </>
        )
    } else if (step.name === 'where') {
      let kind = step.kind
      let need = bytes(kind)
      body = (
        <>
          <h2>
            Where should the {(KIND_LABELS[kind] ?? kind).toLowerCase()} go?
          </h2>
          <p class="muted">They need {formatSize(need)}. {kind !== 'games' && 'Originals and prepared copies both go to the place you pick.'}</p>
          {(places[kind] ?? []).map((place) => (
            <button
              type="button"
              class={to[kind] === place.id ? 'choice primary' : 'choice'}
              disabled={place.free < need}
              mix={on('click', () => {
                to[kind] = place.id
                step = { name: 'ask' }
                handle.update()
                focusFirst()
              })}
            >
              <span>
                <strong>{place.name}</strong>
                <span class="muted">{place.free < need ? `${formatSize(place.free)} free · too small` : `${formatSize(place.free)} free`}</span>
              </span>
            </button>
          ))}
          <button
            type="button"
            class={to[kind] === 'drive' ? 'choice primary' : 'choice'}
            mix={on('click', () => {
              to[kind] = 'drive'
              step = { name: 'ask' }
              handle.update()
              focusFirst()
            })}
          >
            <span>
              <strong>Keep them on this drive ({offer.driveName})</strong>
              <span class="muted">Nothing is copied: they play from the drive, as long as it's plugged in.</span>
            </span>
          </button>
          <button
            type="button"
            class="quiet"
            mix={on('click', () => {
              step = { name: 'ask' }
              handle.update()
              focusFirst()
            })}
          >
            Back
          </button>
        </>
      )
    } else if (step.name === 'choose') {
      let kind = step.kind
      body = (
        <>
          <h2>Choose what to import</h2>
          {kinds.length > 1 && (
            <nav class="segmented" aria-label="Kind">
              {kinds.map((k) => (
                <button
                  type="button"
                  aria-current={k === kind ? 'page' : undefined}
                  mix={on('click', () => {
                    step = { name: 'choose', kind: k }
                    handle.update()
                  })}
                >
                  {KIND_LABELS[k] ?? k} · {items.filter((i) => i.kind === k && picked.has(i.id)).length} of {items.filter((i) => i.kind === k).length}
                </button>
              ))}
            </nav>
          )}
          <div class="tv-import-grid">
            {items
              .filter((item) => item.kind === kind)
              .map((item) => (
                <button
                  type="button"
                  class={picked.has(item.id) ? 'tv-import-item on' : 'tv-import-item'}
                  aria-pressed={picked.has(item.id) ? 'true' : 'false'}
                  disabled={item.here}
                  mix={on('click', () => {
                    picked.has(item.id) ? picked.delete(item.id) : picked.add(item.id)
                    handle.update()
                  })}
                >
                  <strong>{item.title}</strong>
                  <span class="muted">{item.here ? 'Here already' : formatSize(item.bytes)}</span>
                </button>
              ))}
          </div>
          <p class="muted">
            {counts} · {formatSize(chosen.reduce((sum, item) => sum + item.bytes, 0))}
          </p>
          {problem && <p class="error">{problem}</p>}
          <div class="choice-row">
            <button type="button" class="primary" disabled={chosen.length === 0 || !kinds.every(fits)} mix={on('click', () => void start([...picked]))}>
              Import these
            </button>
            <button
              type="button"
              class="quiet"
              mix={on('click', () => {
                step = { name: 'ask' }
                handle.update()
                focusFirst()
              })}
            >
              Back
            </button>
          </div>
        </>
      )
    } else {
      let all = items.filter((item) => !item.here)
      body = (
        <>
          <h2>Import from this drive?</h2>
          <p class="muted" style="margin-top: 0">
            From {offer.from}, {exportDate(offer.createdAt)}
          </p>
          <p>
            <strong>{kinds.map((kind) => `${all.filter((i) => i.kind === kind).length} ${(KIND_LABELS[kind] ?? kind).toLowerCase()}`).join(', ')}</strong> ·{' '}
            {formatSize(all.reduce((sum, item) => sum + item.bytes, 0))}
            {items.every((item) => item.kind === 'games') ? '' : offer.videos !== 'originals' ? ' · ready to play at once' : ' · prepared here after'}
            {here.length > 0 && (
              <>
                <br />
                <span class="muted">
                  {here.length === 1 ? `${here[0].title} is` : `${here.length} are`} here already, so {here.length === 1 ? "it's" : "they're"} skipped.
                </span>
              </>
            )}
          </p>
          <h3>Where they go</h3>
          {kinds.map((kind) => (
            <button
              type="button"
              class="choice"
              mix={on('click', () => {
                step = { name: 'where', kind }
                handle.update()
                focusFirst()
              })}
            >
              <span>
                <strong>
                  {KIND_LABELS[kind] ?? kind}: {placeName(kind)}
                </strong>
                <span class={fits(kind) ? 'muted' : 'error'}>
                  {to[kind] === 'drive'
                    ? 'Nothing copied · plays only while the drive is plugged in'
                    : fits(kind)
                      ? `${formatSize(places[kind]?.find((p) => p.id === to[kind])?.free ?? 0)} free · fits · OK to change`
                      : "Doesn't fit · OK to change"}
                </span>
              </span>
            </button>
          ))}
          {problem && <p class="error">{problem}</p>}
          <div class="choice-row">
            <button type="button" class="primary" disabled={all.length === 0 || !kinds.every(fits)} mix={on('click', () => void start(all.map((item) => item.id)))}>
              Import everything
            </button>
            <button
              type="button"
              mix={on('click', () => {
                step = { name: 'choose', kind: kinds[0] }
                handle.update()
                focusFirst()
              })}
            >
              Choose what
            </button>
            <button type="button" class="quiet" mix={on('click', () => void notNow())}>
              Not now
            </button>
          </div>
          <p class="muted" style="font-size: 0.85em">The export stays on the drive, for another TMS. Not now: asks again next time, or Manage › Import.</p>
        </>
      )
    }
    return (
      <div class="sheet-backdrop">
        <div class="sheet tv-import" role="dialog" aria-modal="true" aria-label="Import from a drive">
          {body}
        </div>
      </div>
    )
  }
})
