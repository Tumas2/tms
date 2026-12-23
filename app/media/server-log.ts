import * as fs from 'node:fs'
import * as path from 'node:path'
import { format } from 'node:util'

import { dataDir } from '../data/db.ts'

// TMS's own log, in its data folder: what it
// prints (messages, warnings, errors), and requests that failed (status 500 and up) or were slow (3 s or more).
// Before, these only went to the container's output, which every update replaced. <data>/logs/tms.log, appended to; when
// it's big it becomes tms.old.log, in place of the one before, so the two never take more than about 20 MB.

const LOG_DIR = path.join(dataDir, 'logs')
const LOG_FILE = path.join(LOG_DIR, 'tms.log')
const OLD_FILE = path.join(LOG_DIR, 'tms.old.log')
const MOST_BYTES = 10_000_000
const SLOW_MS = 3000

let stream: fs.WriteStream | null = null
let size = 0

function open() {
  size = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0
  let opened = fs.createWriteStream(LOG_FILE, { flags: 'a' })
  opened.on('error', () => {
    if (stream === opened) stream = null
  })
  stream = opened
}

function write(level: string, text: string) {
  if (!stream) return
  let line = `${new Date().toISOString()} ${level} ${text}\n`
  size += Buffer.byteLength(line)
  if (size > MOST_BYTES) {
    // What the old stream still has to write follows the file to its new name.
    try {
      stream.end()
      fs.renameSync(LOG_FILE, OLD_FILE)
      open()
      size += Buffer.byteLength(line)
    } catch {
      stream = null
      return
    }
  }
  stream.write(line)
}

function tail(file: string, bytes: number): string {
  let handle: number
  try {
    handle = fs.openSync(file, 'r')
  } catch {
    return ''
  }
  try {
    let end = fs.fstatSync(handle).size
    let start = Math.max(0, end - bytes)
    let buffer = Buffer.alloc(end - start)
    let read = fs.readSync(handle, buffer, 0, buffer.length, start)
    return buffer.subarray(0, read).toString('utf8')
  } finally {
    fs.closeSync(handle)
  }
}

// The end of the log, for a report about a problem.
export function recentLog(bytes: number): string {
  let now = tail(LOG_FILE, bytes)
  return now.length < bytes ? tail(OLD_FILE, bytes - now.length) + now : now
}

// Mirrors console.log, console.warn and console.error into the log file (they still print as before).
export function startServerLog() {
  if (stream) return
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    open()
  } catch {
    return
  }
  for (let [name, level] of [['log', 'info'], ['warn', 'warn'], ['error', 'error']] as const) {
    let original = console[name].bind(console)
    console[name] = (...args: unknown[]) => {
      original(...args)
      write(level, format(...args))
    }
  }
  write('info', 'TMS started')
  // What stops TMS, written at once: the stream wouldn't get to it.
  process.on('uncaughtExceptionMonitor', (error, origin) => {
    try {
      fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} error TMS stopped (${origin}): ${error?.stack ?? error}\n`)
    } catch {}
  })
}

// Wraps the router's fetch: failed and slow requests go in the log.
export function loggedFetch(fetch: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    let started = Date.now()
    let url = new URL(request.url)
    try {
      let response = await fetch(request)
      let took = Date.now() - started
      if (response.status >= 500 || took >= SLOW_MS) write(response.status >= 500 ? 'error' : 'slow', `${request.method} ${url.pathname}${url.search} ${response.status} ${took} ms`)
      return response
    } catch (error) {
      write('error', `${request.method} ${url.pathname}${url.search} failed after ${Date.now() - started} ms: ${(error as Error).stack ?? error}`)
      throw error
    }
  }
}

// An error in a page (app/ui/public/page-errors.ts). At most 60 a minute from all pages together.
let pageErrors = { minute: 0, count: 0 }
export function logPageError(body: unknown, browser: string) {
  let error = body as { message?: unknown; stack?: unknown; page?: unknown; app?: unknown } | null
  if (typeof error?.message !== 'string') return
  let minute = Math.floor(Date.now() / 60_000)
  if (pageErrors.minute !== minute) pageErrors = { minute, count: 0 }
  if (++pageErrors.count > 60) return
  let text = (value: unknown, most: number) => (typeof value === 'string' ? value.slice(0, most) : '')
  write('page', `${text(error.page, 300)}: ${text(error.message, 500)} [app ${text(error.app, 40) || 'none'}; ${browser.slice(0, 200)}]\n${text(error.stack, 3000)}`.trimEnd())
}
