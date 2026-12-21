import { GamePlayer } from '../actions/games/public/game-player.tsx'
import { consoleById } from '../data/consoles.ts'
import type { AppContext } from '../router.ts'
import { routes } from '../routes.ts'
import { ConsoleIcon } from '../ui/console-icon.tsx'
import { Document } from './document.tsx'
import { deviceWord } from '../ui/public/client.ts'

// Games away from home: the games the app keeps on the phone, played before at home.
// Their files and emulators are on the phone; saves made here stay on it until the next game at home.

interface PhoneGame {
  fileId: string
  gameId: string
  title: string
  console: string
  core: string
  romUrl: string
  cover: string | null
  playedAt: number
  // Where its in-game save is kept (newer apps; Disc 1's file for a game on several discs).
  saveId?: string
}

async function phoneGames(): Promise<PhoneGame[]> {
  let games = (window as { tmsApp?: { games?: { offline?: () => Promise<PhoneGame[]> } } }).tmsApp?.games
  if (!games?.offline) return []
  try {
    return await games.offline()
  } catch {
    return []
  }
}

function playHref(game: PhoneGame): string {
  return `${routes.gamePages.play.href({ gameId: game.gameId })}?file=${encodeURIComponent(game.fileId)}`
}

export async function offlineGamesPage(context: AppContext) {
  let games = await phoneGames()
  return context.render(
    <Document title="Games" nav="games">
      <h1>Games</h1>
      {games.length === 0 ? (
        <p class="muted">No games on this {deviceWord()} yet. A game you play or download in the app at home stays on it, and can be played here.</p>
      ) : (
        <>
          <p class="muted">On this {deviceWord()}. Saves made here go to TMS the next time you play the game at home.</p>
          <div class="grid">
            {games.map((game) => (
              <a href={playHref(game)} class="card">
                <span class="cover cover-poster">
                  {game.cover ? <img class="small" src={game.cover} alt="" /> : <span class="cover-title">{game.title}</span>}
                </span>
                <span class="card-title">{game.title}</span>
                <span class="card-sub console-eyebrow">
                  <ConsoleIcon console={game.console} size={14} />
                  {consoleById(game.console).short}
                </span>
              </a>
            ))}
          </div>
        </>
      )}
    </Document>,
  )
}

export async function offlinePlayPage(context: AppContext) {
  let fileId = context.url.searchParams.get('file')
  let game = (await phoneGames()).find((g) => g.fileId === fileId)
  if (!game) {
    return context.render(
      <Document title="Games">
        <h1>Not on this {deviceWord()}</h1>
        <p>This game isn't on this {deviceWord()}. Download it at home and it stays here.</p>
        <p>
          <a href={routes.gamePages.index.href()} class="button">
            Games on this {deviceWord()}
          </a>
        </p>
      </Document>,
      { status: 404 },
    )
  }
  let romName = decodeURIComponent(new URL(game.romUrl).pathname.split('/').at(-1) ?? 'game')
  return context.render(
    <Document title={game.title} bare>
      <GamePlayer
        title={game.title}
        core={game.core}
        romUrl={game.romUrl}
        fileId={game.fileId}
        saveId={game.saveId ?? game.fileId}
        romName={romName}
        saveUrl={null}
        statesUrl={null}
        stateUrl={null}
        pictureUrl={null}
        startWith={null}
        startState={null}
        backHref={routes.gamePages.index.href()}
        ds={game.console === 'nds'}
        boxOnly={true}
        keyUrls={[]}
        gameId={game.gameId}
        console={game.console}
        coverUrl={null}
      />
    </Document>,
  )
}
