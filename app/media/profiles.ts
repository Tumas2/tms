import * as fs from 'node:fs'
import { fileURLToPath } from 'node:url'

// The device profile rules for the TMS apps: native/profiles.json, which the apps
// also have built in. TMS serves the repo's copy so a fix for some hardware reaches every app
// without a new build: an app uses it when its version is newer than its own. Read on each request
// (it's small), so an edited file is served at once.
const profilesFile = fileURLToPath(new URL('../../native/profiles.json', import.meta.url))

export function profilesText(): string | null {
  try {
    let text = fs.readFileSync(profilesFile, 'utf8')
    JSON.parse(text)
    return text
  } catch {
    return null
  }
}
