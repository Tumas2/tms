import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { consoleById } from '../../data/consoles.ts'
import { loadGame } from '../../data/games.ts'
import type { GameData } from '../../data/games.ts'
import { games } from '../../data/tables.ts'
import { saveImageChanges } from '../../media/images.ts'
import { routes } from '../../routes.ts'
import { ImageFields } from '../../ui/images.tsx'
import { parseYear } from '../../ui/parse.ts'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document } from '../document.tsx'

// Edit a game by hand: for small games IGDB doesn't know, or to fix what it filled
// in. The console comes from the folder, so it isn't edited here. Saving marks the game as looked up,
// so IGDB never overwrites it by itself; Find online still does when the user picks a match.

function EditPage(handle: Handle<{ data: GameData; errors?: string[]; form?: FormData }>) {
  return () => {
    let { data, errors = [], form } = handle.props
    let { game, images } = data
    let console = consoleById(game.console)
    let gameHref = routes.gamePages.show.href({ gameId: game.id })
    let editHref = routes.gamePages.edit.index.href({ gameId: game.id })
    // After a failed save, show what the user typed instead of the stored value.
    let typed = (name: string, stored: string) => {
      let value = form?.get(name)
      return typeof value === 'string' ? value : stored
    }
    let crumbs = [
      { label: 'Games', href: routes.gamePages.index.href() },
      { label: console.name, href: `${routes.gamePages.index.href()}?console=${console.id}` },
      { label: game.title, href: gameHref },
      { label: 'Edit' },
    ]
    return (
      <Document title={`Edit ${game.title}`} nav="games" crumbs={crumbs}>
        <div class="page-head">
          <div>
            <span class="eyebrow">Edit</span>
            <h1>{game.title}</h1>
          </div>
          <a href={routes.gamePages.online.index.href({ gameId: game.id })} class="button quiet">
            Find online
          </a>
        </div>

        {errors.length > 0 && (
          <ul class="error notice">
            {errors.map((error) => (
              <li>{error}</li>
            ))}
          </ul>
        )}

        <form method="post" action={editHref} enctype="multipart/form-data">
          <section class="form-card">
            <h2>Details</h2>
            <p>
              <label class="field">
                Title
                <input name="title" size={60} defaultValue={typed('title', game.title)} required />
              </label>
            </p>
            <p>
              <label>
                Year <input name="year" size={4} inputMode="numeric" defaultValue={typed('year', game.year === null ? '' : String(game.year))} />
              </label>
            </p>
            <p>
              <label class="field">
                Genres <span class="muted">(separated by commas, like "Platform, Adventure")</span>
                <input name="genres" size={60} defaultValue={typed('genres', game.genres ?? '')} />
              </label>
            </p>
            <p>
              <label class="field">
                Description
                <textarea name="description" rows={6} cols={80} defaultValue={typed('description', game.description ?? '')}></textarea>
              </label>
            </p>
            <p>
              <label class="field">
                Also known as <span class="muted">(one name per line; search finds the game by these too)</span>
                <textarea name="other_names" rows={3} cols={60} defaultValue={typed('other_names', game.other_names ?? '')}></textarea>
              </label>
            </p>
          </section>

          <ImageFields images={images} kinds={['cover', 'banner']} names={{ banner: 'Wide picture' }} form={form} />

          <div class="sticky-bar">
            <a href={gameHref} class="button quiet">
              Cancel
            </a>
            <SubmitButton label="Save changes" pending="Saving…" class="primary" />
          </div>
        </form>
      </Document>
    )
  }
}

// "Platform , Adventure,," → "Platform, Adventure"; null when empty.
function tidyList(text: string, separator: RegExp, join: string): string | null {
  let parts = [...new Set(text.split(separator).map((part) => part.trim()).filter(Boolean))]
  return parts.length ? parts.join(join) : null
}

export const gameEditController = createController(routes.gamePages.edit, {
  actions: {
    async index(context) {
      let data = await loadGame(context.db, context.params.gameId)
      if (data === null) return new Response('Game not found', { status: 404 })
      return context.render(<EditPage data={data} />)
    },

    async action(context) {
      let data = await loadGame(context.db, context.params.gameId)
      if (data === null) return new Response('Game not found', { status: 404 })
      let form = context.formData
      let title = String(form.get('title') ?? '').trim()
      let yearText = String(form.get('year') ?? '')
      let year = parseYear(yearText)

      let errors: string[] = []
      if (title === '') errors.push("Title can't be empty.")
      if (year === undefined) errors.push(`"${yearText}" is not a valid year.`)
      if (errors.length === 0) errors = await saveImageChanges(context.db, { gameId: data.game.id }, form)
      if (errors.length > 0) return context.render(<EditPage data={data} errors={errors} form={form} />, { status: 400 })

      let now = Date.now()
      await context.db.update(games, data.game.id, {
        title,
        year: year ?? null,
        genres: tidyList(String(form.get('genres') ?? ''), /,/, ', '),
        description: String(form.get('description') ?? '').trim() || null,
        // '' rather than null: null means "not asked IGDB for other names yet", which would ask again
        // and overwrite the title.
        other_names: tidyList(String(form.get('other_names') ?? ''), /\r?\n/, '\n') ?? '',
        online_checked_at: data.game.online_checked_at ?? now,
        updated_at: now,
      })
      return redirect(routes.gamePages.show.href({ gameId: data.game.id }), 303)
    },
  },
})
