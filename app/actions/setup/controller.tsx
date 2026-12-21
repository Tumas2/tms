import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Handle } from 'remix/component'
import { unsafeHTML } from 'remix/component'
import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'
import qrcode from 'qrcode-generator'

import { setSetupStep, setTimeZone, setupStep, timeZone, validTimeZone } from '../../data/settings.ts'
import { markSetupFinished, needsSetup, SETUP_FINISHED } from '../../data/setup-state.ts'
import { users } from '../../data/tables.ts'
import { ulid } from '../../data/ulid.ts'
import { addLibrary, allFolders } from '../../media/add-library.ts'
import { lanAddresses } from '../../media/announce.ts'
import { MEDIA_FOLDERS, places } from '../../media/drives.ts'
import type { Place } from '../../media/drives.ts'
import { userCookie } from '../../middleware/user.ts'
import { routes } from '../../routes.ts'
import { formatSize } from '../../ui/format.ts'
import { SetupClient } from '../../ui/public/setup.tsx'
import { Document } from '../document.tsx'

// The first-run setup. Wi-Fi comes first, in the
// TV app (native/www/app.js); these are TMS's own steps, so they work the same on the TV and on a phone that
// scanned the QR code. Home sends here while it isn't done. The step is kept in TMS, so whichever screen moves
// it on, the other follows (SetupClient asks every 2 seconds).

const STEPS = ['timezone', 'name', 'phone', 'media', 'extras', 'done'] as const
type Step = (typeof STEPS)[number]
// The numbered steps along the top; Wi-Fi was the app's.
const BAR = ['Wi-Fi', 'Time zone', 'Your name', 'Media', 'Extras', 'Done']
const BAR_AT: Record<Step, number> = { timezone: 2, name: 3, phone: 3, media: 4, extras: 5, done: 6 }

async function currentStep(db: Database): Promise<Step> {
  let step = await setupStep(db)
  return STEPS.includes(step as Step) ? (step as Step) : 'timezone'
}

function next(step: Step): Step {
  return STEPS[Math.min(STEPS.length - 1, STEPS.indexOf(step) + 1)]
}

function previous(step: Step): Step {
  return STEPS[Math.max(0, STEPS.indexOf(step) - 1)]
}

// TMS's address for a phone on the same network: the one the request came to, unless that's this box itself
// (the TV app asks localhost), then the box's own address on the home network.
function addressForPhone(request: Request): string {
  let url = new URL(request.url)
  let host = url.hostname
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    let addresses = lanAddresses().map((a) => a.address)
    // The server's second port (a direct cable to a test box, 10.42.x) isn't the home network.
    host = addresses.find((a) => a.startsWith('192.168.')) ?? addresses.find((a) => !a.startsWith('10.42.')) ?? addresses[0] ?? host
  }
  return `${url.protocol}//${host}${url.port ? `:${url.port}` : ''}`
}

function qrSvg(text: string): string {
  let code = qrcode(0, 'M')
  code.addData(text)
  code.make()
  let size = code.getModuleCount()
  let cells = ''
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) if (code.isDark(row, col)) cells += `M${col} ${row}h1v1h-1z`
  return `<svg class="setup-qr" viewBox="-2 -2 ${size + 4} ${size + 4}" role="img" aria-label="QR code for ${text}"><rect x="-2" y="-2" width="${size + 4}" height="${size + 4}" fill="#fff"/><path d="${cells}" fill="#16171a"/></svg>`
}

function localTime(zone: string): string {
  return new Date().toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
}

function zoneName(zone: string): string {
  let city = zone.split('/').at(-1)?.replace(/_/g, ' ') ?? zone
  return zone === 'Europe/Stockholm' ? 'Sweden (Stockholm)' : city
}

// Time zones by region, for "Change time zone…": Europe, America…
function zones(): Map<string, string[]> {
  let byRegion = new Map<string, string[]>()
  for (let zone of Intl.supportedValuesOf('timeZone')) {
    let region = zone.split('/')[0]
    if (!zone.includes('/') || region === 'Etc') continue
    byRegion.set(region, [...(byRegion.get(region) ?? []), zone])
  }
  return byRegion
}

