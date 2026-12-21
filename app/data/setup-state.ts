import type { Database } from 'remix/data-table'

import { settings, users } from './tables.ts'

// Whether the first-run setup still has to happen (app/actions/setup/controller.tsx). Here rather
// than with the setup pages, so Home can ask without pulling server-only code into the offline pages' build.

// The setting with setup's step; 'finished' when it's over (not 'done', which is the last step's name).
export const SETUP_KEY = 'setup_step'
export const SETUP_FINISHED = 'finished'

// Over once, it stays over: remembered so Home doesn't ask every time.
let finished = false

export function markSetupFinished() {
  finished = true
}

// Never set up and nobody uses TMS yet (an existing TMS has profiles), or a setup started and not finished.
export async function needsSetup(db: Database): Promise<boolean> {
  if (finished) return false
  let step = (await db.find(settings, SETUP_KEY))?.value ?? null
  if (step === SETUP_FINISHED) {
    finished = true
    return false
  }
  if (step) return true
  let someone = (await db.findMany(users)).length > 0
  if (someone) finished = true
  return !someone
}
