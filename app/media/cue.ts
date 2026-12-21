import * as fs from 'node:fs/promises'
import * as path from 'node:path'

export interface Chapter {
  start: number
  title: string
}

// Reads chapters for one audio file from a .cue sheet in the same folder: one with the same base name,
// or one whose FILE line names the audio file. Returns null when there's none.
export async function readCueChapters(audioFile: string): Promise<Chapter[] | null> {
  let dir = path.dirname(audioFile)
  let base = path.basename(audioFile)
  let names: string[]
  try {
    names = (await fs.readdir(dir)).filter((name) => name.toLowerCase().endsWith('.cue'))
  } catch {
    return null
  }
  let sameName = names.find((name) => path.parse(name).name === path.parse(base).name)
  for (let name of sameName ? [sameName, ...names.filter((n) => n !== sameName)] : names) {
    let text = await fs.readFile(path.join(dir, name), 'utf8').catch(() => '')
    let chapters = parseCue(text, base, name === sameName)
    if (chapters) return chapters
  }
  return null
}

// Only the tracks under the FILE entry for this audio file (or all of them, for a same-named sheet with one FILE).
export function parseCue(text: string, audioName: string, sameName = false): Chapter[] | null {
  let files: { name: string; tracks: { title: string; time: number[] | null }[] }[] = []
  let track: { title: string; time: number[] | null } | null = null
  for (let raw of text.split(/\r?\n/)) {
    let line = raw.trim()
    let file = line.match(/^FILE\s+"?(.+?)"?\s+\w+$/i)
    if (file) {
      files.push({ name: file[1], tracks: [] })
      continue
    }
    if (/^TRACK\s+\d+/i.test(line) && files.length) {
      track = { title: '', time: null }
      files[files.length - 1].tracks.push(track)
      continue
    }
    let title = line.match(/^TITLE\s+"?(.*?)"?$/i)
    if (title && track) track.title = title[1]
    let index = line.match(/^INDEX\s+01\s+(\d+):(\d+):(\d+)$/i)
    if (index && track) track.time = index.slice(1).map(Number)
  }

  let entry = files.find((f) => path.basename(f.name) === audioName) ?? (sameName && files.length === 1 ? files[0] : null)
  if (!entry || entry.tracks.length === 0) return null
  // The last field should be frames (1/75 s), but some tools write hundredths; values of 75+ give that away.
  let hundredths = entry.tracks.some((t) => (t.time?.[2] ?? 0) >= 75)
  let chapters = entry.tracks
    .filter((t) => t.time)
    .map((t, i) => {
      let [m, s, f] = t.time!
      return { start: m * 60 + s + f / (hundredths ? 100 : 75), title: t.title || `Chapter ${i + 1}` }
    })
  return chapters.length ? chapters : null
}
