import type { Handle } from 'remix/component'
import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { BACKUP_HOUR, backupFolder, cantRestore, lastBackupError, listBackups, restoreBackup } from '../../media/backups.ts'
import type { BackupError, BackupInfo } from '../../media/backups.ts'
import { routes } from '../../routes.ts'
import { InfoTip } from '../../ui/cards.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document, ManageTabs } from '../document.tsx'

// Manage → Backups: where backups go, the last ones made, and "Back up now".

export interface BackupsData {
  folder: string
  chosen: boolean
  backups: BackupInfo[]
  error: BackupError | null
  // What was typed, and what's wrong with it, when saving the folder failed.
  typed?: string
  problem?: string
  // Shown once after "Back up now".
  made?: boolean
  // Shown once after a restore: the backup put back, and the one made just before.
  restored?: { from: BackupInfo; before: BackupInfo }
}

export async function loadBackups(db: Database): Promise<BackupsData> {
  let { folder, chosen } = await backupFolder(db)
  return { folder, chosen, backups: listBackups(folder), error: await lastBackupError(db) }
}

function size(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

function when(time: number): string {
  let date = new Date(time)
  let day = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  return `${day}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

const reasonLabel: Record<string, string> = { nightly: 'Nightly', 'by hand': 'Backed up by hand', 'before restore': 'Made before a restore' }

export function BackupsPage(handle: Handle<{ data: BackupsData }>) {
  return () => {
    let { folder, chosen, backups, error, typed, problem, made, restored } = handle.props.data
    let total = backups.reduce((sum, b) => sum + b.size, 0)
    let newest = backups[0]
    return (
      <Document title="Backups" nav="manage" crumbs={[{ label: 'Manage' }]}>
        <h1>Manage</h1>
        <ManageTabs active="backups" />
        <div class="page-head">
          <div>
            <h2 style="margin: 0">Backups</h2>
            <p>
              Every night after {BACKUP_HOUR}:00, TMS saves a copy of its database (titles, watch progress, podcasts, users and settings) and
              its images. The media files and prepared copies aren't included; they can be made again from the original files.
            </p>
          </div>
          <form method="post" action={routes.manage.backupNow.href()} class="inline-form">
            <SubmitButton label="Back up now" pending="Backing up…" class="primary" />
          </form>
        </div>

        {restored && (
          <p class="notice">
            <strong>Restored the backup from {when(restored.from.time)}.</strong> How things were just before is saved as the backup from{' '}
            {when(restored.before.time)}, if you want to go back.
          </p>
        )}
        {made && newest && (
          <p class="notice">
            <strong>Backed up.</strong> {size(newest.size)}, in {chosen ? folder : "TMS's data folder"}.
          </p>
        )}
        {error && (
          <p class="notice">
            <strong>The last backup failed</strong> ({when(error.time)}): {error.message}
          </p>
        )}

        <form method="post" action={routes.manage.backupFolder.href()} class="form-card">
          <h3 style="margin-top: 0; display: flex; align-items: center; gap: 4px">
            Where backups go
            <InfoTip label="Which folder should I pick?">
              <p>A folder on a different drive from TMS's data is safest: a backup on the same drive is lost if that drive dies.</p>
              <p>
                Type the folder's full path on the server, like the library folders. If TMS runs in Docker, the folder has to be shared with
                it in the setup file, like the media folders, and TMS needs to be able to write there.
              </p>
            </InfoTip>
          </h3>
          <p class="muted" style="margin-top: 0">
            {chosen ? (
              <>
                Now: <strong>{folder}</strong>
              </>
            ) : (
              <>Now: a "backups" folder inside TMS's data folder, on the same drive as the data.</>
            )}
          </p>
          <p class="inline-form">
            <label>
              Folder{' '}
              <input name="folder" size={36} placeholder="/path/to/backups" value={typed ?? (chosen ? folder : '')} />
            </label>
            <button type="submit">Save</button>
            {chosen && (
              <button type="submit" name="default" value="yes" class="quiet">
                Use the default
              </button>
            )}
          </p>
          {problem && <p class="error">{problem}</p>}
          <p class="muted" style="margin-bottom: 0; font-size: 14px">
            Changing the folder doesn't move the backups already made. The next backup goes to the new folder.
          </p>
        </form>

        <h3>
          Made so far{backups.length > 0 && ` (${backups.length} · ${size(total)})`}
        </h3>
        {backups.length === 0 ? (
          <p class="muted">None yet in this folder.</p>
        ) : (
          <ul class="rows">
            {backups.map((backup) => (
              <li key={backup.name} class="row">
                <span class="row-main">
                  <strong>{when(backup.time)}</strong>
                  <span class="muted">
                    {[reasonLabel[backup.reason ?? ''], size(backup.size)].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <a href={`${routes.manage.restoreBackup.index.href()}?name=${encodeURIComponent(backup.name)}`} class="button quiet">
                  Restore…
                </a>
              </li>
            ))}
          </ul>
        )}
        <p class="muted" style="font-size: 14px">
          Kept: everything from the last day, and the newest of each of the last 7 days, 4 weeks and 12 months. Older backups made by TMS
          are deleted; nothing else in the folder is touched.
        </p>
      </Document>
    )
  }
}

// --- Restoring: asks first, says what happens, and backs up how things are now before it starts ---

function RestorePage(handle: Handle<{ backup: BackupInfo | null; problem: string | null }>) {
  return () => {
    let { backup, problem } = handle.props
    let back = routes.manage.backups.href()
    return (
      <Document title="Restore a backup" nav="manage" crumbs={[{ label: 'Manage' }, { label: 'Backups', href: back }, { label: 'Restore' }]}>
        <section class="dialog" aria-labelledby="restore-title">
          {!backup ? (
            <>
              <h1 id="restore-title">That backup isn't there</h1>
              <p class="muted">It may have been deleted, or the backup folder was changed.</p>
            </>
          ) : (
            <>
              <h1 id="restore-title">Restore the backup from {when(backup.time)}?</h1>
              {problem ? (
                <p class="error">{problem}</p>
              ) : (
                <>
                  <p>
                    TMS goes back to how it was then: titles and other details, watch progress, podcasts, users, settings and images.
                    Anything changed since then is lost.
                  </p>
                  <div class="notice">
                    <strong>How things are now is backed up first,</strong> so you can go back by restoring that one.
                  </div>
                  <p class="muted">
                    The media files and prepared copies aren't touched. Files added since the backup are found again by the next library
                    scan. The backup folder setting stays as it is now.
                  </p>
                </>
              )}
            </>
          )}
          <form method="post" action={routes.manage.restoreBackup.action.href()} class="actions" style="justify-content: flex-end">
            {backup && <input type="hidden" name="name" value={backup.name} />}
            <a href={back} class="button quiet big">
              {backup && !problem ? 'Keep things as they are' : 'Back to Backups'}
            </a>
            {backup && !problem && <SubmitButton label="Restore" pending="Restoring…" class="primary big" />}
          </form>
        </section>
      </Document>
    )
  }
}

async function findBackup(db: Database, name: string): Promise<BackupInfo | null> {
  let { folder } = await backupFolder(db)
  return listBackups(folder).find((b) => b.name === name) ?? null
}

export const restoreController = createController(routes.manage.restoreBackup, {
  actions: {
    async index(context) {
      let backup = await findBackup(context.db, context.url.searchParams.get('name') ?? '')
      let problem = backup ? await cantRestore(context.db, backup) : null
      return context.render(<RestorePage backup={backup} problem={problem} />)
    },
    async action(context) {
      let name = String(context.formData.get('name') ?? '')
      let backup = await findBackup(context.db, name)
      if (!backup) return context.render(<RestorePage backup={null} problem={null} />, { status: 404 })
      try {
        let before = await restoreBackup(context.db, name)
        let params = new URLSearchParams({ restored: backup.name, before: before.name })
        return redirect(`${routes.manage.backups.href()}?${params}`, 303)
      } catch (error) {
        let problem = error instanceof Error ? error.message : String(error)
        return context.render(<RestorePage backup={backup} problem={`Restoring didn't work: ${problem}`} />, { status: 500 })
      }
    },
  },
})
