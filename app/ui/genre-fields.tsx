import type { Handle } from 'remix/component'

// Genres on a movie's or show's edit page: tick the ones it has, or type new ones. Saved with the
// page's Save; changed genres are kept when TMDB or AniList is asked again (see data/extras.ts).
export function GenreFields(handle: Handle<{ all: string[]; current: string[]; byHand: boolean; form?: FormData }>) {
  return () => {
    let { all, current, byHand, form } = handle.props
    let ticked = form ? form.getAll('genre').map(String) : current
    let names = [...new Set([...all, ...current])].sort((a, b) => a.localeCompare(b))
    return (
      <section class="form-card">
        <h2>Genres</h2>
        <input type="hidden" name="genres_shown" value="yes" />
        {names.length > 0 && (
          <p class="genre-picks">
            {names.map((name) => (
              <label>
                <input type="checkbox" name="genre" value={name} checked={ticked.includes(name)} /> {name}
              </label>
            ))}
          </p>
        )}
        <p>
          <label class="field">
            <span>
              Add genres <span class="muted">(separate them with commas)</span>
            </span>
            <input name="new_genres" defaultValue={form ? String(form.get('new_genres') ?? '') : ''} />
          </label>
        </p>
        <p class="muted" style="margin-bottom: 0; font-size: 14px">
          {byHand
            ? 'Set by hand: Find online leaves these as they are.'
            : 'Change them and they stay as you set them: Find online won’t replace them.'}
        </p>
      </section>
    )
  }
}

// The genres the form asks for: the ticked ones and the typed ones. Null when the form has none.
export function genresFromForm(form: FormData): string[] | null {
  if (form.get('genres_shown') !== 'yes') return null
  let typed = String(form.get('new_genres') ?? '').split(',').map((name) => name.trim()).filter(Boolean)
  return [...form.getAll('genre').map(String), ...typed]
}
