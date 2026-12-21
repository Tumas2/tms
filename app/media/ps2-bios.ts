import * as fs from 'node:fs'
import * as path from 'node:path'

import { dataDir } from '../data/db.ts'

// The owner's PlayStation 2 BIOS: PS2 games need one dumped from a PS2, and TMS never
// comes with it, so whoever runs TMS adds theirs in Manage › Libraries. Kept in <data>/ps2-bios/, and
// handed to a TMS app when it starts a PS2 game (into the emulator's system/pcsx2/bios/).

export const ps2BiosDir = path.join(dataDir, 'ps2-bios')

// A dump: the BIOS itself (4 MB, .bin or .rom0), and maybe the console's other chips (.rom1, .rom2,
// .erom) and settings (.nvm, .mec), all named after the console, e.g. SCPH-70012.bin.
const NAME = /^[\w .()+-]{1,80}\.(bin|rom0|rom1|rom2|erom|nvm|mec)$/i
export const BIOS_SIZE = 4 * 1024 * 1024
const MAX_SIZE = 8 * 1024 * 1024

export function isPs2BiosName(name: string): boolean {
  return NAME.test(name) && !name.startsWith('.')
}

// The files added, with their size and when.
export function ps2Bios(): { name: string; size: number; addedAt: number }[] {
  try {
    return fs
      .readdirSync(ps2BiosDir)
      .filter(isPs2BiosName)
      .map((name) => {
        let stat = fs.statSync(path.join(ps2BiosDir, name))
        return { name, size: stat.size, addedAt: stat.mtimeMs }
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

// Whether a BIOS itself is there (not only the extra files).
export function hasPs2Bios(): boolean {
  return ps2Bios().some((file) => file.size === BIOS_SIZE)
}

export function readPs2Bios(name: string): Buffer | null {
  if (!isPs2BiosName(name)) return null
  try {
    return fs.readFileSync(path.join(ps2BiosDir, name))
  } catch {
    return null
  }
}

// Null when the files look right, else what's wrong.
export function checkPs2Bios(files: { name: string; size: number }[]): string | null {
  if (files.length === 0) return 'Choose the BIOS file (a .bin of 4 MB), and its other files if you have them.'
  for (let file of files) {
    if (!isPs2BiosName(file.name)) return `${file.name}: a BIOS dump's files end in .bin, .rom0, .rom1, .rom2, .erom, .nvm or .mec.`
    if (file.size > MAX_SIZE) return `${file.name} is too big for a BIOS file.`
  }
  if (!files.some((file) => file.size === BIOS_SIZE) && !hasPs2Bios()) return 'The BIOS itself is a 4 MB file (.bin or .rom0): add that one too.'
  return null
}

export function savePs2Bios(name: string, data: Buffer) {
  if (!isPs2BiosName(name)) throw new Error('Bad BIOS file name')
  fs.mkdirSync(ps2BiosDir, { recursive: true, mode: 0o700 })
  let file = path.join(ps2BiosDir, name)
  fs.writeFileSync(`${file}.tmp`, data, { mode: 0o600 })
  fs.renameSync(`${file}.tmp`, file)
}

export function removePs2Bios() {
  for (let file of ps2Bios()) fs.rmSync(path.join(ps2BiosDir, file.name), { force: true })
}