// The media step: the folders made in the chosen place, each added as a library (Manage › Libraries). A folder
// that's already there is used as it is; a kind already in a library there is left alone.
async function makeMediaFolders(db: Database, root: string): Promise<string | null> {
  try {
    await fs.access(root, fs.constants.W_OK)
  } catch {
    return `TMS isn't allowed to make folders in ${root}.`
  }
  let used = new Set((await allFolders(db)).map((folder) => folder.root_path))
  // The folders belong to whoever owns the place they're made in (on the box, /srv/media is the tms user's), not
  // to TMS's own user (root in its container): copying files into them later is then done as that user (else
  // copying to the box fails with "Permission denied").
  let owner = await fs.stat(root).catch(() => null)
  for (let { folder, type } of MEDIA_FOLDERS) {
    let full = path.join(root, folder)
    try {
      await fs.mkdir(full, { recursive: true })
      if (owner) await fs.chown(full, owner.uid, owner.gid).catch(() => {})
    } catch (error) {
      return `Couldn't make ${full}: ${(error as Error).message}`
    }
    if (used.has(full)) continue
    let problem = await addLibrary(db, type, full)
    if (problem) return problem
  }
  return null
}

interface PageProps {
  step: Step
  zone: string
  regions?: Map<string, string[]> | null
  region?: string | null
  phoneUrl: string
  places: Place[]
  name?: string
  error?: string
  userName: string | null
}

function StepBar(handle: Handle<{ step: Step }>) {
  return () => {
    let at = BAR_AT[handle.props.step]
    return (
      <ol class="setup-steps" aria-label="Setup steps">
        {BAR.map((label, i) => (
          <li key={label} class={i + 1 === at ? 'now' : i + 1 < at ? 'past' : ''} aria-current={i + 1 === at ? 'step' : undefined}>
            {i + 1 < at ? `✓ ${label}` : `${i + 1} ${label}`}
          </li>
        ))}
      </ol>
    )
  }
}

function StepForm(handle: Handle<{ step: Step | 'back'; children?: any; class?: string }>) {
  return () => (
    <form method="post" action={routes.setup.save.href({ step: handle.props.step })} class={handle.props.class}>
      {handle.props.children}
    </form>
  )
}

function SetupPage(handle: Handle<PageProps>) {
  return () => {
    let p = handle.props
    let { step } = p
    return (
      <Document title="Setup" bare>
        <style innerHTML={unsafeHTML(SETUP_STYLE)} />
        <main class="setup" data-step={step}>
          <StepBar step={step} />
          {p.error && <p class="setup-error">{p.error}</p>}
          {step === 'timezone' && <TimeZoneStep {...p} />}
          {step === 'name' && <NameStep {...p} />}
          {step === 'phone' && <PhoneStep {...p} />}
          {step === 'media' && <MediaStep {...p} />}
          {step === 'extras' && <ExtrasStep {...p} />}
          {step === 'done' && <DoneStep {...p} />}
          <p class="setup-hints">
            <span>Arrows: move</span>
            <span>OK: choose</span>
            {step !== 'timezone' && <span>Back: previous step</span>}
          </p>
          {step !== 'timezone' && (
            <StepForm step="back" class="setup-back">
              <button type="submit" data-back>
                Back
              </button>
            </StepForm>
          )}
        </main>
        <SetupClient step={step} />
      </Document>
    )
  }
}

