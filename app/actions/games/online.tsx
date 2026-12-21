import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { consoleById } from '../../data/consoles.ts'
import { games } from '../../data/tables.ts'
import type { Game } from '../../data/tables.ts'
import { fillGame } from '../../media/game-lookup.ts'
import { getGame, igdbSettings, searchGames } from '../../media/igdb.ts'
import type { IgdbGame } from '../../media/igdb.ts'
import { routes } from '../../routes.ts'
import { Cover } from '../../ui/cards.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document } from '../document.tsx'

// Find online for a game: search IGDB by name, on the game's console or any, and
// fill the game in from the one picked (year, description, genres, other names, cover, wide picture;
// the title is its name for the user's copy, see nameForCopy).

function igdbCover(imageId: string): string {
  return `https://images.igdb.com/igdb/image/upload/t_cover_big/${imageId}.jpg`
}

function SearchPage(
  handle: Handle<{ game: Game; query: string; anyConsole: boolean; results: IgdbGame[] | null; error: string | null; needsKeys: boolean }>,
) {
  return () => {
    let { game, query, anyConsole, results, error, needsKeys } = handle.props
    let console = consoleById(game.console)
    let gameHref = routes.gamePages.show.href({ gameId: game.id })
    let href = routes.gamePages.online.index.href({ gameId: game.id })
    let crumbs = [
      { label: 'Games', href: routes.gamePages.index.href() },
      { label: console.name, href: `${routes.gamePages.index.href()}?console=${console.id}` },
      { label: game.title, href: gameHref },
      { label: 'Find online' },
    ]
    return (
      <Document title={`Find ${game.title} online`} nav="games" crumbs={crumbs}>
        <div class="page-head">
          <div>
            <span class="eyebrow">Find online</span>
            <h1>{game.title}</h1>
          </div>
        </div>
        {needsKeys ? (
          <p class="notice">
            <strong>TMS needs IGDB's keys first.</strong> Add them in <a href={routes.manage.online.href()}>Manage › Online info</a>.
          </p>
        ) : (
          <>
            <form method="get" action={href} class="form-card">
              <p class="inline-form" style="margin: 0">
                <label>
                  Search for <input name="q" size={32} value={query} required />
                </label>
                <label>
                  <input type="checkbox" name="any" value="yes" checked={anyConsole} /> Any console, not just {console.name}
                </label>
                <button type="submit">Search</button>
              </p>
              <p class="muted" style="margin-bottom: 0; font-size: 14px">
                Not the right results? Try fewer words, another name it's known by, or any console.
              </p>
            </form>
            {error && <p class="error notice">{error}</p>}
            {results && results.length === 0 && !error && (
              <p class="note">
                Nothing found on IGDB for "{query}"{anyConsole ? '' : ` on ${console.name}`}.
              </p>
            )}
            {results && results.length > 0 && (
              <ul class="rows">
                {results.map((result) => (
                  <li key={String(result.id)} class="row online-result">
                    <Cover title={result.name} shape="poster" imageUrl={result.cover ? igdbCover(result.cover) : null} />
                    <span class="row-main">
                      <strong>
                        {result.name}
                        {result.year ? ` (${result.year})` : ''}
                      </strong>
                      {result.platforms.length > 0 && <span class="muted">{result.platforms.join(', ')}</span>}
                      {result.otherNames.length > 0 && <span class="muted">Also known as {result.otherNames.slice(0, 6).join(' · ')}</span>}
                      {result.summary && <span class="muted online-overview">{result.summary}</span>}
                    </span>
                    <form method="post" action={href} class="inline-form">
                      <input type="hidden" name="igdb" value={String(result.id)} />
                      <SubmitButton label="This one" pending="Filling in…" class="primary" />
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <p class="muted" style="font-size: 14px">
          From <a href="https://www.igdb.com">IGDB</a>. Picking one fills in the year, description, genres, other names, cover and wide picture. The title becomes the game's name for your copy ("Metal Gear Solid" stays, though IGDB's main name is "Metal Gear: Ghost Babel").
        </p>
      </Document>
    )
  }
}

export const gameOnlineController = createController(routes.gamePages.online, {
  actions: {
    async index(context) {
      let game = await context.db.find(games, context.params.gameId)
      if (!game) return new Response('Game not found', { status: 404 })
      let keys = await igdbSettings(context.db)
      let needsKeys = !keys.clientId || !keys.hasSecret
      let params = context.url.searchParams
      let query = params.get('q')?.trim() || game.title
      let anyConsole = params.get('any') === 'yes'
      let results: IgdbGame[] | null = null
      let error: string | null = null
      if (!needsKeys) {
        try {
          results = await searchGames(context.db, query, anyConsole ? [] : consoleById(game.console).igdb)
        } catch (e) {
          error = (e as Error).message
        }
      }
      return context.render(<SearchPage game={game} query={query} anyConsole={anyConsole} results={results} error={error} needsKeys={needsKeys} />)
    },

    async action(context) {
      let game = await context.db.find(games, context.params.gameId)
      if (!game) return new Response('Game not found', { status: 404 })
      let gameHref = routes.gamePages.show.href({ gameId: game.id })
      let found: IgdbGame | null
      try {
        found = await getGame(context.db, Number(context.formData.get('igdb')))
      } catch (e) {
        return context.render(<SearchPage game={game} query={game.title} anyConsole={false} results={null} error={(e as Error).message} needsKeys={false} />, { status: 502 })
      }
      if (!found) return redirect(gameHref, 303)
      await fillGame(context.db, game.id, found)
      return redirect(gameHref, 303)
    },
  },
})
