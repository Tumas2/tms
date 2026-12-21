import * as fs from 'node:fs/promises'
import * as path from 'node:path'

// An index at the end of each prepared file (an MP4 'mfra' box: per track, where each piece starts and its time), so
// a player opening the file itself finds its way at once instead of reading the whole piece list first. On a Pi, a
// long film (13 GB, 1405 pieces) took 29–34 s to start without it, 2.4 s with it, 5–6 s to start 30 min in; mpv needs `use_mfra_for=pts` (player.rs). Only
// appended: every byte before it stays put, so the HLS playlists' byte ranges (browsers, phones) are unchanged.

interface Box {
  pos: number
  size: number
  head: number
  type: string
}

async function readBoxes(file: fs.FileHandle, start: number, end: number): Promise<Box[]> {
  let found: Box[] = []
  let header = Buffer.alloc(16)
  for (let pos = start; pos + 8 <= end; ) {
    await file.read(header, 0, 16, pos)
    let size = header.readUInt32BE(0)
    let type = header.toString('latin1', 4, 8)
    let head = 8
    if (size === 1) {
      size = Number(header.readBigUInt64BE(8))
      head = 16
    } else if (size === 0) size = end - pos
    if (size < head) break
    found.push({ pos, size, head, type })
    pos += size
  }
  return found
}

// Adds the index unless the file has one. True when it was added.
export async function addFragmentIndex(filePath: string): Promise<boolean> {
  let file = await fs.open(filePath, 'r+')
  try {
    let end = (await file.stat()).size
    let rows = new Map<number, { time: bigint; offset: number }[]>()
    let buf = Buffer.alloc(32)
    for (let box of await readBoxes(file, 0, end)) {
      if (box.type === 'mfra') return false
      if (box.type !== 'moof') continue
      for (let traf of await readBoxes(file, box.pos + box.head, box.pos + box.size)) {
        if (traf.type !== 'traf') continue
        let track: number | null = null
        let time: bigint | null = null
        for (let inner of await readBoxes(file, traf.pos + traf.head, traf.pos + traf.size)) {
          if (inner.type !== 'tfhd' && inner.type !== 'tfdt') continue
          await file.read(buf, 0, 16, inner.pos + inner.head)
          if (inner.type === 'tfhd') track = buf.readUInt32BE(4)
          else time = buf[0] === 1 ? buf.readBigUInt64BE(4) : BigInt(buf.readUInt32BE(4))
        }
        if (track !== null && time !== null) rows.set(track, [...(rows.get(track) ?? []), { time, offset: box.pos }])
      }
    }
    if (rows.size === 0) return false
    let tfras: Buffer[] = []
    for (let [track, list] of rows) {
      // Version 1 (64-bit time and offset); traf, trun and sample numbers are one byte each (all 1).
      let body = Buffer.alloc(16 + list.length * 19)
      body.writeUInt32BE(0x01000000, 0)
      body.writeUInt32BE(track, 4)
      body.writeUInt32BE(0, 8)
      body.writeUInt32BE(list.length, 12)
      list.forEach((row, i) => {
        let at = 16 + i * 19
        body.writeBigUInt64BE(row.time, at)
        body.writeBigUInt64BE(BigInt(row.offset), at + 8)
        body.writeUInt8(1, at + 16)
        body.writeUInt8(1, at + 17)
        body.writeUInt8(1, at + 18)
      })
      let head = Buffer.alloc(8)
      head.writeUInt32BE(8 + body.length, 0)
      head.write('tfra', 4, 'latin1')
      tfras.push(head, body)
    }
    let tfraBytes = tfras.reduce((sum, b) => sum + b.length, 0)
    let mfraSize = 8 + tfraBytes + 16
    let mfraHead = Buffer.alloc(8)
    mfraHead.writeUInt32BE(mfraSize, 0)
    mfraHead.write('mfra', 4, 'latin1')
    let mfro = Buffer.alloc(16)
    mfro.writeUInt32BE(16, 0)
    mfro.write('mfro', 4, 'latin1')
    mfro.writeUInt32BE(mfraSize, 12)
    await file.write(Buffer.concat([mfraHead, ...tfras, mfro]), 0, mfraSize, end)
    return true
  } finally {
    await file.close()
  }
}

// Every prepared file in a version's folder (and its 720p and SDR folders).
export async function indexFolder(folder: string): Promise<number> {
  let added = 0
  for (let dir of [folder, path.join(folder, '720p'), path.join(folder, 'sdr')]) {
    let names = await fs.readdir(dir).catch(() => [] as string[])
    for (let name of names) {
      if (!name.endsWith('.m4s')) continue
      try {
        if (await addFragmentIndex(path.join(dir, name))) added++
      } catch (error) {
        console.error(`Couldn't index ${path.join(dir, name)}:`, (error as Error).message)
      }
    }
  }
  return added
}

// Once at start, in the background: copies prepared before the index existed get theirs (only reads the piece list
// and appends a few KB per file). `folders`: every prepared folder (each file's output_dir, in TMS's own folder or
// with its library).
export async function indexAllPrepared(folders: string[]) {
  let added = 0
  for (let folder of folders) {
    if (folder.endsWith('.tmp')) continue
    added += await indexFolder(folder)
  }
  if (added) console.log(`Indexed ${added} prepared file(s) for quicker starts on the TV box.`)
}