function TimeZoneStep(handle: Handle<PageProps>) {
  return () => {
    let { zone, regions, region } = handle.props
    if (regions && region) {
      return (
        <>
          <h1>{region.replace(/_/g, ' ')}</h1>
          <StepForm step="timezone" class="setup-grid">
            {(regions.get(region) ?? []).map((name) => (
              <button key={name} type="submit" name="zone" value={name} class={name === zone ? 'chosen' : ''}>
                {name.split('/').slice(1).join(' · ').replace(/_/g, ' ')}
              </button>
            ))}
          </StepForm>
        </>
      )
    }
    if (regions) {
      return (
        <>
          <h1>Pick your part of the world</h1>
          <div class="setup-grid">
            {[...regions.keys()].map((name) => (
              <a key={name} class="button" href={`${routes.setup.index.href()}?zones=${encodeURIComponent(name)}`}>
                {name.replace(/_/g, ' ')}
              </a>
            ))}
          </div>
        </>
      )
    }
    return (
      <>
        <h1>Time zone</h1>
        <p class="setup-sub">So updates and backups run at night where you are. Change it if the time below is wrong.</p>
        <div class="setup-card">
          <strong>{zoneName(zone)}</strong>
          <span>It's {localTime(zone)} here now</span>
        </div>
        <StepForm step="timezone" class="setup-actions">
          <button type="submit" name="zone" value={zone} class="primary" autofocus>
            Continue
          </button>
          <a class="button" href={`${routes.setup.index.href()}?zones`}>
            Change time zone…
          </a>
        </StepForm>
      </>
    )
  }
}

function NameStep(handle: Handle<PageProps>) {
  return () => (
    <>
      <h1>What should we call you?</h1>
      <p class="setup-sub">Your profile on this box.</p>
      <StepForm step="name" class="setup-name">
        <label for="setup-name">Your name</label>
        <input id="setup-name" name="name" defaultValue={handle.props.name ?? handle.props.userName ?? ''} autocomplete="off" required autofocus />
        <p class="setup-note">
          This is the first profile. It can change settings and add files. Each profile keeps its own progress and lists; you can add more in the
          next steps, or later.
        </p>
        <div class="setup-actions">
          <button type="submit" class="primary">
            Continue
          </button>
        </div>
      </StepForm>
    </>
  )
}

function PhoneStep(handle: Handle<PageProps>) {
  return () => (
    <>
      <h1>Carry on with your phone?</h1>
      <p class="setup-sub">Optional. Everything can also be done here with the remote.</p>
      <div class="setup-phone">
        <span innerHTML={unsafeHTML(qrSvg(`${handle.props.phoneUrl}${routes.setup.phone.href()}`))} />
        <div>
          <ol>
            <li>Make sure your phone is on the same Wi-Fi as this box.</li>
            <li>Point your phone's camera at the code.</li>
            <li>The next steps open in your phone's browser. The TV follows along.</li>
          </ol>
          <p class="setup-note">iPhone or Android, no app needed. Typing is quicker on a phone.</p>
          <StepForm step="phone" class="setup-actions">
            <button type="submit" class="primary" autofocus>
              Continue on the TV
            </button>
          </StepForm>
        </div>
      </div>
    </>
  )
}

function MediaStep(handle: Handle<PageProps>) {
  return () => (
    <>
      <h1>Where your media goes</h1>
      <p class="setup-sub">TMS checks these folders for new files by itself, every 15 minutes.</p>
      <div class="setup-columns">
        <section>
          <h2>Keep media on</h2>
          <StepForm step="media" class="setup-list">
            {handle.props.places.map((place, i) => (
              <button key={place.path} type="submit" name="place" value={place.path} disabled={!place.writable} autofocus={i === 0}>
                <strong>{place.name}</strong>
                <span>{place.writable ? `${formatSize(place.free)} free` : "TMS isn't allowed to write here"}</span>
              </button>
            ))}
            <button type="submit" name="place" value="elsewhere">
              <strong>Somewhere else…</strong>
              <span>Use folders you already have (Manage › Libraries, after setup)</span>
            </button>
          </StepForm>
          <p class="setup-note">TMS makes these folders on the one you pick:</p>
          <p class="setup-tags">
            {MEDIA_FOLDERS.map(({ folder }) => (
              <span key={folder}>{folder}</span>
            ))}
          </p>
        </section>
        <section>
          <h2>Adding files later</h2>
          <div class="setup-card small">
            <strong>From a computer</strong>
            <span>Coming later: the box on your network, to drag files into its folders.</span>
          </div>
          <div class="setup-card small">
            <strong>From a USB stick</strong>
            <span>Coming later: plug it in, TMS asks what to bring over.</span>
          </div>
          <p class="setup-note">A memory card fills up fast: about 25 movies per 100 GB. A USB drive can be added any time.</p>
        </section>
      </div>
    </>
  )
}

