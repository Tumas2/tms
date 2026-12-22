// Files that stop early: a damaged or unfinished download is prepared as far as it goes, and says how long the film
// should be. What's wrong is a line in the file's notes (media_file.process_error), shown on the item's page.

const MARK = 'This file looks incomplete: '

// Shorter by more than this counts: some films end with a little sound only, or the other way round.
const MIN_SECONDS = 60
const MIN_SHARE = 0.02

function time(seconds: number): string {
  let minutes = Math.floor(seconds / 60)
  if (minutes < 1) return `${Math.round(seconds)} s`
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

// expected: how long the file says it is; video and audio: how long what was prepared is, in seconds.
export function incompleteNote(expected: number, video: number, audio: number[]): string | null {
  if (!(expected > 0) || !(video > 0)) return null
  let short = (length: number, of: number) => of - length > Math.max(MIN_SECONDS, of * MIN_SHARE)
  let longest = Math.max(video, ...audio)
  if (short(longest, expected)) return `${MARK}it stops after ${time(longest)} of ${time(expected)}.`
  // One sound track may be longer than the film (another language's cut); all of them means the picture is missing.
  if (audio.length > 0 && audio.every((length) => short(video, length))) return `${MARK}the picture ends after ${time(video)}, the sound after ${time(Math.min(...audio))}.`
  return null
}

export function findIncomplete(files: { process_status: string; process_error: string | null }[]): string | null {
  for (let file of files) {
    let line = file.process_status === 'done' ? file.process_error?.split('\n').find((l) => l.startsWith(MARK)) : null
    if (line) return line
  }
  return null
}
