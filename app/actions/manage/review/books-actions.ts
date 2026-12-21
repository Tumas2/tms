import * as path from 'node:path'
import type { Database } from 'remix/data-table'

import { sortFiles } from '../../../data/audio.ts'
import { audiobookInfo, mediaFiles, mediaItems } from '../../../data/tables.ts'
import { ulid } from '../../../data/ulid.ts'
import type { BookRow } from './data.ts'

interface Result {
  errors: string[]
  imported?: number
}

// "Import selected": saves title, author and narrator and moves the books into Audiobooks.
// Audio files play as they are, so nothing is queued.
export async function importBooks(db: Database, books: BookRow[], form: FormData): Promise<Result> {
  if (books.length === 0) return { errors: ['Tick at least one book.'] }
  let field = (name: string, id: string) => String(form.get(`${name}:${id}`) ?? '').trim()
  let errors = books.filter((book) => !field('title', book.item.id)).map((book) => `Title can't be empty (${book.files[0].relative_path}).`)
  if (errors.length > 0) return { errors }

  let now = Date.now()
  await db.transaction(async (tx) => {
    for (let { item } of books) {
      await tx.update(mediaItems, item.id, { title: field('title', item.id), reviewed: true, updated_at: now })
      await tx.query(audiobookInfo).upsert({
        item_id: item.id,
        author: field('author', item.id) || null,
        narrator: field('narrator', item.id) || null,
      })
    }
  })
  return { errors: [], imported: books.length }
}

// The ticked books become one: all files move to the first book, the others are removed.
export async function mergeBooks(db: Database, books: BookRow[]): Promise<Result> {
  if (books.length < 2) return { errors: ['Tick at least two books to merge.'] }
  let [target, ...rest] = books
  await db.transaction(async (tx) => {
    for (let book of rest) {
      for (let file of book.files) await tx.update(mediaFiles, file.id, { item_id: target.item.id })
      await tx.delete(mediaItems, book.item.id)
    }
  })
  return { errors: [] }
}

// Each file of the ticked books becomes a book of its own, titled with its file name.
export async function splitBooks(db: Database, books: BookRow[]): Promise<Result> {
  let several = books.filter((book) => book.files.length > 1)
  if (several.length === 0) return { errors: ['Tick a book with more than one file to split.'] }
  let now = Date.now()
  await db.transaction(async (tx) => {
    for (let book of several) {
      let [first, ...others] = sortFiles(book.files)
      await tx.update(mediaItems, book.item.id, { title: path.basename(first.relative_path), updated_at: now })
      for (let file of others) {
        let itemId = ulid(now)
        await tx.create(mediaItems, {
          id: itemId,
          type: 'audiobook',
          title: path.basename(file.relative_path),
          description: null,
          cover: null,
          reviewed: false,
          created_at: now,
          updated_at: now,
        })
        await tx.update(mediaFiles, file.id, { item_id: itemId })
      }
    }
  })
  return { errors: [] }
}