function ExtrasStep(handle: Handle<PageProps>) {
  return () => {
    let extras = [
      { label: 'Sound check', note: 'This box: sound output and a test', href: routes.box.href(), tv: true },
      { label: 'More profiles', note: handle.props.userName ? `Just ${handle.props.userName} so far` : 'Add the family', href: routes.users.index.href() },
      { label: 'Backup drive', note: 'Backups need a second drive', href: routes.manage.backups.href() },
      { label: 'Updates', note: 'On, every night', href: routes.manage.updates.href() },
      { label: 'Advanced: video format', note: 'H.264, plays everywhere', href: routes.manage.queue.href() },
    ]
    return (
      <>
        <h1>A few extras</h1>
        <p class="setup-sub">All optional, and all can be changed later. Each opens its page; Home brings you back here.</p>
        <div class="setup-grid two">
          {extras.map((extra) => (
            <a key={extra.label} class="button setup-extra" href={extra.href} data-tv-only={extra.tv ? '' : undefined}>
              <strong>{extra.label}</strong>
              <span>{extra.note}</span>
            </a>
          ))}
        </div>
        <StepForm step="extras" class="setup-actions">
          <button type="submit" class="primary" autofocus>
            Finish
          </button>
        </StepForm>
      </>
    )
  }
}

function DoneStep(handle: Handle<PageProps>) {
  return () => {
    let keys = [
      ['Arrows', 'Move around'],
      ['OK', 'Open or choose'],
      ['Back', 'Go back'],
    ]
    return (
      <>
        <h1>{handle.props.userName ? `You're all set, ${handle.props.userName}` : "You're all set"}</h1>
        <p class="setup-sub">Your box is ready.</p>
        <div class="setup-columns">
          <section>
            <h2>Your remote</h2>
            <ul class="setup-keys">
              {keys.map(([key, what]) => (
                <li key={key}>
                  <kbd>{key}</kbd>
                  {what}
                </li>
              ))}
            </ul>
            <p class="setup-note">A game controller works too: A chooses, B goes back.</p>
          </section>
          <section class="setup-card qr">
            <span innerHTML={unsafeHTML(qrSvg(`${handle.props.phoneUrl}/`))} />
            <div>
              <strong>TMS on your phone</strong>
              <span>Opens TMS in your phone's browser. Android: the TMS app can be added from there. Same Wi-Fi as the box.</span>
            </div>
          </section>
        </div>
        <StepForm step="done" class="setup-actions">
          <button type="submit" class="primary" autofocus>
            Start using TMS
          </button>
        </StepForm>
      </>
    )
  }
}

async function render(context: any, extra: Partial<PageProps> = {}, status = 200) {
  let step = extra.step ?? (await currentStep(context.db))
  let props: PageProps = {
    step,
    zone: await timeZone(context.db),
    phoneUrl: addressForPhone(context.request),
    places: step === 'media' ? await places() : [],
    userName: context.user?.name ?? null,
    ...extra,
  }
  return context.render(<SetupPage {...props} />, { status, headers: { 'Cache-Control': 'no-store' } })
}

function backHere(headers?: HeadersInit) {
  return redirect(routes.setup.index.href(), { status: 303, headers })
}

