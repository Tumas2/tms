// Keys for online info (TMDB, IGDB) that stopped working: noted where the service refuses the key,
// cleared when it accepts it again. The health check (health.ts) turns them into warnings. Kept in
// memory: after a restart the next lookup notes it again.

export type KeySource = 'tmdb' | 'igdb'

const problems = new Map<KeySource, string>()

export function noteKeyProblem(source: KeySource, message: string) {
  problems.set(source, message)
}

export function clearKeyProblem(source: KeySource) {
  problems.delete(source)
}

export function keyProblems(): [KeySource, string][] {
  return [...problems]
}
