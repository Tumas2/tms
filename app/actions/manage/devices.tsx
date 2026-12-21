import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { deviceKind, isDeviceId, listDevices, readFacts, saveDevice, saveDeviceFacts, tidyFacts, tidyName } from '../../data/devices.ts'
import type { DeviceFacts } from '../../data/devices.ts'
import { devices } from '../../data/tables.ts'
import type { Device } from '../../data/tables.ts'
import { deleteDeviceStates, deviceStates, moveDeviceStates } from '../../media/game-saves.ts'
import { routes } from '../../routes.ts'
import { formatSize } from '../../ui/format.ts'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document, ManageTabs } from '../document.tsx'

// Devices: every phone, tablet, TV box and browser that has
// used TMS, with its name and what it keeps here (its save states). Rename, or delete one and its
// states (an old phone, or a browser whose data was cleared). In-game saves belong to the user, not a
// device, and stay.

const KIND = { phone: 'Phone', tablet: 'Tablet', computer: 'Computer', box: 'TMS box', browser: 'Browser' } as const

function ago(time: number): string {
  let minutes = Math.round((Date.now() - time) / 60_000)
  if (minutes < 2) return 'now'
  if (minutes < 60) return `${minutes} min ago`
  let hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  let days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : days < 60 ? `${days} days ago` : `${Math.round(days / 30)} months ago`
}

function statesText(stored: { count: number; bytes: number }): string {
  if (stored.count === 0) return 'no save states'
  return `${stored.count} save ${stored.count === 1 ? 'state' : 'states'} (${formatSize(stored.bytes)})`
}

interface Row {
  device: Device
  stored: { count: number; bytes: number }
}

// What the TMS app reported about the device: its hardware and which profile
// rules it uses. Folded; only for devices with the app.
function FactsDetails(handle: Handle<{ facts: DeviceFacts | null }>) {
  return () => {
    let reported = handle.props.facts
    if (!reported) return null
    let f = reported.facts
    let gpu = [f.gpu, f.gpu_driver && f.gpu_driver !== f.gpu ? f.gpu_driver : ''].filter(Boolean).join(' · ')
    let summary = [f.os, f.arch, f.display, gpu].filter(Boolean).join(', ')
    return (
      <details class="device-facts">
        <summary class="muted">{summary}</summary>
        <p class="muted">
          Profile {reported.profile.version}: {reported.profile.applied.join(', ') || 'no rules'}. Reported {ago(reported.at)}.
        </p>
      </details>
    )
  }
}

