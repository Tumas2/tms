import * as fs from 'node:fs'
import * as path from 'node:path'
import { format } from 'node:util'

import { dataDir } from '../data/db.ts'

// TMS's own log, in its data folder, kept forever: what it
// prints (messages, warnings, errors), and requests that failed (status 500 and up) or were slow (3 s or more).
// Before, these only went to the container's output, which every update replaced. <data>/logs/tms.log, appended to.

const LOG_DIR = path.join(dataDir, 'logs')
const LOG_FILE = path.join(LOG_DIR, 'tms.log')
const SLOW_MS = 3000

let stream: fs.WriteStream | null = null

function write(level: string, text: string) {
  stream?.write(`${new Date().toISOString()} ${level} ${text}\n`)
}

// Mirrors console.log, console.warn and console.error into the log file (they still print as before).
export function startServerLog() {
  if (stream) return
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    stream = fs.createWriteStream(LOG_FILE, { flags: 'a' })
    stream.on('error', () => (stream = null))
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
