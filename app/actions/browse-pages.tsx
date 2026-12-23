import { createAction } from 'remix/router'
import { redirect } from 'remix/response/redirect'

import { routes } from '../routes.ts'
import {
  renderChannelList,
  renderHome,
  renderItemSection,
  renderMore,
  renderOffline,
  renderPodcastList,
  renderSectionGroup,
  renderSeries,
  renderShowSection,
} from './browse.tsx'
import { renderSearch } from './search.tsx'
import { needsSetup } from '../data/setup-state.ts'

// Home, the browse sections, the phone tabs and search: shared by the server (controller.tsx) and
// the app's offline pages (no server-only imports).
export const browsePages = {
  home: createAction(routes.home, async (context) => {
    // A new TMS: the first-run setup first.
    if (await needsSetup(context.db)) return redirect(routes.setup.index.href(), 303)
    return context.render(await renderHome(context.db, context.user))
  }),
  search: createAction(routes.search, async (context) =>
    context.render(await renderSearch(context.db, context.user, context.url.searchParams)),
  ),
  series: createAction(routes.series, async (context) => {
    let page = await renderSeries(context.db, context.user, context.params.seriesId)
    return page ? context.render(page) : new Response('Not found', { status: 404 })
  }),
  movies: createAction(routes.movies, async (context) =>
    context.render(await renderItemSection(context.db, context.user, 'movies', context.url.searchParams)),
  ),
  shows: createAction(routes.shows, async (context) =>
    context.render(await renderShowSection(context.db, context.user, 'shows', context.url.searchParams)),
  ),
  anime: createAction(routes.anime, async (context) =>
    context.render(await renderShowSection(context.db, context.user, 'anime', context.url.searchParams)),
  ),
  audiobooks: createAction(routes.audiobooks, async (context) =>
    context.render(await renderItemSection(context.db, context.user, 'audiobooks', context.url.searchParams)),
  ),
  podcasts: createAction(routes.podcasts, async (context) => context.render(await renderPodcastList(context.db, context.user, context.url.searchParams))),
  youtube: createAction(routes.youtube, async (context) => context.render(await renderChannelList(context.db, context.user))),
  watchSections: createAction(routes.watchSections, (context) => context.render(renderSectionGroup('watch', context.shell?.empty))),
  listenSections: createAction(routes.listenSections, (context) => context.render(renderSectionGroup('listen', context.shell?.empty))),
  offline: createAction(routes.offline, (context) => context.render(renderOffline())),
  more: createAction(routes.more, (context) => context.render(renderMore(context.user))),
}
