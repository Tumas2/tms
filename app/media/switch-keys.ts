import * as fs from 'node:fs'
import * as path from 'node:path'

import { dataDir } from '../data/db.ts'

// The owner's Switch keys: Switch games need them, and TMS never comes with them, so
// whoever runs TMS adds the ones from their own Switch in Manage › Libraries. Kept in <data>/switch/,
// and handed to the TMS box when it starts a Switch game.

export const switchKeysDir = path.join(dataDir, 'switch')
export const SWITCH_KEY_FILES = ['prod.keys', 'title.keys'] as const
export type SwitchKeyFile = (typeof SWITCH_KEY_FILES)[number]

export function isSwitchKeyFile(name: string): name is SwitchKeyFile {
  return (SWITCH_KEY_FILES as readonly string[]).includes(name)
}

// The files added so far, with when.
export function switchKeys(): { name: SwitchKeyFile; addedAt: number }[] {
  return SWITCH_KEY_FILES.flatMap((name) => {
    try {
      return [{ name, addedAt: fs.statSync(path.join(switchKeysDir, name)).mtimeMs }]
    } catch {
      return []
    }
  })
}

export function readSwitchKey(name: SwitchKeyFile): Buffer | null {
  try {
    return fs.readFileSync(path.join(switchKeysDir, name))
  } catch {
    return null
  }
}

// A keys file is lines of "name = hex". Null when it looks right, else what's wrong.
export function checkSwitchKey(text: string): string | null {
  let lines = text.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith(';'))
  if (lines.length === 0) return 'The file is empty.'
  if (!lines.every((line) => /^\s*[\w-]+\s*=\s*[0-9a-fA-F]+\s*$/.test(line))) return "That doesn't look like a keys file (lines of name = key)."
  return null
}

export function saveSwitchKey(name: SwitchKeyFile, data: Buffer) {
  fs.mkdirSync(switchKeysDir, { recursive: true, mode: 0o700 })
  let file = path.join(switchKeysDir, name)
  fs.writeFileSync(`${file}.tmp`, data, { mode: 0o600 })
  fs.renameSync(`${file}.tmp`, file)
}

export function removeSwitchKeys() {
  for (let name of SWITCH_KEY_FILES) fs.rmSync(path.join(switchKeysDir, name), { force: true })
}