export default createController(routes.setup, {
  actions: {
    async index(context) {
      if (!(await needsSetup(context.db))) return redirect(routes.home.href(), 303)
      if ((await setupStep(context.db)) === null) await setSetupStep(context.db, 'timezone')
      let step = await currentStep(context.db)
      let params = context.url.searchParams
      if (step === 'timezone' && params.has('zones')) {
        let region = params.get('zones') || null
        return render(context, { regions: zones(), region })
      }
      return render(context)
    },

    // The QR code's address: the phone takes over from the next step.
    async phone(context) {
      if ((await currentStep(context.db)) === 'phone') await setSetupStep(context.db, 'media')
      return backHere()
    },

    async state(context) {
      return Response.json({ step: (await needsSetup(context.db)) ? await currentStep(context.db) : 'finished' }, { headers: { 'Cache-Control': 'no-store' } })
    },

    async save(context) {
      let step = await currentStep(context.db)
      let asked = context.params.step
      if (asked === 'back') {
        await setSetupStep(context.db, previous(step))
        return backHere()
      }
      // A screen showing an older step (the other screen moved on): just show where it is now.
      if (asked !== step) return backHere()
      let form = context.formData

      if (step === 'timezone') {
        let zone = String(form.get('zone') ?? '')
        if (!validTimeZone(zone)) return render(context, { error: 'Pick a time zone.' }, 400)
        await setTimeZone(context.db, zone)
      }

      if (step === 'name') {
        let name = String(form.get('name') ?? '').trim()
        if (!name) return render(context, { error: 'Enter a name.' }, 400)
        let existing = await context.db.findMany(users)
        let same = existing.find((user) => user.name.toLowerCase() === name.toLowerCase())
        // Going back and forth keeps the one profile: the name is changed rather than a second one made.
        let mine = same ?? (context.user && existing.some((user) => user.id === context.user!.id) ? context.user : null)
        let id = mine?.id ?? ulid()
        if (mine) await context.db.update(users, mine.id, { name })
        else await context.db.create(users, { id, name, created_at: Date.now() })
        await setSetupStep(context.db, next(step))
        return backHere({ 'Set-Cookie': await userCookie.serialize(id) })
      }

      if (step === 'media') {
        let place = String(form.get('place') ?? '')
        if (place !== 'elsewhere') {
          let known = (await places()).find((p) => p.path === place)
          if (!known) return render(context, { error: 'That drive is gone. Pick one again.' }, 400)
          let problem = await makeMediaFolders(context.db, known.path)
          if (problem) return render(context, { error: problem }, 400)
        }
      }

      if (step === 'done') {
        await setSetupStep(context.db, SETUP_FINISHED)
        markSetupFinished()
        return redirect(routes.home.href(), 303)
      }

      await setSetupStep(context.db, next(step))
      return backHere()
    },
  },
})

