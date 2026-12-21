// node:timers/promises' setTimeout, for the SQLite driver.
export function setTimeout(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}
