// How big the copies of a film are made, for the server that makes them and the pages that say how big they'll be.

// The most a 720p copy's picture may take: about 3 Mbit/s, and clearly less than the full version's (fullBps, its
// picture), so it's always the smaller file. Most films need much less (app/media/process.ts).
export const SMALL_VIDEO_BPS = 3_000_000
export function smallCap(fullBps: number | null): number {
  return fullBps ? Math.round(Math.min(SMALL_VIDEO_BPS, Math.max(600_000, fullBps * 0.6))) : SMALL_VIDEO_BPS
}

// About what one comes to, before it's made.
export function smallGuess(fullBps: number | null): number {
  return smallCap(fullBps) / 2
}

// The most an SDR copy's picture takes: about 6 Mbit/s, and no more than the full version's.
export function sdrCap(fullBps: number | null): number {
  return fullBps ? Math.round(Math.min(6_000_000, Math.max(1_000_000, fullBps))) : 6_000_000
}
