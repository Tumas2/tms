import * as fsSync from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Readable } from 'node:stream'
import * as zlib from 'node:zlib'

// The names of the files in a zip, from its central directory at the end, without unpacking
// anything. For ROM sets that zip each game. Empty when it isn't a readable zip.
export async function zipEntryNames(file: string): Promise<string[]> {
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(file, 'r')
    let { size } = await handle.stat()
    // The end record is 22 bytes plus a comment of at most 64 KB.
    let tailSize = Math.min(size, 22 + 65_535)
    let tail = Buffer.alloc(tailSize)
    await handle.read(tail, 0, tailSize, size - tailSize)
    let end = -1
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        end = i
        break
      }
    }
    if (end === -1) return []
    let count = tail.readUInt16LE(end + 10)
    let directorySize = tail.readUInt32LE(end + 12)
    let directoryOffset = tail.readUInt32LE(end + 16)
    // Zip64 archives (over 4 GB) aren't ROM sets; leave them.
    if (directoryOffset === 0xffffffff || directorySize > 16 * 1024 * 1024) return []
    let directory = Buffer.alloc(directorySize)
    await handle.read(directory, 0, directorySize, directoryOffset)
    let names: string[] = []
    let at = 0
    for (let i = 0; i < count && at + 46 <= directory.length; i++) {
      if (directory.readUInt32LE(at) !== 0x02014b50) break
      let nameLength = directory.readUInt16LE(at + 28)
      let extraLength = directory.readUInt16LE(at + 30)
      let commentLength = directory.readUInt16LE(at + 32)
      names.push(directory.toString('utf8', at + 46, at + 46 + nameLength))
      at += 46 + nameLength + extraLength + commentLength
    }
    return names
  } catch {
    return []
  } finally {
    await handle?.close()
  }
}

// --- Several files as one zip, stored (not compressed), streamed ---
// For a disc game that's a .cue with its .bin files: the players load one file.

// Checksums by path, size and time, so a game's files are read twice only the first time.
const crcs = new Map<string, number>()

async function crcOf(file: string): Promise<number> {
  let stat = await fs.stat(file)
  let key = `${file}:${stat.size}:${stat.mtimeMs}`
  let known = crcs.get(key)
  if (known !== undefined) return known
  let crc = 0
  for await (let chunk of fsSync.createReadStream(file, { highWaterMark: 1024 * 1024 })) crc = zlib.crc32(chunk as Buffer, crc)
  crcs.set(key, crc)
  return crc
}

// The zip's size and its bytes. Each file and the whole zip must be under 4 GB (no Zip64).
export async function storedZip(files: string[]): Promise<{ size: number; stream: ReadableStream<Uint8Array> }> {
  let entries: { file: string; name: Buffer; size: number; crc: number; local: Buffer; offset: number }[] = []
  let offset = 0
  for (let file of files) {
    let name = Buffer.from(path.basename(file), 'utf8')
    let size = (await fs.stat(file)).size
    let crc = await crcOf(file)
    let local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // names in UTF-8
    local.writeUInt16LE(0, 8) // stored
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12) // 1980-01-01
    local.writeUInt32LE(crc >>> 0, 14)
    local.writeUInt32LE(size, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    entries.push({ file, name, size, crc, local, offset })
    offset += 30 + name.length + size
  }
  let central = Buffer.concat(
    entries.map((entry) => {
      let header = Buffer.alloc(46)
      header.writeUInt32LE(0x02014b50, 0)
      header.writeUInt16LE(20, 4)
      header.writeUInt16LE(20, 6)
      header.writeUInt16LE(0x0800, 8)
      header.writeUInt16LE(0, 10)
      header.writeUInt16LE(0, 12)
      header.writeUInt16LE(0x21, 14)
      header.writeUInt32LE(entry.crc >>> 0, 16)
      header.writeUInt32LE(entry.size, 20)
      header.writeUInt32LE(entry.size, 24)
      header.writeUInt16LE(entry.name.length, 28)
      header.writeUInt32LE(entry.offset, 42)
      return Buffer.concat([header, entry.name])
    }),
  )
  let end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  let size = offset + central.length + end.length
  if (size >= 0xffffffff) throw new Error('Too big for a zip without Zip64')
  async function* parts() {
    for (let entry of entries) {
      yield entry.local
      yield entry.name
      yield* fsSync.createReadStream(entry.file, { highWaterMark: 1024 * 1024 })
    }
    yield central
    yield end
  }
  return { size, stream: Readable.toWeb(Readable.from(parts())) as ReadableStream<Uint8Array> }
}

// The files a .cue sheet uses (its FILE lines), next to it. Only names in the same folder.
export async function cueFiles(cue: string): Promise<string[]> {
  let text = await fs.readFile(cue, 'utf8')
  let dir = path.dirname(cue)
  let files: string[] = []
  for (let match of text.matchAll(/^\s*FILE\s+(?:"([^"]+)"|(\S+))/gim)) {
    let name = path.basename(match[1] ?? match[2])
    let full = path.join(dir, name)
    if (!files.includes(full) && fsSync.existsSync(full)) files.push(full)
  }
  return files
}
