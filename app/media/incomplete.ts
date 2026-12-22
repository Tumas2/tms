import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Database } from 'remix/data-table'

import { findIncomplete, incompleteNote } from '../data/incomplete.ts'
import { notify } from '../data/notifications.ts'
import { mediaFiles, mediaItems, settings } from '../data/tables.ts'
import { routes } from '../routes.ts'

function playlistSeconds(file: string): number {
  let text = fs.readFileSync(file, 'utf8')
  return [...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, match) => sum + Number(match[1]), 0)
}

// What's missing from a prepared folder compared with how long the file should be; null when it's all there.
export function checkPrepared(dir: string, expected: number): string | null {
  try {
    let audio = fs.readdirSync(dir).filter((name) => /^stream_audio\d+\.m3u8$/.test(name))
    return incompleteNote(
      expected,
      playlistSeconds(path.join(dir, 'stream_video.m3u8')),
      audio.map((name) => playlistSeconds(path.join(dir, name))),
    )
  } catch {
    return null
  }
}

export async function warnIncomplete(db: Database, itemId: string, note: string) {
  let item = await db.find(mediaItems, itemId)
  if (item) await notify(db, { kind: 'warning', title: `${item.title}: ${note}`, itemIds: [item.id], link: routes.items.show.href({ itemId: item.id }) })
}

const CHECKED = 'incomplete_checked'

// Files prepared before TMS looked at this, once.
export async function checkOldPrepared(db: Database) {
  if (await db.find(settings, CHECKED)) return
  for (let file of await db.findMany(mediaFiles, { where: { process_status: 'done' } })) {
    if (!file.output_dir || findIncomplete([file])) continue
    let note = checkPrepared(file.output_dir, Number(file.duration ?? 0))
    if (!note) continue
    await db.update(mediaFiles, file.id, { process_error: [file.process_error, note].filter(Boolean).join('\n') })
    await warnIncomplete(db, file.item_id, note)
  }
  await db.query(settings).upsert({ key: CHECKED, value: String(Date.now()) })
}
