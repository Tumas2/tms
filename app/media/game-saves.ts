import * as fs from 'node:fs'
import * as path from 'node:path'

import { dataDir } from '../data/db.ts'
import { isDeviceId } from '../data/devices.ts'

// Game saves on the server, per TMS user and game file: the game's own save
// ("save", what a cartridge keeps; one per user, on every device) and save states (whole moments):
// 8 slots per device ("state-1" … "state-8"), each device's own. Kept as files in <data>/game-saves/<user>/<file>/save and
// <data>/game-saves/<user>/<file>/devices/<device>/state-<n>, each with a small .json beside it
// (when, on which kind of device, by which emulator) and, for states, a picture of the moment
// (.jpg); included in backups. A different version of a game (another region) has its own saves.

export const gameSavesDir = path.join(dataDir, 'game-saves')
// Big enough for any console here: N64 and DS states are a few MB (17 MB unpacked for N64).
export const MAX_SAVE_BYTES = 64 * 1024 * 1024

export type SaveKind = 'save' | `state-${number}`
export const STATE_SLOTS = 8
export const STATE_KINDS: SaveKind[] = Array.from({ length: STATE_SLOTS }, (_, i) => `state-${i + 1}` as SaveKind)
// Pictures of the moment: a small JPEG.
export const MAX_PICTURE_BYTES = 2 * 1024 * 1024

export interface SaveInfo {
  updatedAt: number
  // "tv", "phone" or "computer".
  device: string
  size: number
  // The file it was played from, when it's kept under another (a disc of a game on several discs).
  fileId?: string
  // States: what made it ("browser:psx", "box:pcsx_rearmed", "phone:pcsx_rearmed"). A state loads
  // only in the emulator that made it.
  emulator?: string
  // States: whether there's a picture of the moment.
  picture?: boolean
}

export function isSaveKind(value: string): value is SaveKind {
  return value === 'save' || /^state-[1-8]$/.test(value)
}

export function isStateKind(kind: SaveKind): boolean {
  return kind !== 'save'
}

// Ids are ULIDs; anything else never becomes a path.
function safe(id: string): boolean {
  return /^[0-9A-Za-z]{10,40}$/.test(id)
}

// A save's file: states need the device they belong to.
function savePath(userId: string, fileId: string, kind: SaveKind, deviceId: string | null = null): string | null {
  if (!safe(userId) || !safe(fileId)) return null
  if (!isStateKind(kind)) return path.join(gameSavesDir, userId, fileId, kind)
  if (!isDeviceId(deviceId)) return null
  return path.join(gameSavesDir, userId, fileId, 'devices', deviceId, kind)
}

export function readSave(userId: string, fileId: string, kind: SaveKind, deviceId: string | null = null): Uint8Array | null {
  let file = savePath(userId, fileId, kind, deviceId)
  if (!file || !fs.existsSync(file)) return null
  return new Uint8Array(fs.readFileSync(file))
}

export interface SaveWrite {
  // "tv", "phone" or "computer".
  device: string
  // States: the device whose slot it is.
  deviceId?: string | null
  // The disc played, when the save is kept under another (see SaveInfo.fileId).
  playedFile?: string
  emulator?: string
}

export function writeSave(userId: string, fileId: string, kind: SaveKind, data: Uint8Array, write: SaveWrite) {
  let file = savePath(userId, fileId, kind, write.deviceId ?? null)
  if (!file) throw new Error('Bad save address')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  // Written next to it first, so a cut-off upload never replaces a good save.
  fs.writeFileSync(`${file}.tmp`, data)
  fs.renameSync(`${file}.tmp`, file)
  // A new state's old picture would show the wrong moment: it goes until the new one comes.
  if (isStateKind(kind)) fs.rmSync(`${file}.jpg`, { force: true })
  let info: SaveInfo = { updatedAt: Date.now(), device: ['tv', 'phone', 'computer'].includes(write.device) ? write.device : 'computer', size: data.length }
  if (write.playedFile && write.playedFile !== fileId) info.fileId = write.playedFile
  if (write.emulator && /^[\w.:-]{1,80}$/.test(write.emulator)) info.emulator = write.emulator
  fs.writeFileSync(`${file}.json`, JSON.stringify(info))
}

// A state's picture of the moment (JPEG), saved after the state itself.
export function writePicture(userId: string, fileId: string, kind: SaveKind, deviceId: string | null, data: Uint8Array): boolean {
  let file = savePath(userId, fileId, kind, deviceId)
  let info = file && isStateKind(kind) ? saveInfo(userId, fileId, kind, deviceId) : null
  if (!file || !info) return false
  fs.writeFileSync(`${file}.jpg.tmp`, data)
  fs.renameSync(`${file}.jpg.tmp`, `${file}.jpg`)
  fs.writeFileSync(`${file}.json`, JSON.stringify({ ...info, picture: true }))
  return true
}

