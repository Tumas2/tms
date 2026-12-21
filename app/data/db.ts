import * as path from 'node:path'
import * as fs from 'node:fs'
import * as os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { rawSql } from 'remix/data-table'
import { loadMigrations } from 'remix/data-table/migrations/node'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

// All app data (database, later processed files and images) lives outside the container.
// Tests never touch it: they get an empty folder of their own (./dev.sh sets TMS_DATA_DIR to the real
// data), and call migrateDatabase() first if they use the database.
export const dataDir =
  process.env.NODE_ENV === 'test'
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'tms-test-'))
    : (process.env.TMS_DATA_DIR ?? fileURLToPath(new URL('../../tmp/data/', import.meta.url)))
fs.mkdirSync(dataDir, { recursive: true })

export const dbFile = path.join(dataDir, 'tms.sqlite')

export const db = createSqliteDatabase({
  filename: dbFile,
  foreignKeys: true,
})

export async function migrateDatabase() {
  let migrations = await loadMigrations(fileURLToPath(new URL('../../db/migrations/', import.meta.url)))
  await acceptCleanedComments(migrations)
  await db.migrate(migrations)
}

// Migrations whose comments were tidied after they had been applied (their SQL is the same). The runner checks each
// applied migration's text by its SHA-256 and refuses to start when it changed, so a database that applied the old
// text gets the new checksum once: only when its stored one is exactly the old text's.
const OLD_CHECKSUMS: Record<string, string> = {
  '0001': '473d9209cd691a9d23c67715197f76de8007150f62d38d36bd9315835d739558',
  '0016': '051a1928c8664b78ce08cf5566db72c22dc12fb5ebd212e685c50cef9c834048',
  '0021': 'dad1e51d7013d4aeb61db93ed05d590a6ed41bd3f2a3fb320a206a27815a4f35',
  '0025': '21d7f5793f468a22859af51ec1c7929f7b25c9f0dfec777f37f7da4b5ed7ec8e',
  '0028': 'd055adbc41dc7ffe5be5ae7e00ec6f9a453526831fcd0d2892264bb4ae06ccbc',
  '0029': '5f4e987104bf6eef0576a7240e7a733c55f6ab39ae4a8165fa75ed9d5141162a',
  '0030': 'c785e51d401609fc93081923aadba14f1b7a15203482da51c3c5e695f0ff6d72',
  '0031': 'd5e0de514f649cf6468c5f21cac1607a62a51703dd6a583d4f6a8beed97d3711',
  '0032': '290c06f534010749dd0cc03ddb639cf63a13cf9f7338d0b00989aa74ceda3adc',
  '0033': '8ca5a91038a55cc4a3712f5d3e6362d02fe2666dbc0ae08594bbb7fb325e1895',
  '0034': 'bea6c73bc557dea6dc9399c4b604bff5a5a0b8c0263968390fc985ccac9a779d',
  '0035': '0745ca9b5f913740a981862d4bd8603571f6100c9ebbaef3e5274c4f6b9d0ffb',
  '0036': 'dd10a1ea4dbac1d43a63c80c89e7dea31abe920842fcb14895603c1a76353760',
  '0037': '3885514d615e56b3115b9607f7d833f66f91057a77f01807f475e18fe2441e6b',
  '0038': 'a4a8e83bb06c79d545c7a8e200b61f088b3f4978f980d9c437af3214634ca974',
}

async function acceptCleanedComments(migrations: { id: string; up?: unknown }[]) {
  let rows: { id: string; checksum: string }[]
  try {
    let result = (await db.exec(rawSql('select id, checksum from data_table_migrations'))) as unknown
    let found = Array.isArray(result) ? result : (result as { rows?: unknown } | null)?.rows
    rows = Array.isArray(found) ? (found as { id: string; checksum: string }[]) : []
  } catch {
    return
  }
  for (let migration of migrations) {
    let row = rows.find((r) => r.id === migration.id)
    if (!row || row.checksum !== OLD_CHECKSUMS[migration.id] || typeof migration.up !== 'string') continue
    let checksum = createHash('sha256').update(migration.up).digest('hex')
    await db.exec(rawSql('update data_table_migrations set checksum = ? where id = ? and checksum = ?', [checksum, row.id, row.checksum]))
  }
}
