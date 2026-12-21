// node:path's dirname, for the SQLite driver (database files only, never used here).
export function dirname(file: string): string {
  let i = file.lastIndexOf('/')
  return i <= 0 ? (i === 0 ? '/' : '.') : file.slice(0, i)
}
