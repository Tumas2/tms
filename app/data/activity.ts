// When something was last played on this server (a player saved its position). Nightly updates wait
// while someone is watching or listening (see app/media/updates.ts). Kept in memory only.
let lastPlayback = 0

export function notePlayback() {
  lastPlayback = Date.now()
}

export function lastPlaybackAt(): number {
  return lastPlayback
}
