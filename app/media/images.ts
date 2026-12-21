import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { promisify } from 'node:util'
import type { Database } from 'remix/data-table'

import { dataDir } from '../data/db.ts'
import { images } from '../data/tables.ts'
import type { Image, ImageKind } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { imageOwnerFields, listImages } from '../data/images.ts'
import type { ImageOwner, Owner } from '../data/images.ts'

const execFileAsync = promisify(execFile)

export const imagesDir = path.join(dataDir, 'images')
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024
export const imageSizes = ['small', 'large'] as const
export type ImageSize = (typeof imageSizes)[number]

// Maximum widths per kind. Images are shrunk to fit (never enlarged) and saved as WebP.
const WIDTHS: Record<ImageKind, Record<ImageSize, number>> = {
  cover: { small: 300, large: 800 },
  banner: { small: 960, large: 1920 },
  gallery: { small: 480, large: 1920 },
}

const IMAGE_CODECS = new Set(['mjpeg', 'png', 'webp', 'gif', 'bmp', 'tiff', 'av1'])

export function imagePath(image: Image, size: ImageSize): string {
  return path.join(imagesDir, image.id, `${size}.webp`)
}

export type { Owner }

// Checks the contents, not the file name or type the browser sent. Returns the image's size.
async function probeImage(file: string): Promise<{ width: number | null; height: number | null }> {
  let probe = await execFileAsync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', file,
  ]).catch(() => null)
  let stream = probe ? JSON.parse(probe.stdout).streams?.[0] : null
  if (!stream || !IMAGE_CODECS.has(stream.codec_name)) {
    throw new UserError("That file isn't an image ffmpeg can read (try JPEG, PNG or WebP).")
  }
  return { width: stream.width ?? null, height: stream.height ?? null }
}

// Throws a UserError when an upload can't be saved as an image, without saving anything.
export async function checkImage(upload: File) {
  if (upload.size > MAX_IMAGE_BYTES) throw new UserError('That image is too large (max 25 MB).')
  let file = path.join(imagesDir, `check-${ulid()}`)
  fs.mkdirSync(imagesDir, { recursive: true })
  try {
    fs.writeFileSync(file, new Uint8Array(await upload.arrayBuffer()))
    await probeImage(file)
  } finally {
    fs.rmSync(file, { force: true })
  }
}

// Image changes sent with an edit page's Save (see ImageFields): new files per kind
// (image_new_cover, image_new_banner, image_new_gallery) and ticked images to remove (image_remove).
// Every new file is checked first, so nothing changes when one isn't an image. Returns the problems.
export async function saveImageChanges(db: Database, owner: ImageOwner, form: FormData): Promise<string[]> {
  let uploads: { kind: ImageKind; file: File }[] = []
  for (let kind of ['gallery', 'banner', 'cover'] as const) {
    let files = form.getAll(`image_new_${kind}`).filter((entry): entry is File => entry instanceof File && entry.size > 0)
    for (let file of kind === 'gallery' ? files : files.slice(0, 1)) uploads.push({ kind, file })
  }
  let errors: string[] = []
  for (let upload of uploads) {
    try {
      await checkImage(upload.file)
    } catch (error) {
      if (!(error instanceof UserError)) throw error
      errors.push(`${upload.file.name}: ${error.message}`)
    }
  }
  if (errors.length > 0) return errors.map((error) => `Image not saved. ${error}`)

  let remove = new Set(form.getAll('image_remove').map(String))
  for (let image of await listImages(db, owner)) if (remove.has(image.id)) await deleteImage(db, image)
  for (let upload of uploads) await saveImage(db, owner, upload.kind, upload.file)
  return []
}

// Converts an uploaded image to WebP in two sizes and records it.
// Cover and banner replace the existing one; gallery images are added.
export async function saveImage(db: Database, owner: ImageOwner, kind: ImageKind, upload: File): Promise<Image> {
  if (upload.size === 0) throw new UserError('Choose an image file.')
  if (upload.size > MAX_IMAGE_BYTES) throw new UserError('That image is too large (max 25 MB).')

  let id = ulid()
  let dir = path.join(imagesDir, id)
  fs.mkdirSync(dir, { recursive: true })
  let original = path.join(dir, 'upload')
  let size = { width: null as number | null, height: null as number | null }
  try {
    fs.writeFileSync(original, new Uint8Array(await upload.arrayBuffer()))

    size = await probeImage(original)

    for (let variant of imageSizes) {
      let width = WIDTHS[kind][variant]
      await execFileAsync('ffmpeg', [
        '-v', 'error', '-y', '-i', original, '-frames:v', '1',
        '-vf', `scale='min(${width},iw)':-2`,
        '-c:v', 'libwebp', '-quality', '82', path.join(dir, `${variant}.webp`),
      ])
    }
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw error
  } finally {
    fs.rmSync(original, { force: true })
  }

  let ownerFields = imageOwnerFields(owner)
  let existing = await listImages(db, owner)
  if (kind !== 'gallery') {
    for (let old of existing.filter((image) => image.kind === kind)) await deleteImage(db, old)
  }
  let position = Math.max(-1, ...existing.filter((image) => image.kind === kind).map((image) => image.position)) + 1
  let image: Image = {
    id,
    ...ownerFields,
    kind,
    position: kind === 'gallery' ? position : 0,
    // The original's size, before shrinking.
    width: size.width,
    height: size.height,
    created_at: Date.now(),
  }
  await db.create(images, image)
  return image
}

export async function deleteImage(db: Database, image: Image) {
  await db.delete(images, image.id)
  fs.rmSync(path.join(imagesDir, image.id), { recursive: true, force: true })
}

// An error with a message meant to be shown on the page.
export class UserError extends Error {}
