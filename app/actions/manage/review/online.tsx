import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { libraries, mediaFiles, mediaItems, onlineSuggestions } from '../../../data/tables.ts'
import type { LibraryType, MediaFile, MediaItem, OnlineSuggestion } from '../../../data/tables.ts'
import { movieSearches } from '../../../media/guess.ts'
import { UserError } from '../../../media/images.ts'
import { movieFound } from '../../../media/lookup.ts'
import { searchMovies, tmdbSettings } from '../../../media/tmdb.ts'
import { routes } from '../../../routes.ts'
import { parseYear } from '../../../ui/parse.ts'
import { NoKeyPage, SearchPage } from '../../online/pages.tsx'
import type { PageFrame } from '../../online/pages.tsx'
import { reviewHref } from './page.tsx'
import { suggestionView } from '../public/online-change.tsx'
import type { SuggestionView } from '../public/online-change.tsx'

// Manage › New files › Change (a new movie): pick another movie on TMDB, or don't use one.
// The box on New files asks this page for results and sends the choice to it (JSON); without
// JavaScript it's a page. Episodes don't use it: they get their online info from their show.

interface NewFile {
  item: MediaItem
  file: MediaFile
  type: LibraryType
  suggestion: OnlineSuggestion | null
}

function wantsJson(request: Request): boolean {
  return request.headers.get('accept')?.includes('application/json') ?? false
}

async function loadNewFile(db: Database, itemId: string): Promise<NewFile | null> {
  let item = await db.find(mediaItems, itemId)
  if (!item || item.reviewed) return null
  let file = await db.findOne(mediaFiles, { where: { item_id: item.id } })
  if (!file) return null
  let library = await db.find(libraries, file.library_id)
  if (!library) return null
  return { item, file, type: library.type, suggestion: await db.find(onlineSuggestions, item.id) }
}

function frameFor(newFile: NewFile): PageFrame {
  let back = reviewHref(newFile.type)
  return {
    what: 'movie',
    title: newFile.file.relative_path.split('/').at(-1)!,
    nav: 'manage',
    crumbs: [{ label: 'Manage', href: routes.manage.index.href() }, { label: 'New files', href: back }],
    backHref: back,
    href: routes.manage.reviewOnline.index.href({ itemId: newFile.item.id }),
  }
}

// What to search for at first: the movie found before, else the file name.
function firstSearch(newFile: NewFile): { query: string; year: number | null } {
  let s = newFile.suggestion
  if (s?.status === 'found' && s.title) return { query: s.title, year: s.year }
  return movieSearches(newFile.file.relative_path)[0]
}

export const reviewOnlineController = createController(routes.manage.reviewOnline, {
  actions: {
    async index(context) {
      let db = context.db
      let newFile = await loadNewFile(db, context.params.itemId)
      if (!newFile) return redirect(routes.manage.review.index.href(), 303)
      let frame = frameFor(newFile)
      if (!(await tmdbSettings(db)).key) return context.render(<NoKeyPage frame={frame} />)

      let params = context.url.searchParams
      let first = firstSearch(newFile)
      let query = params.get('q')?.trim() || first.query
      let year = params.has('q') ? (parseYear(params.get('year') ?? '') ?? null) : first.year
      let results = null
      let error: string | undefined
      try {
        results = await searchMovies(db, query, year)
        if (results.length === 0 && year !== null) {
          results = await searchMovies(db, query, null)
          if (results.length > 0) year = null
        }
        results = results.slice(0, 12)
      } catch (e) {
        if (!(e instanceof UserError)) throw e
        error = e.message
      }
      if (wantsJson(context.request)) return Response.json({ query, year, results, error })
      return context.render(
        <SearchPage frame={frame} query={query} year={year} results={results} error={error} pick="post">
          <div class="online-options">
            <form method="post" action={frame.href}>
              <input type="hidden" name="skip" value="yes" />
              <button type="submit" class="quiet">Don't use online info for this file</button>
            </form>
          </div>
        </SearchPage>,
      )
    },

    async action(context) {
      let db = context.db
      let newFile = await loadNewFile(db, context.params.itemId)
      if (!newFile) return redirect(routes.manage.review.index.href(), 303)
      let form = context.formData
      let json = wantsJson(context.request)
      let updated: SuggestionView[] = []
      let save = async (found: Omit<OnlineSuggestion, 'item_id' | 'looked_up_at' | 'fill' | 'filled_at'>) => {
        await db.query(onlineSuggestions).upsert({ item_id: newFile.item.id, ...found, looked_up_at: Date.now(), fill: null, filled_at: null })
        updated.push(suggestionView({ item_id: newFile.item.id, ...found }))
      }
      let back = () => (json ? Response.json({ updated }) : redirect(reviewHref(newFile.type), 303))

      if (form.get('skip') === 'yes') {
        await save({ status: 'skip', tmdb_id: null, title: null, year: null, show_title: null, season: null, episode: null, overview: null, poster: null, backdrop: null })
        return back()
      }
      let tmdbId = Number(form.get('tmdb'))
      if (!(tmdbId > 0)) return back()
      try {
        await save(await movieFound(db, tmdbId))
      } catch (e) {
        if (!(e instanceof UserError)) throw e
        if (json) return Response.json({ error: e.message })
        return redirect(`${routes.manage.reviewOnline.index.href({ itemId: newFile.item.id })}?search=yes`, 303)
      }
      return back()
    },
  },
})
