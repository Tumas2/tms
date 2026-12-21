import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import type { Database } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'
import type { SqliteDatabaseClient } from 'remix/data-table/sqlite'
// Built from db/migrations by app/offline/build.ts, so the tables match the server's.
import migrations from 'tms:migrations'

import type { OfflinePack, ProgressRow } from '../data/offline-pack.ts'

// The offline pages' database: the server's tables, holding only what's on this device. Made in
// memory from the downloaded packs each time the offline pages start (small: rows, not files).

// sqlite-wasm's handle (its oo1.DB); typed loosely, only what's used here.
interface WasmDb {
  pointer: number
  exec(options: string | { sql: string; bind?: unknown[]; rowMode?: 'object'; returnValue?: 'resultRows' }): unknown
  prepare(sql: string): { columnCount: number; finalize(): void }
  changes(): number
}

// Makes sqlite-wasm look like node:sqlite's DatabaseSync, which remix/data-table/sqlite accepts.
function syncClient(raw: WasmDb, lastInsertRowid: () => unknown): SqliteDatabaseClient {
  return {
    exec(sql) {
      raw.exec(sql)
    },
    prepare(sql) {
      // Whether the statement returns rows (the driver asks for raw SQL).
      let statement = raw.prepare(sql)
      let reader = statement.columnCount > 0
      statement.finalize()
      let rows = (values: unknown[]) =>
        raw.exec({ sql, bind: values.length ? values : undefined, rowMode: 'object', returnValue: 'resultRows' }) as unknown[]
      return {
        reader,
        all: (...values) => rows(values),
        get: (...values) => rows(values)[0],
        run: (...values) => {
          raw.exec({ sql, bind: values.length ? values : undefined })
          return { changes: raw.changes(), lastInsertRowid: lastInsertRowid() }
        },
      }
    },
  }
}

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

// Copies rows in as they are, keeping only columns this version of the tables has (a pack from a
// newer server may have more).
function insertRows(raw: WasmDb, table: string, rows: Record<string, unknown>[], columnsOf: (table: string) => Set<string>) {
  let known = columnsOf(table)
  if (known.size === 0) return
  for (let row of rows) {
    let names = Object.keys(row).filter((name) => known.has(name))
    if (names.length === 0) continue
    let values = names.map((name) => {
      let value = row[name]
      return typeof value === 'boolean' ? Number(value) : value ?? null
    })
    raw.exec({
      sql: `insert or replace into ${quote(table)} (${names.map(quote).join(', ')}) values (${names.map(() => '?').join(', ')})`,
      bind: values,
    })
  }
}

export async function openOfflineDatabase(packs: OfflinePack[], saved: ProgressRow[]): Promise<Database> {
  let sqlite3 = await sqlite3InitModule()
  let raw = new sqlite3.oo1.DB(':memory:') as unknown as WasmDb
  let db = createSqliteDatabase(syncClient(raw, () => sqlite3.capi.sqlite3_last_insert_rowid(raw.pointer)))
  await db.migrate(migrations)

  let columns = new Map<string, Set<string>>()
  let columnsOf = (table: string) => {
    if (!columns.has(table)) {
      let rows = raw.exec({ sql: `pragma table_info(${quote(table)})`, rowMode: 'object', returnValue: 'resultRows' }) as { name: string }[]
      columns.set(table, new Set(rows.map((row) => row.name)))
    }
    return columns.get(table)!
  }
  // Older packs first, so the newest copy of a shared row (a show, a podcast) wins.
  for (let pack of [...packs].sort((a, b) => a.createdAt - b.createdAt)) {
    for (let [table, rows] of Object.entries(pack.rows)) insertRows(raw, table, rows, columnsOf)
  }
  // Everything on the device shows, even an item still waiting in Manage › New files on the server.
  raw.exec('update media_item set reviewed = 1')
  // Progress saved while away wins over the packs' copy when it's newer.
  for (let row of saved) {
    let current = raw.exec({
      sql: 'select updated_at from progress where user_id = ? and item_id = ?',
      bind: [row.user_id, row.item_id],
      rowMode: 'object',
      returnValue: 'resultRows',
    }) as { updated_at: number }[]
    if (!current[0] || current[0].updated_at < row.updated_at) insertRows(raw, 'progress', [{ ...row }], columnsOf)
  }
  return db
}
