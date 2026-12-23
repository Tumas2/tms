import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { Database } from 'remix/data-table'

import { dataDir } from '../data/db.ts'
import { listDevices } from '../data/devices.ts'
import { loadServerInfo } from '../data/server-info.ts'
import { copyVersions, extraVersions, libraries, mediaFiles, sdrVersions, settings, smallVersions } from '../data/tables.ts'
import { driveOf, findWarnings } from './health.ts'
import { redact, sealReport } from './report-seal.ts'
import { recentLog } from './server-log.ts'

// Reports about problems, for whoever looks after this TMS: "Something's wrong?" (app/actions/reports.tsx) sends the logs
// and what's going on, locked (report-seal.ts), to a mailbox on TMS's website. Off until it's turned on in Manage ›
// Reports; the mailbox only takes reports from the report IDs on its list. By itself, TMS sends one when it, or the TV app
// on its box, keeps stopping (at most once a day), or every day for a week to follow a problem, or never: a choice there.
//
// A report waits in <data>/reports/outbox until it's sent. On a TMS box, box/tms-report.py works next to TMS through the
// same folder: `box.json` tells it whether reports are on, `ask` asks for the box's own logs (it answers in `box.txt`),
// and `wanted` is it asking for a report.

const MAILBOX = process.env.TMS_REPORTS_URL || 'https://tms.tums.se/report/'

const ON = 'reports_on'
const ID = 'report_id'
const SENT = 'reports_sent'
const AUTOMATIC = 'report_automatic_at'
const CHOICE = 'reports_by_itself'
const DAILY = 'reports_daily'

const DAY = 24 * 3600_000
// The mailbox takes no bigger ones.
const MOST_BYTES = 4_000_000
const LOG_BYTES = 1_500_000
// A report that can't be sent (no internet, or its ID isn't on the list yet) is tried again this long, waiting twice as
// long each time, up to a day.
const KEEP_TRYING = 14 * DAY
const FIRST_WAIT = 5 * 60_000
const MOST_WAITING = 10

const folder = path.join(dataDir, 'reports')
const outbox = path.join(folder, 'outbox')

export const reportKinds = { video: 'Video', sound: 'Sound', games: 'Games', other: 'Something else' } as const
export type ReportKind = keyof typeof reportKinds

// making: the logs are being collected; waiting: not sent yet, tried again by itself; refused: the ID isn't on the list
// (tried again too); later: the mailbox has had enough of them today.
export type ReportState = 'making' | 'waiting' | 'refused' | 'later' | 'sent' | 'failed'
export interface SentReport {
  code: string
  at: number
  what: string
  state: ReportState
}

async function get(db: Database, key: string): Promise<string | null> {
  return (await db.find(settings, key))?.value ?? null
}

async function put(db: Database, key: string, value: string) {
  await db.query(settings).upsert({ key, value })
}

export async function reportsOn(db: Database): Promise<boolean> {
  return (await get(db, ON)) === 'yes'
}

// Long and random: it works like a password for sending reports.
export async function reportId(db: Database): Promise<string> {
  let id = await get(db, ID)
  if (!id) {
    id = `tms-${crypto.randomBytes(20).toString('hex')}`
    await put(db, ID, id)
  }
  return id
}

export async function setReportsOn(db: Database, on: boolean) {
  await put(db, ON, on ? 'yes' : 'no')
  // Nothing goes out any more, also not what was waiting.
  if (!on) fs.rmSync(outbox, { recursive: true, force: true })
  await tellBox(db)
}

// What TMS sends by itself. 'daily' is for a week, crashes too; then it's back to the choice before.
export const byItselfChoices = { off: 'Never', crashes: 'When TMS keeps crashing', daily: 'Every day for a week' } as const
export type ByItself = keyof typeof byItselfChoices

interface Daily {
  until: number
  // The last one sent; 0 before the first.
  last: number
  before: ByItself
}

async function daily(db: Database): Promise<Daily | null> {
  try {
    return JSON.parse((await get(db, DAILY)) ?? 'null')
  } catch {
    return null
  }
}

