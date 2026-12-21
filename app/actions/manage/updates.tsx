import type { Handle } from 'remix/component'

import type { UpdateStatus } from '../../media/updates.ts'
import { routes } from '../../routes.ts'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document, ManageTabs } from '../document.tsx'

// Manage → Updates: which version this is, when it updates each night, and "Update now".

function when(time: number): string {
  let date = new Date(time)
  let day = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  return `${day}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

export function UpdatesPage(handle: Handle<{ status: UpdateStatus; problem?: string; asked?: boolean }>) {
  return () => {
    let { status, problem, asked } = handle.props
    return (
      <Document title="Updates" nav="manage" crumbs={[{ label: 'Manage' }]}>
        <h1>Manage</h1>
        <ManageTabs active="updates" />
        <div class="page-head">
          <div>
            <h2 style="margin: 0">Updates</h2>
            <p>
              {status.version ? (
                <>
                  This is version <strong>{status.version}</strong>.
                </>
              ) : (
                <>This is the development version. It changes as the code changes, so it doesn't update itself.</>
              )}
            </p>
          </div>
          {status.version && (
            <form method="post" action={routes.manage.updateNow.href()} class="inline-form">
              <SubmitButton label="Update now" pending="Asking…" class="quiet" />
            </form>
          )}
        </div>
        {asked && (
          <p class="notice">
            <strong>Asked for an update.</strong> The updater checks within a minute. If there's a newer version, TMS restarts with it,
            which takes a few seconds.
          </p>
        )}

        <form method="post" action={routes.manage.updateTime.href()} class="form-card">
          <h3 style="margin-top: 0">Update time</h3>
          <p class="muted" style="margin-top: 0">
            Every night at this time, TMS checks for a newer version and updates itself, which takes a few seconds. If someone is
            watching or listening, it waits until nothing has played for 10 minutes (up to 3 hours later).
          </p>
          <p class="inline-form">
            <label>
              Update at <input type="time" name="time" value={status.time} required />
            </label>
            <button type="submit">Save</button>
          </p>
          {problem && <p class="error">{problem}</p>}
        </form>

        <p class="muted" style="font-size: 14px">
          {status.checkedAt ? `Last update check: ${when(status.checkedAt)}. ` : ''}
          {status.updaterSeenAt
            ? `The updater last asked ${when(status.updaterSeenAt)}.`
            : "The updater hasn't asked since TMS started. It runs next to TMS when TMS is installed with the setup file (compose.yaml)."}
        </p>
      </Document>
    )
  }
}
