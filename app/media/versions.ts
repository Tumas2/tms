// Change counters for live pages: each goes up when something in that area changes.
// A page records the counters it was built with; when the browser sees a different value
// (via /status), it fetches the page content again. They start at 0 on every server start.
export type Topic = 'queue' | 'scans' | 'downloads'

const versions: Record<Topic, number> = { queue: 0, scans: 0, downloads: 0 }

export function bump(topic: Topic) {
  versions[topic]++
}

export function getVersions(): Record<Topic, number> {
  return { ...versions }
}