export async function reportsByItself(db: Database, now = Date.now()): Promise<{ choice: ByItself; until: number | null }> {
  let choice = ((await get(db, CHOICE)) ?? 'crashes') as ByItself
  if (choice !== 'daily') return { choice, until: null }
  let week = await daily(db)
  if (week && now < week.until) return { choice, until: week.until }
  return { choice: week?.before ?? 'crashes', until: null }
}

export async function setReportsByItself(db: Database, choice: ByItself, now = Date.now()) {
  let before = await reportsByItself(db, now)
  if (choice === 'daily' && before.choice !== 'daily') await put(db, DAILY, JSON.stringify({ until: now + 7 * DAY, last: 0, before: before.choice } satisfies Daily))
  await put(db, CHOICE, choice)
  await tellBox(db)
}

// Today's report of the week, when it's time. The last one is on the seventh day.
export async function dailyDue(db: Database, now = Date.now()): Promise<boolean> {
  if ((await reportsByItself(db, now)).choice !== 'daily') return false
  let week = await daily(db)
  if (!week || now - week.last < DAY) return false
  await put(db, DAILY, JSON.stringify({ ...week, last: now }))
  return true
}

async function tellBox(db: Database) {
  let on = await reportsOn(db)
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(folder, 'box.json'), JSON.stringify({ on, by_itself: (await reportsByItself(db)).choice !== 'off', id: on ? await reportId(db) : null, mailbox: MAILBOX }), { mode: 0o600 })
}

// --- What was sent ---

export async function sentReports(db: Database): Promise<SentReport[]> {
  try {
    return JSON.parse((await get(db, SENT)) ?? '[]')
  } catch {
    return []
  }
}

// One change at a time, so two reports don't overwrite each other's.
let writing: Promise<unknown> = Promise.resolve()
function remember(db: Database, code: string, change: Partial<SentReport>): Promise<void> {
  let next = writing.then(async () => {
    let all = await sentReports(db)
    let known = all.find((r) => r.code === code)
    if (known) Object.assign(known, change)
    else all.unshift({ code, at: Date.now(), what: 'Sent by itself', state: 'waiting', ...change })
    await put(db, SENT, JSON.stringify(all.slice(0, 20)))
  })
  writing = next.catch(() => {})
  return next
}

async function newCode(db: Database): Promise<string> {
  let used = new Set((await sentReports(db)).map((r) => r.code))
  for (;;) {
    let code = String(crypto.randomInt(1000, 10_000))
    if (!used.has(code)) return code
  }
}

// --- Making one ---

// The box's own logs (the TV app, updates, heat, Wi-Fi), when TMS runs on a box with box/tms-report.py.
async function boxLogs(): Promise<string | null> {
  let answer = path.join(folder, 'box.txt')
  if (!fs.existsSync(path.join(folder, 'box-here'))) return null
  fs.rmSync(answer, { force: true })
  fs.writeFileSync(path.join(folder, 'ask'), '')
  for (let i = 0; i < 60; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    if (fs.existsSync(answer)) {
      let text = fs.readFileSync(answer, 'utf8')
      fs.rmSync(answer, { force: true })
      return text
    }
  }
  return "The box didn't answer within 30 seconds."
}

async function failedJobs(db: Database) {
  let failed: { job: string; file: string; error: string | null }[] = []
  let names = new Map((await db.findMany(mediaFiles)).map((file) => [file.id, file]))
  let name = (id: string) => names.get(id)?.relative_path ?? id
  for (let file of names.values()) if (file.process_status === 'failed') failed.push({ job: 'prepare', file: file.relative_path, error: file.process_error })
  for (let copy of await db.findMany(smallVersions, { where: { status: 'failed' } })) failed.push({ job: '720p', file: name(copy.file_id), error: copy.error })
  for (let copy of await db.findMany(sdrVersions, { where: { status: 'failed' } })) failed.push({ job: 'sdr', file: name(copy.file_id), error: copy.error })
  for (let copy of await db.findMany(extraVersions, { where: { status: 'failed' } })) failed.push({ job: copyVersions.find((v) => v === copy.version) ?? '', file: name(copy.file_id), error: copy.error })
  return failed.slice(0, 100)
}

