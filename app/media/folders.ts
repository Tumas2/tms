import * as fs from 'node:fs/promises'
import * as path from 'node:path'


// Library folders are typed in as the real path on the server. The container shares media folders
// under the same paths (see dev.sh), so no translation is needed.

export type FolderCheck = { ok: true; path: string } | { ok: false; error: string }

export async function checkFolder(input: string, others: { root_path: string }[]): Promise<FolderCheck> {
  let text = input.trim()
  if (!text) return { ok: false, error: "Enter the folder's full path, e.g. /srv/media/movies." }
  if (!path.isAbsolute(text)) return { ok: false, error: 'Use the full path, starting with /.' }
  let folder = path.resolve(text)

  try {
    let stat = await fs.stat(folder)
    if (!stat.isDirectory()) return { ok: false, error: `${folder} is a file, not a folder.` }
    await fs.access(folder, fs.constants.R_OK | fs.constants.X_OK)
  } catch (error) {
    let code = (error as NodeJS.ErrnoException).code
    if (code === 'EACCES') return { ok: false, error: `The app isn't allowed to read ${folder}.` }
    return {
      ok: false,
      error: `The app can't see ${folder}. Check the spelling. If it's right, the folder isn't shared with the app's container yet.`,
    }
  }

  // Folders inside each other would list the same files twice.
  for (let other of others) {
    if (other.root_path === folder) return { ok: false, error: `${folder} is already a library.` }
    if (isInside(folder, other.root_path)) return { ok: false, error: `${folder} is inside another library (${other.root_path}).` }
    if (isInside(other.root_path, folder)) return { ok: false, error: `Another library (${other.root_path}) is inside ${folder}.` }
  }
  return { ok: true, path: folder }
}

function isInside(child: string, parent: string): boolean {
  let relative = path.relative(parent, child)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

// Whether the app can currently see a library's folder (e.g. a USB drive may be unplugged).
export async function folderVisible(folder: string): Promise<boolean> {
  try {
    return (await fs.stat(folder)).isDirectory()
  } catch {
    return false
  }
}
