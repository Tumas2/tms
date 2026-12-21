import type { Handle } from 'remix/component'

import { keyHint, tmdbLanguages } from '../../media/tmdb.ts'
import type { TmdbSettings } from '../../media/tmdb.ts'
import type { IgdbSettings } from '../../media/igdb.ts'
import { routes } from '../../routes.ts'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document, ManageTabs } from '../document.tsx'

// Manage → Online info: the TMDB key and language, for "Find online" on shows and movies, and the
// IGDB keys for games.

export function OnlineInfoPage(
  handle: Handle<{
    settings: TmdbSettings
    igdb: IgdbSettings
    // The AcoustID key (finding songs by sound), or null.
    acoustid: string | null
    problem?: string
    typed?: string
    igdbProblem?: string
    igdbTyped?: string
    acoustidProblem?: string
    saved?: boolean
  }>,
) {
  return () => {
    let { settings, igdb, acoustid, problem, typed, igdbProblem, igdbTyped, acoustidProblem, saved } = handle.props
    let action = routes.manage.onlineSettings.href()
    return (
      <Document title="Online info" nav="manage" crumbs={[{ label: 'Manage' }]}>
        <h1>Manage</h1>
        <ManageTabs active="online" />
        <div class="page-head">
          <div>
            <h2 style="margin: 0">Online info</h2>
            <p>
              <strong>Find online</strong> on a show's or a movie's page looks it up on TMDB (themoviedb.org) and fills in the title, year,
              description and pictures you pick. TMS only asks TMDB when you use it.
            </p>
          </div>
        </div>

        {saved && <p class="notice"><strong>Saved.</strong></p>}

        <form method="post" action={action} class="form-card">
          <h3 style="margin-top: 0">TMDB key</h3>
          <p class="muted" style="margin-top: 0">
            {settings.key ? (
              <>
                Saved: the key ending in <strong>{keyHint(settings.key).slice(1)}</strong>. TMDB accepted it.
              </>
            ) : (
              <>
                None yet. It's free: make an account on <a href="https://www.themoviedb.org/signup">themoviedb.org</a>, then under Settings ›
                API, ask for a key for personal use. Paste the <strong>API Read Access Token</strong> (the long one) here.
              </>
            )}
          </p>
          <p class="inline-form">
            <label>
              {settings.key ? 'New key' : 'Key'}{' '}
              <input name="key" size={40} autocomplete="off" spellcheck={false} value={typed ?? ''} placeholder="eyJhbGciOi…" />
            </label>
            <SubmitButton label="Check and save" pending="Checking with TMDB…" />
            {settings.key && (
              <button type="submit" name="remove" value="yes" class="quiet">
                Remove the key
              </button>
            )}
          </p>
          {problem && <p class="error">{problem}</p>}
        </form>

        <form method="post" action={action} class="form-card">
          <h3 style="margin-top: 0">Language</h3>
          <p class="inline-form">
            <label>
              Titles and descriptions in{' '}
              <select name="language">
                {Object.entries(tmdbLanguages).map(([code, label]) => (
                  <option value={code} selected={settings.language === code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">Save</button>
          </p>
          <p class="muted" style="margin-bottom: 0; font-size: 14px">
            When TMDB has no Swedish description or episode name, the English one is used.
          </p>
        </form>

        <form method="post" action={action} class="form-card">
          <h3 style="margin-top: 0">IGDB, for games</h3>
          <p class="muted" style="margin-top: 0">
            {igdb.clientId && igdb.hasSecret ? (
              <>
                Saved: Client ID ending in <strong>{igdb.clientId.slice(-4)}</strong>. Twitch accepted it. New games get their title,
                description, genres and cover by themselves.
              </>
            ) : (
              <>
                Games get their info and covers from IGDB. It's free: log in at <a href="https://dev.twitch.tv/console/apps">dev.twitch.tv</a>,
                register an application (redirect URL <code>http://localhost</code>, type Confidential), then paste its Client ID and a
                new Client Secret here.
              </>
            )}
          </p>
          <p class="inline-form">
            <label>
              Client ID <input name="igdb_client_id" size={32} autocomplete="off" spellcheck={false} value={igdbTyped ?? igdb.clientId ?? ''} />
            </label>
          </p>
          <p class="inline-form">
            <label>
              Client Secret{' '}
              <input
                name="igdb_client_secret"
                type="password"
                size={32}
                autocomplete="off"
                placeholder={igdb.hasSecret ? 'Saved (leave empty to keep)' : ''}
              />
            </label>
            <SubmitButton label="Check and save" pending="Checking with Twitch…" />
            {igdb.clientId && (
              <button type="submit" name="igdb_remove" value="yes" class="quiet">
                Remove the keys
              </button>
            )}
          </p>
          {igdbProblem && <p class="error">{igdbProblem}</p>}
        </form>

        <form method="post" action={action} class="form-card">
          <h3 style="margin-top: 0">AcoustID, for finding songs by sound</h3>
          <p class="muted" style="margin-top: 0">
            {acoustid ? (
              <>
                Saved: a key ending in <strong>{acoustid.slice(-4)}</strong>. AcoustID accepted it. "Identify by sound" on a song's Edit page uses
                it.
              </>
            ) : (
              <>
                Finds songs whose name and tags say nothing, by how they sound. It's free: sign in at{' '}
                <a href="https://acoustid.org/new-application">acoustid.org</a>, register an application, then paste its API key here. Only a
                song's fingerprint (a summary of its sound, not the music) and length are sent.
              </>
            )}
          </p>
          <p class="inline-form">
            <label>
              API key <input name="acoustid_key" size={32} autocomplete="off" spellcheck={false} placeholder={acoustid ? 'Saved (paste a new one to change)' : ''} />
            </label>
            <SubmitButton label="Check and save" pending="Checking with AcoustID…" />
            {acoustid && (
              <button type="submit" name="acoustid_remove" value="yes" class="quiet">
                Remove the key
              </button>
            )}
          </p>
          {acoustidProblem && <p class="error">{acoustidProblem}</p>}
        </form>

        <p class="muted" style="font-size: 14px">
          Songs are found by sound with <a href="https://acoustid.org">AcoustID</a> and looked up on <a href="https://musicbrainz.org">MusicBrainz</a>.
          Game info and covers come from <a href="https://www.igdb.com">IGDB</a>. Titles, descriptions and pictures come from <a href="https://www.themoviedb.org">TMDB</a>. This product uses the TMDB API but is not
          endorsed or certified by TMDB.
        </p>
      </Document>
    )
  }
}
