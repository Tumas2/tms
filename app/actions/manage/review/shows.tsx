import { createController } from 'remix/router'

import { showSections } from '../../../data/tables.ts'
import type { ShowSection } from '../../../data/tables.ts'
import { UserError } from '../../../media/images.ts'
import { createShowWithInfo, searchShowsOnline, sourceFor, sourceNames } from '../../../media/shows-online.ts'
import { tmdbSettings } from '../../../media/tmdb.ts'
import { routes } from '../../../routes.ts'
import { showChoice } from './show-list.ts'

// New show, for the box on Manage › New files (JSON): search online, then make the show.

function sectionOf(value: unknown): ShowSection {
  return showSections.includes(value as ShowSection) ? (value as ShowSection) : 'shows'
}

export const showsApiController = createController(routes.manage.showsApi, {
  actions: {
    async search(context) {
      let params = context.url.searchParams
      let section = sectionOf(params.get('section'))
      let source = sourceFor(section)
      let query = params.get('q')?.trim() ?? ''
      if (!query) return Response.json({ source: sourceNames[source], results: [] })
      if (source === 'tmdb' && !(await tmdbSettings(context.db)).key) {
        return Response.json({ source: sourceNames[source], results: [], error: 'Add a TMDB key in Manage › Online info to search TMDB.' })
      }
      try {
        return Response.json({ source: sourceNames[source], results: await searchShowsOnline(context.db, section, query) })
      } catch (error) {
        if (!(error instanceof UserError)) throw error
        return Response.json({ source: sourceNames[source], results: [], error: error.message })
      }
    },

    async create(context) {
      let form = context.formData
      let externalId = Number(form.get('external_id'))
      try {
        let { show, problems } = await createShowWithInfo(context.db, {
          title: String(form.get('name') ?? ''),
          section: sectionOf(form.get('section')),
          externalId: externalId > 0 ? externalId : null,
          guess: String(form.get('guess') ?? ''),
        })
        return Response.json({ show: await showChoice(context.db, show), problems })
      } catch (error) {
        if (!(error instanceof UserError)) throw error
        return Response.json({ error: error.message })
      }
    },
  },
})
