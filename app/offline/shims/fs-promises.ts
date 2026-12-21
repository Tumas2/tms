// The SQLite driver imports these only for database files (wipe, reset). The app's offline
// database is in memory, so they're never called.
export async function mkdir(): Promise<never> {
  throw new Error('No file system in the offline pages')
}

export async function rm(): Promise<never> {
  throw new Error('No file system in the offline pages')
}
