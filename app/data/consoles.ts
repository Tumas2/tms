// The consoles games can be from: names, how files are recognised, IGDB's
// platform ids, and the icon in public/consoles/ (RetroArch's, CC BY 4.0, see its README).

export interface Console {
  id: string
  name: string
  // On a cover's badge.
  short: string
  // ROM file extensions (lower case, with the dot). Releases (PC, Switch) are folders.
  extensions: string[]
  // IGDB's platform ids, to look games up on the right console.
  igdb: number[]
  // A ROM console (PC and Switch games are releases: installed or streamed).
  rom: boolean
  // Games come on discs: .cue, .chd, .iso… (DISC_FILES) are games too.
  disc?: boolean
  // Folder names that mean this console, lower case letters and digits ("playstation", "psx").
  folders?: string[]
}

// EmulatorJS's core for a console, when it plays in TMS (in the browser).
const BROWSER_CORES: Record<string, string> = {
  gb: 'gb',
  gbc: 'gb',
  gba: 'gba',
  nds: 'nds',
  nes: 'nes',
  snes: 'snes',
  n64: 'n64',
  mastersystem: 'segaMS',
  megadrive: 'segaMD',
  gamegear: 'segaGG',
  ps1: 'psx',
}

export function browserCore(consoleId: string): string | null {
  return BROWSER_CORES[consoleId] ?? null
}

// Consoles that play only on the TMS box, natively: Switch games in Eden.
const BOX_ONLY_CORES: Record<string, string> = {
  switch: 'switch',
}

// Consoles with no browser emulator that play in the TMS apps (phone, computer, TV box), each app
// saying whether it can (canPlay): PlayStation 2, too heavy for a browser.
const APP_ONLY_CORES: Record<string, string> = {
  ps2: 'ps2',
}

// How a console's games play: in the browser (and the apps), only in the apps (appOnly), or only on
// the box (boxOnly: no save states, nor downloads to a phone). Null: not yet.
export function playCore(consoleId: string): { core: string; boxOnly: boolean; appOnly: boolean } | null {
  let browser = browserCore(consoleId)
  if (browser) return { core: browser, boxOnly: false, appOnly: false }
  let app = APP_ONLY_CORES[consoleId]
  if (app) return { core: app, boxOnly: false, appOnly: true }
  let box = BOX_ONLY_CORES[consoleId]
  return box ? { core: box, boxOnly: true, appOnly: true } : null
}

export const CONSOLES: Console[] = [
  { id: 'gb', name: 'Game Boy', short: 'Game Boy', extensions: ['.gb'], igdb: [33], rom: true, folders: ['gameboy', 'nintendogameboy'] },
  { id: 'gbc', name: 'Game Boy Color', short: 'GBC', extensions: ['.gbc'], igdb: [22], rom: true, folders: ['gameboycolor', 'gameboycolour'] },
  { id: 'gba', name: 'Game Boy Advance', short: 'GBA', extensions: ['.gba'], igdb: [24], rom: true, folders: ['gameboyadvance'] },
  { id: 'nds', name: 'Nintendo DS', short: 'DS', extensions: ['.nds'], igdb: [20], rom: true, folders: ['ds', 'nintendods'] },
  { id: '3ds', name: 'Nintendo 3DS', short: '3DS', extensions: ['.3ds', '.cia'], igdb: [37], rom: true, folders: ['n3ds', 'nintendo3ds'] },
  { id: 'nes', name: 'NES', short: 'NES', extensions: ['.nes'], igdb: [18], rom: true, folders: ['famicom', 'nintendoentertainmentsystem'] },
  { id: 'snes', name: 'Super Nintendo', short: 'SNES', extensions: ['.sfc', '.smc'], igdb: [19], rom: true, folders: ['supernintendo', 'superfamicom', 'sfc'] },
  { id: 'n64', name: 'Nintendo 64', short: 'N64', extensions: ['.z64', '.n64', '.v64'], igdb: [4], rom: true, folders: ['nintendo64'] },
  { id: 'gamecube', name: 'GameCube', short: 'GameCube', extensions: ['.rvz', '.gcm'], igdb: [21], rom: true, disc: true, folders: ['gc', 'ngc', 'nintendogamecube'] },
  { id: 'wii', name: 'Wii', short: 'Wii', extensions: ['.wbfs'], igdb: [5], rom: true, disc: true, folders: ['nintendowii'] },
  { id: 'switch', name: 'Nintendo Switch', short: 'Switch', extensions: ['.nsp', '.xci'], igdb: [130], rom: false, folders: ['nsw', 'ns', 'nintendoswitch'] },
  { id: 'mastersystem', name: 'Master System', short: 'Master System', extensions: ['.sms'], igdb: [64], rom: true, folders: ['sms', 'segamastersystem'] },
  { id: 'megadrive', name: 'Mega Drive', short: 'Mega Drive', extensions: ['.md', '.gen', '.smd'], igdb: [29], rom: true, folders: ['md', 'genesis', 'segagenesis', 'segamegadrive'] },
  { id: 'gamegear', name: 'Game Gear', short: 'Game Gear', extensions: ['.gg'], igdb: [35], rom: true, folders: ['gg', 'segagamegear'] },
  { id: 'saturn', name: 'Saturn', short: 'Saturn', extensions: [], igdb: [32], rom: true, disc: true, folders: ['segasaturn'] },
  { id: 'dreamcast', name: 'Dreamcast', short: 'Dreamcast', extensions: ['.cdi', '.gdi'], igdb: [23], rom: true, disc: true, folders: ['dc', 'segadreamcast'] },
  { id: 'ps1', name: 'PlayStation', short: 'PS1', extensions: [], igdb: [7], rom: true, disc: true, folders: ['psx', 'playstation', 'playstation1', 'sonyplaystation'] },
  { id: 'ps2', name: 'PlayStation 2', short: 'PS2', extensions: [], igdb: [8], rom: true, disc: true, folders: ['playstation2', 'sonyplaystation2'] },
  { id: 'psp', name: 'PSP', short: 'PSP', extensions: ['.cso'], igdb: [38], rom: true, disc: true, folders: ['playstationportable'] },
  { id: 'pc', name: 'PC', short: 'PC', extensions: [], igdb: [6], rom: false, folders: ['windows', 'computer'] },
]