// Every part on its own: one that fails is said, and the rest still goes.
async function part(make: () => unknown): Promise<unknown> {
  try {
    return await make()
  } catch (error) {
    return `Couldn't be read: ${(error as Error).message}`
  }
}

export interface ReportInput {
  what: string
  note?: string
  // From the page it was sent from: the device, the page, and the app's own log.
  device?: { id: string | null; browser: string; page: string; app: string }
  appLog?: string
}

export async function collectReport(db: Database, code: string, input: ReportInput): Promise<Record<string, string>> {
  let stored = await db.findMany(settings)
  let secrets = stored.filter((row) => /secret|_key$|token|^igdb_client_id$|^report_id$/.test(row.key)).map((row) => row.value)
  let about = {
    code,
    what: input.what,
    note: input.note ?? '',
    at: new Date().toISOString(),
    device: input.device ?? null,
    server: await part(() => loadServerInfo(db)),
    system: {
      platform: `${os.type()} ${os.release()} ${os.arch()}`,
      node: process.version,
      cpu: `${os.cpus()[0]?.model ?? ''} x${os.cpus().length}`,
      load: os.loadavg(),
      memory: { free: os.freemem(), total: os.totalmem(), tms: process.memoryUsage().rss },
      upSeconds: { system: Math.round(os.uptime()), tms: Math.round(process.uptime()) },
      timeZone: process.env.TZ ?? '',
    },
    warnings: await part(() => findWarnings(db)),
    drives: await part(async () => [
      { name: "TMS's data", path: dataDir, ...driveOf(dataDir) },
      ...(await db.findMany(libraries)).map((library) => ({ name: library.name, path: library.root_path, ...driveOf(library.root_path) })),
    ]),
    failedJobs: await part(() => failedJobs(db)),
    devices: await part(async () => (await listDevices(db)).map((d) => ({ ...d, last_seen: new Date(d.last_seen).toISOString() }))),
  }
  let files: Record<string, string> = { 'about.json': JSON.stringify(about, null, 2), 'tms.log': recentLog(LOG_BYTES) }
  if (input.appLog) files['app.log'] = input.appLog.slice(-LOG_BYTES)
  let box = await part(boxLogs)
  if (typeof box === 'string') files['box.log'] = box.slice(-LOG_BYTES * 2)
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [name, redact(text, secrets)]))
}

// Locked, and small enough for the mailbox: the oldest lines go first.
export function sealSmallEnough(files: Record<string, string>, most = MOST_BYTES): Buffer {
  for (;;) {
    let sealed = sealReport(files)
    if (sealed.length <= most) return sealed
    files = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, name.endsWith('.log') ? text.slice(-Math.floor(text.length / 2)) : text]))
    if (Object.entries(files).every(([name, text]) => !name.endsWith('.log') || text.length < 1000)) return sealReport(files)
  }
}

// Starts a report and answers with its code; it's collected and sent in the background.
export async function startReport(db: Database, input: ReportInput): Promise<string> {
  let code = await newCode(db)
  await remember(db, code, { what: input.what, state: 'making' })
  void (async () => {
    try {
      let sealed = sealSmallEnough(await collectReport(db, code, input))
      fs.mkdirSync(outbox, { recursive: true, mode: 0o700 })
      fs.writeFileSync(path.join(outbox, `${code}.part`), sealed)
      fs.renameSync(path.join(outbox, `${code}.part`), path.join(outbox, `${code}.tmsr`))
      await remember(db, code, { state: 'waiting' })
      await sendOutbox(db)
    } catch (error) {
      console.error('Making a report failed:', error)
      await remember(db, code, { state: 'failed' })
    }
  })()
  return code
}

// --- Sending ---

let sending: Promise<void> | null = null
// How often each waiting report was tried, since TMS started.
const tried = new Map<string, { count: number; next: number }>()

export function retryAfter(triesBefore: number): number {
  return Math.min(DAY, FIRST_WAIT * 2 ** triesBefore)
}

export function sendOutbox(db: Database): Promise<void> {
  sending ??= sendAll(db).finally(() => (sending = null))
  return sending
}