const SETUP_STYLE = `
body.bare { background: var(--bg, #16171a); }
.setup { box-sizing: border-box; min-height: 100vh; max-width: 1280px; margin: 0 auto; padding: 32px 64px 24px; display: flex; flex-direction: column; gap: 20px; }
/* The TV view already draws the body bigger (--tv-zoom, styles.ts); only the height needs it. */
html[data-tv] .setup { min-height: calc(100vh / var(--tv-zoom, 1.5)); }
.setup h1 { margin: 0; font-size: 40px; font-weight: 800; }
.setup h2 { margin: 0 0 10px; font-size: 20px; color: var(--text-2, #a8abb3); }
.setup-sub { margin: -12px 0 0; color: var(--text-2, #a8abb3); font-size: 19px; }
.setup-note { margin: 8px 0 0; color: var(--text-2, #a8abb3); font-size: 17px; line-height: 1.45; }
.setup-error { margin: 0; padding: 12px 16px; border-radius: 10px; background: #3a1f1f; color: #ffb4ab; font-size: 18px; }
.setup-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; font-size: 15px; font-weight: 700; color: #8d909a; }
.setup-steps li { padding: 6px 14px; border-radius: 999px; }
.setup-steps li.now { background: #2a2c31; color: #f5f5f7; }
.setup-steps li.past { color: #a8abb3; }
.setup button, .setup a.button { box-sizing: border-box; min-height: 56px; padding: 0 28px; border-radius: 12px; border: 0; background: #2a2c31; color: #f5f5f7; font-weight: 700; font-size: 20px; font-family: inherit; display: inline-flex; align-items: center; justify-content: center; text-decoration: none; cursor: pointer; }
.setup button.primary { background: var(--accent, #f43e37); color: #fff; }
.setup button:focus-visible, .setup a.button:focus-visible, .setup input:focus-visible, .setup button:focus, .setup a.button:focus { outline: 3px solid #f5f5f7; outline-offset: 3px; }
.setup button:disabled { opacity: .5; }
.setup-actions { display: flex; flex-wrap: wrap; gap: 12px; }
.setup-card { display: flex; flex-direction: column; gap: 4px; max-width: 820px; padding: 22px 26px; border-radius: 16px; background: #1f2125; font-size: 18px; }
.setup-card strong { font-size: 26px; }
.setup-card span { color: #a8abb3; }
.setup-card.small { padding: 16px 20px; margin-bottom: 10px; }
.setup-card.small strong { font-size: 19px; }
.setup-card.qr { flex-direction: row; align-items: center; gap: 22px; }
.setup-card.qr strong { font-size: 20px; display: block; }
.setup-qr { width: 200px; height: 200px; display: block; border-radius: 10px; flex: none; }
.setup-card.qr .setup-qr { width: 160px; height: 160px; }
.setup-name { display: flex; flex-direction: column; gap: 10px; max-width: 640px; }
.setup-name label { color: #a8abb3; font-size: 16px; font-weight: 700; }
.setup-name input { height: 64px; box-sizing: border-box; padding: 0 20px; border-radius: 12px; border: 0; background: #1f2125; color: #f5f5f7; font-weight: 700; font-size: 26px; font-family: inherit; }
.setup-phone { display: flex; gap: 48px; align-items: center; }
.setup-phone .setup-qr { width: 260px; height: 260px; }
.setup-phone ol { margin: 0 0 8px; padding-left: 26px; display: flex; flex-direction: column; gap: 10px; font-size: 20px; line-height: 1.4; }
.setup-columns { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; align-items: start; }
.setup-list { display: flex; flex-direction: column; gap: 8px; }
.setup-list button, .setup-extra { flex-direction: column; align-items: flex-start !important; gap: 3px; padding: 12px 22px !important; text-align: left; background: #1f2125 !important; }
.setup-list button span, .setup-extra span { color: #a8abb3; font-size: 16px; font-weight: 600; }
.setup-tags { margin: 6px 0 0; display: flex; flex-wrap: wrap; gap: 8px; }
.setup-tags span { padding: 4px 12px; border-radius: 999px; background: #1f2125; font-size: 16px; font-weight: 700; }
.setup-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
.setup-grid.two { grid-template-columns: 1fr 1fr; max-width: 1090px; }
.setup-grid button.chosen { background: #3a3d44; }
.setup-keys { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; font-size: 19px; }
.setup-keys kbd { display: inline-block; min-width: 88px; margin-right: 14px; padding: 8px 12px; border-radius: 999px; background: #2a2c31; font-weight: 800; font-size: 17px; font-family: inherit; text-align: center; }
.setup-hints { margin: auto 0 0; display: flex; gap: 28px; color: #a8abb3; font-size: 16px; font-weight: 600; }
.setup-back { position: absolute; top: 24px; right: 32px; }
.setup-back button { min-height: 44px; padding: 0 18px; font-size: 16px; background: transparent; box-shadow: inset 0 0 0 1px #3a3d44; }
.setup-keyboard { position: fixed; z-index: 40; left: 0; right: 0; bottom: 0; display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 18px 24px 22px; background: #1c1d21; border-top: 1px solid #2a2c31; box-shadow: 0 -12px 32px rgba(0,0,0,.45); }
.setup-keyboard-text { width: 640px; box-sizing: border-box; padding: 10px 16px; border-radius: 10px; background: #2a2c31; color: #f5f5f7; font-size: 24px; font-weight: 700; white-space: pre; overflow: hidden; }
.setup-keyboard-keys { display: grid; grid-template-columns: repeat(10, 58px); gap: 6px; }
.setup-keyboard-keys button { height: 52px; border-radius: 8px; border: 0; background: #2a2c31; color: #f5f5f7; font-family: inherit; font-size: 20px; font-weight: 700; }
.setup-keyboard-keys button.primary { background: var(--accent, #f43e37); color: #fff; }
.setup-keyboard-keys button:focus { outline: 3px solid #f5f5f7; outline-offset: 2px; }
html:not([data-tv]) [data-tv-only] { display: none !important; }
html:not([data-tv]) .setup-hints { display: none; }
@media (max-width: 700px) {
  .setup { padding: 20px 16px; gap: 16px; }
  .setup h1 { font-size: 28px; }
  .setup-columns, .setup-grid.two { grid-template-columns: 1fr; }
  .setup-phone { flex-direction: column; align-items: flex-start; }
  .setup-back { top: 14px; right: 14px; }
}
`