const BY_ID = new Map(CONSOLES.map((console) => [console.id, console]))

export function consoleById(id: string): Console {
  return BY_ID.get(id) ?? { id, name: id, short: id, extensions: [], igdb: [], rom: false }
}

// The console a ROM file is for, by its extension.
export function consoleForExtension(extension: string): Console | null {
  let ext = extension.toLowerCase()
  return CONSOLES.find((console) => console.extensions.includes(ext)) ?? null
}

// Packed games: any of these in a console's folder is a game for it (EmulatorJS and the box unpack them).
export const ARCHIVES = ['.zip', '.7z', '.rar']
// Disc images, for consoles with discs. A .bin or .img next to a .cue is part of that game.
export const DISC_FILES = ['.cue', '.chd', '.pbp', '.iso', '.bin', '.img', '.cdi', '.gdi', '.cso', '.rvz', '.wbfs', '.gcm', '.m3u']

// The console a folder's name suggests ("ps1", "Nintendo 64", "GBA"), or null.
export function consoleForFolder(name: string): Console | null {
  let key = name
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '')
  if (!key) return null
  return CONSOLES.find((console) => console.id === key || console.short.toLowerCase().replace(/[^a-z0-9]/g, '') === key || console.name.toLowerCase().replace(/[^a-z0-9]/g, '') === key || console.folders?.includes(key)) ?? null
}

// Whether a file in a console's folder is a game. `names`: the files next to it.
export function isGameFile(console: Console, name: string, names: string[]): boolean {
  let extension = name.match(/\.[^.]+$/)?.[0].toLowerCase() ?? ''
  if (console.extensions.includes(extension)) return true
  if (!console.rom) return false
  // Only the first part of a split RAR.
  if (extension === '.rar') return Number(name.match(/\.part0*(\d+)\.rar$/i)?.[1] ?? 1) === 1
  if (ARCHIVES.includes(extension)) return true
  if (!console.disc || !DISC_FILES.includes(extension)) return false
  // A .cue's tracks, and the discs a .m3u lists, aren't games of their own.
  let stem = (file: string) => file.replace(/\.[^.]+$/, '').toLowerCase()
  if (['.bin', '.img'].includes(extension) && names.some((other) => /\.cue$/i.test(other) && stem(name).startsWith(stem(other)))) return false
  if (extension !== '.m3u' && names.some((other) => /\.m3u$/i.test(other))) return false
  return true
}

// The icon's address (public/consoles/<id>.svg).
export function consoleIcon(id: string): string {
  return `/consoles/${id}.svg`
}