async function sendAll(db: Database) {
  if (!(await reportsOn(db))) return
  let age = (name: string) => Date.now() - fs.statSync(path.join(outbox, name)).mtimeMs
  // The newest first; what's too much is dropped.
  let names = fs.existsSync(outbox) ? fs.readdirSync(outbox).filter((name) => /^\d{4}\.tmsr$/.test(name)).sort((a, b) => age(a) - age(b)) : []
  for (let name of names.slice(MOST_WAITING)) {
    fs.rmSync(path.join(outbox, name), { force: true })
    await remember(db, name.slice(0, 4), { state: 'failed' })
  }
  let sentOne = false
  for (let name of names.slice(0, MOST_WAITING)) {
    let file = path.join(outbox, name)
    let code = name.slice(0, 4)
    let tries = tried.get(code) ?? { count: 0, next: 0 }
    // Once one got through, the others can too.
    if (Date.now() < tries.next && !sentOne) continue
    let state: ReportState = 'waiting'
    try {
      let response = await fetch(MAILBOX, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-TMS-Report-Id': await reportId(db), 'X-TMS-Report-Code': code },
        body: fs.readFileSync(file),
        signal: AbortSignal.timeout(120_000),
      })
      if (response.ok) state = 'sent'
      else if (response.status === 403) state = 'refused'
      else if (response.status === 429) state = 'later'
      else console.warn(`Sending report ${code}: the mailbox answered ${response.status}`)
    } catch (error) {
      console.warn(`Sending report ${code}: ${(error as Error).message}`)
    }
    if (state === 'sent') sentOne = true
    let over = state !== 'sent' && age(name) > KEEP_TRYING
    if (over) state = 'failed'
    if (state === 'sent' || over) {
      fs.rmSync(file, { force: true })
      tried.delete(code)
    } else tried.set(code, { count: tries.count + 1, next: Date.now() + retryAfter(tries.count) })
    await remember(db, code, { state })
  }
}

// --- By itself ---

async function automatic(db: Database, what: string) {
  if (!(await reportsOn(db)) || (await reportsByItself(db)).choice === 'off') return
  if (Date.now() - Number((await get(db, AUTOMATIC)) ?? 0) < DAY) return
  await put(db, AUTOMATIC, String(Date.now()))
  await startReport(db, { what })
}

// Whether TMS keeps stopping: the starts in the past hour that came after a stop nobody asked for.
export function keepsStopping(starts: { at: number; clean: boolean }[], now: number): boolean {
  return starts.slice(0, -1).filter((start) => !start.clean && now - start.at < 3600_000).length >= 3
}

const STARTS = path.join(folder, 'starts.json')

function readStarts(): { at: number; clean: boolean }[] {
  try {
    return JSON.parse(fs.readFileSync(STARTS, 'utf8'))
  } catch {
    return []
  }
}

// TMS stops because it was asked to.
export function stoppedCleanly() {
  let starts = readStarts()
  if (starts.length === 0) return
  starts[starts.length - 1].clean = true
  fs.writeFileSync(STARTS, JSON.stringify(starts))
}

export async function startReportWorker(db: Database) {
  await tellBox(db)
  let starts = [...readStarts(), { at: Date.now(), clean: false }].slice(-20)
  fs.writeFileSync(STARTS, JSON.stringify(starts))
  if (keepsStopping(starts, Date.now())) await automatic(db, 'TMS keeps stopping')
  // The ones that were being collected when TMS stopped.
  for (let report of await sentReports(db)) if (report.state === 'making') await remember(db, report.code, { state: 'failed' })

  let run = async () => {
    let wanted = path.join(folder, 'wanted')
    if (fs.existsSync(wanted)) {
      let what = fs.readFileSync(wanted, 'utf8').trim().slice(0, 100)
      fs.rmSync(wanted, { force: true })
      await automatic(db, what || 'The box asked for a report')
    }
    if ((await reportsOn(db)) && (await dailyDue(db))) await startReport(db, { what: 'The daily report' })
    await sendOutbox(db)
  }
  setInterval(() => void run().catch((error) => console.error('Sending reports failed:', error)), 5 * 60_000)
  setTimeout(() => void run().catch((error) => console.error('Sending reports failed:', error)), 30_000)
}