function DevicesPage(handle: Handle<{ rows: Row[]; renaming: string | null; deleted: string | null }>) {
  return () => {
    let { rows, renaming, deleted } = handle.props
    return (
      <Document title="Devices" nav="manage" crumbs={[{ label: 'Manage' }]}>
        <h1>Manage</h1>
        <ManageTabs active="devices" />
        <h2 style="margin: 0">Devices</h2>
        <p class="muted">Every phone, TV box and browser that has used TMS. Their save states are kept here under these names.</p>
        {deleted && <p class="notice">Deleted {deleted} and its save states.</p>}
        {rows.length === 0 && <p class="muted">No devices yet. A device gets a name the first time it's used.</p>}
        <ol class="rows device-rows">
          {rows.map(({ device, stored }) => (
            <li key={device.id} class="row">
              <span class="row-main">
                <strong>{device.name}</strong>
                <span class="muted">
                  {KIND[device.kind]} · {ago(device.last_seen)} · {statesText(stored)}
                </span>
                <FactsDetails facts={readFacts(device)} />
              </span>
              {renaming === device.id ? (
                <form method="post" action={routes.devicesPages.rename.href({ deviceId: device.id })} class="inline-form">
                  <input name="name" defaultValue={device.name} aria-label="New name" required autofocus />
                  <SubmitButton label="Save" pending="Saving…" class="primary" />
                  <a href={routes.devicesPages.index.href()} class="button quiet">
                    Cancel
                  </a>
                </form>
              ) : (
                <span class="row-actions">
                  <a href={`${routes.devicesPages.index.href()}?rename=${device.id}`} class="button quiet">
                    Rename
                  </a>
                  <a href={routes.devicesPages.remove.index.href({ deviceId: device.id })} class="button quiet">
                    Delete…
                  </a>
                </span>
              )}
            </li>
          ))}
        </ol>
      </Document>
    )
  }
}

function DeletePage(handle: Handle<{ row: Row }>) {
  return () => {
    let { device, stored } = handle.props.row
    return (
      <Document title={`Delete ${device.name}?`} nav="manage" crumbs={[{ label: 'Manage' }, { label: 'Devices', href: routes.devicesPages.index.href() }]}>
        <section class="form-card" style="max-width: 560px">
          <h1 style="margin-top: 0">Delete {device.name}?</h1>
          <p>
            {stored.count > 0 ? `Its ${statesText(stored)} are deleted from TMS.` : 'It has no save states.'} In-game saves aren't touched: they
            belong to you, not a device.
          </p>
          <p class="muted">If it's used again, it's asked "Is this one of your devices?" like a new one.</p>
          <form method="post" action={routes.devicesPages.remove.action.href({ deviceId: device.id })} class="inline-form">
            <a href={routes.devicesPages.index.href()} class="button quiet">
              Cancel
            </a>
            <SubmitButton label={stored.count > 0 ? 'Delete device and its states' : 'Delete device'} pending="Deleting…" class="primary" />
          </form>
        </section>
      </Document>
    )
  }
}

async function rows(db: Parameters<typeof listDevices>[0]): Promise<Row[]> {
  return (await listDevices(db)).map((device) => ({ device, stored: deviceStates(device.id) }))
}

export const devicesController = createController(routes.devicesPages, {
  actions: {
    async index(context) {
      let params = context.url.searchParams
      return context.render(<DevicesPage rows={await rows(context.db)} renaming={params.get('rename')} deleted={params.get('deleted')} />)
    },
    async rename(context) {
      let device = await context.db.find(devices, context.params.deviceId)
      let name = tidyName(context.formData.get('name'))
      if (device && name) await context.db.update(devices, device.id, { name })
      return redirect(routes.devicesPages.index.href(), 303)
    },
  },
})

export const deviceDeleteController = createController(routes.devicesPages.remove, {
  actions: {
    async index(context) {
      let device = await context.db.find(devices, context.params.deviceId)
      if (!device) return redirect(routes.devicesPages.index.href(), 303)
      return context.render(<DeletePage row={{ device, stored: deviceStates(device.id) }} />)
    },
    async action(context) {
      let device = await context.db.find(devices, context.params.deviceId)
      if (device) {
        deleteDeviceStates(device.id)
        await context.db.delete(devices, device.id)
      }
      return redirect(`${routes.devicesPages.index.href()}${device ? `?deleted=${encodeURIComponent(device.name)}` : ''}`, 303)
    },
  },
})

// For the pages (app/ui/public/device.tsx), as JSON: the devices (to pick "this one"), and adding or
// renaming one. Any origin: the app's own pages ask too (LAN-only server).
const CORS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }

export const devicesApiController = createController(routes.devicesApi, {
  actions: {
    async list(context) {
      let list = (await listDevices(context.db)).map((device) => ({
        id: device.id,
        name: device.name,
        kind: device.kind,
        lastSeen: device.last_seen,
        states: deviceStates(device.id).count,
      }))
      return Response.json({ devices: list }, { headers: CORS })
    },
    // Body (JSON, sent as text/plain so other origins need no preflight): { name, kind }, or
    // { claim: <old id> } for "this is that device": it takes the old one's name and save states, and
    // the old one goes.
    async save(context) {
      let { deviceId } = context.params
      let body = (await context.request.json().catch(() => null)) as { name?: unknown; kind?: unknown; claim?: unknown } | null
      let old = isDeviceId(body?.claim) && body.claim !== deviceId ? await context.db.find(devices, body.claim) : null
      if (old && isDeviceId(deviceId)) {
        moveDeviceStates(old.id, deviceId)
        await context.db.delete(devices, old.id)
        let device = await saveDevice(context.db, deviceId, old.name, old.kind)
        return Response.json({ device }, { headers: CORS })
      }
      let name = tidyName(body?.name)
      if (!isDeviceId(deviceId) || !name) return new Response('A name, please', { status: 400, headers: CORS })
      let device = await saveDevice(context.db, deviceId, name, deviceKind(body?.kind))
      return Response.json({ device }, { headers: CORS })
    },
    // Body (JSON as text/plain): { facts, profile } from the TMS app.
    async facts(context) {
      let { deviceId } = context.params
      let facts = tidyFacts(await context.request.json().catch(() => null))
      if (!isDeviceId(deviceId) || !facts) return new Response('Facts, please', { status: 400, headers: CORS })
      let saved = await saveDeviceFacts(context.db, deviceId, facts)
      return saved ? Response.json({ ok: true }, { headers: CORS }) : new Response('No such device', { status: 404, headers: CORS })
    },
  },
})