export function readPicture(userId: string, fileId: string, kind: SaveKind, deviceId: string | null): Uint8Array | null {
  let file = savePath(userId, fileId, kind, deviceId)
  if (!file || !fs.existsSync(`${file}.jpg`)) return null
  return new Uint8Array(fs.readFileSync(`${file}.jpg`))
}

export function saveInfo(userId: string, fileId: string, kind: SaveKind, deviceId: string | null = null): SaveInfo | null {
  let file = savePath(userId, fileId, kind, deviceId)
  if (!file) return null
  try {
    return JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as SaveInfo
  } catch {
    return null
  }
}

// A game file's save states per device (the devices that have any): slots 1–8 each with its info or null.
export function listStates(userId: string, fileId: string): { deviceId: string; slots: { kind: SaveKind; info: SaveInfo | null }[] }[] {
  if (!safe(userId) || !safe(fileId)) return []
  let dir = path.join(gameSavesDir, userId, fileId, 'devices')
  let ids: string[] = []
  try {
    ids = fs.readdirSync(dir).filter(isDeviceId)
  } catch {
    return []
  }
  return ids
    .map((deviceId) => ({ deviceId, slots: STATE_KINDS.map((kind) => ({ kind, info: saveInfo(userId, fileId, kind, deviceId) })) }))
    .filter((device) => device.slots.some((slot) => slot.info))
}

// What a device keeps on TMS: its save states (for Manage › Devices), across every user and game.
function deviceFolders(deviceId: string): string[] {
  if (!isDeviceId(deviceId) || !fs.existsSync(gameSavesDir)) return []
  let found: string[] = []
  for (let user of fs.readdirSync(gameSavesDir)) {
    let userDir = path.join(gameSavesDir, user)
    if (!fs.statSync(userDir).isDirectory()) continue
    for (let file of fs.readdirSync(userDir)) {
      let folder = path.join(userDir, file, 'devices', deviceId)
      if (fs.existsSync(folder)) found.push(folder)
    }
  }
  return found
}

export function deviceStates(deviceId: string): { count: number; bytes: number } {
  let count = 0
  let bytes = 0
  for (let folder of deviceFolders(deviceId)) {
    for (let name of fs.readdirSync(folder)) {
      let size = fs.statSync(path.join(folder, name)).size
      bytes += size
      if (isSaveKind(name)) count++
    }
  }
  return { count, bytes }
}

export function deleteDeviceStates(deviceId: string) {
  for (let folder of deviceFolders(deviceId)) fs.rmSync(folder, { recursive: true, force: true })
}

// A user's game files with saves, newest first, with their newest save: for "Continue playing".
export function listUserSaves(userId: string): { fileId: string; latest: SaveInfo }[] {
  if (!safe(userId)) return []
  let dir = path.join(gameSavesDir, userId)
  if (!fs.existsSync(dir)) return []
  let result: { fileId: string; latest: SaveInfo }[] = []
  for (let fileId of fs.readdirSync(dir)) {
    let infos = fs
      .readdirSync(path.join(dir, fileId))
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(dir, fileId, name), 'utf8')) as SaveInfo
        } catch {
          return null
        }
      })
      .filter((info): info is SaveInfo => info !== null)
    let latest = infos.sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (latest) result.push({ fileId, latest })
  }
  return result.sort((a, b) => b.latest.updatedAt - a.latest.updatedAt)
}

export function deviceLabel(device: string): string {
  return device === 'tv' ? 'on the TV' : device === 'phone' ? 'on the phone' : 'on a computer'
}

export function ago(time: number, now = Date.now()): string {
  let minutes = Math.round((now - time) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  let hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  let days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

// "Is this one of your devices?": a device that lost its id picks its old self, and the old one's
// save states move to its new id (merged slot by slot; a newer state already there stays).
export function moveDeviceStates(fromId: string, toId: string) {
  if (!isDeviceId(toId)) return
  for (let folder of deviceFolders(fromId)) {
    let target = path.join(path.dirname(folder), toId)
    if (!fs.existsSync(target)) {
      fs.renameSync(folder, target)
      continue
    }
    for (let name of fs.readdirSync(folder)) {
      if (!fs.existsSync(path.join(target, name))) fs.renameSync(path.join(folder, name), path.join(target, name))
    }
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
