import * as fs from 'node:fs'
import * as path from 'node:path'

import { dataDir } from '../data/db.ts'
import type { CopyVersion, ExtraPurpose } from '../data/tables.ts'

// Where a file's prepared versions live: with its library, on the same drive as the original, in a hidden folder at
// the library's top, so originals and prepared versions are in the same place and preparing happens where there's
// space. Everything about a film lives with its library: the full version,
// its 720p and SDR copies, and the work while preparing (written next to it first). A library TMS can't write to keeps
// using TMS's own folder (data/processed), as every file prepared before did; each file remembers its folder
// (media_file.output_dir), so nothing has to move.

export const processedDir = path.join(dataDir, 'processed')
export const PREPARED_FOLDER = '.tms-prepared'

export function libraryPreparedDir(root: string): string {
  return path.join(root, PREPARED_FOLDER)
}

export function preparedDirFor(library: { root_path: string } | null, fileId: string): string {
  if (library?.root_path) {
    try {
      fs.accessSync(library.root_path, fs.constants.W_OK)
      return path.join(libraryPreparedDir(library.root_path), fileId)
    } catch {
      // Read-only (or gone): TMS's own folder.
    }
  }
  return path.join(processedDir, fileId)
}

// Where an extra copy (table extra_version) goes, inside the file's prepared folder: a kept one in its own folder, one
// made for an export or a download apart from those, so deleting it never touches a kept one.
export function extraDir(outputDir: string, version: CopyVersion, purpose: ExtraPurpose): string {
  return purpose === 'kept' ? path.join(outputDir, version) : path.join(outputDir, `for-${purpose}`, version)
}

// Whether a folder is a file's prepared folder TMS made, so it may be deleted: inside TMS's own folder, or one level
// inside a library's hidden folder. Anything else (an original's folder) is never touched.
export function isPreparedDir(dir: string): boolean {
  let resolved = path.resolve(dir)
  if (resolved.startsWith(path.resolve(processedDir) + path.sep)) return true
  return path.basename(path.dirname(resolved)) === PREPARED_FOLDER && path.basename(resolved).length > 0
}
