// Game titles from file and folder names. Used by the games scan: it groups
// files with the same key on the same console into one game, and the title is what IGDB is
// asked for. Pure functions, tested in game-names.test.ts.

export interface RomName {
  title: string
  key: string
  // What sets this file apart: "USA", "Japan · English translation", "Hack"…
  label: string | null
  hack: boolean
}

export interface ReleaseName {
  title: string
  key: string
  console: 'pc' | 'switch'
  update: boolean
  // "Update 2.0", "Repack"…
  label: string | null
}

// Lower case letters and digits only, accents removed: "Pokémon - Crystal" → "pokemoncrystal".
export function gameKey(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '')
}

const REGIONS: Record<string, string> = {
  u: 'USA',
  usa: 'USA',
  e: 'Europe',
  europe: 'Europe',
  j: 'Japan',
  japan: 'Japan',
  ue: 'USA, Europe',
  ju: 'Japan, USA',
  jue: 'World',
  w: 'World',
  world: 'World',
  f: 'France',
  france: 'France',
  g: 'Germany',
  germany: 'Germany',
  s: 'Spain',
  spain: 'Spain',
  i: 'Italy',
  italy: 'Italy',
  k: 'Korea',
  korea: 'Korea',
}

// "Legend of Zelda, The - Link's Awakening" → "The Legend of Zelda - Link's Awakening".
function articleFirst(title: string): string {
  return title.replace(/^(.+?), (The|A|An)\b(?=\s*(?:[-:]|$))/i, '$2 $1')
}

// From a ROM file's name (with or without its extension, or a zip's).
export function romName(fileName: string): RomName {
  let name = fileName.replace(/\.[a-z0-9]{1,4}$/i, '')
  // Numbered sets: "4787 - Pokemon …", "x091 - Yoshi's Island DS …".
  name = name.replace(/^x?\d{3,5}\s*-\s*/i, '')
  let tags = [...name.matchAll(/[([]([^)\]]*)[)\]]/g)].map((match) => match[1].trim())
  let base = name.replace(/[([][^)\]]*[)\]]/g, ' ').replace(/\s+/g, ' ').trim()
  base = articleFirst(base)
  let title = base.replace(/\s+-\s+/g, ': ').replace(/\s+/g, ' ').trim()

  let labels: string[] = []
  let hack = false
  for (let tag of tags) {
    let lower = tag.toLowerCase()
    if (lower in REGIONS && !labels.includes(REGIONS[lower])) labels.unshift(REGIONS[lower])
    else if (/,/.test(tag) && tag.split(',').every((part) => part.trim().toLowerCase() in REGIONS)) {
      labels.unshift(tag.split(',').map((part) => REGIONS[part.trim().toLowerCase()]).join(', '))
    } else if (lower === 'hack' || /^hack\b/.test(lower)) {
      hack = true
      labels.push('Hack')
    } else if (/^t[+-]?eng/.test(lower)) labels.push('English translation')
    else if (/^(demo|kiosk|sample)\b/.test(lower)) {
      if (!labels.includes('Demo')) labels.push('Demo')
    } else if (lower === 'unl') labels.push('Unlicensed')
    else if (/^(disc|disk|cd)\s*\d+/.test(lower)) labels.push(`Disc ${lower.match(/\d+/)![0]}`)
    else if (/^(v\d|rev\s*\d)/.test(lower)) labels.push(tag.replace(/^v/i, 'v'))
  }
  return { title: title || name, key: gameKey(title || name), label: labels.length ? labels.join(' · ') : null, hack }
}

// From a release folder's name: "Some_Game_v1.0.29315-GROUP", "Some.Game.Update.v1.1.2-GROUP",
// "Some_Switch_Game_NSW-GROUP", "Some Game [FitGirl Repack]".
export function releaseName(folderName: string): ReleaseName {
  let name = folderName.trim()
  let repack = /\b(fitgirl|dodi|repack)\b/i.test(name)
  name = name.replace(/[([][^)\]]*[)\]]/g, ' ')
  // Words joined by dashes only ("Some-Game-Definitive-Edition"): no release group.
  if (!/[ ._]/.test(name.trim()) && (name.match(/-/g) ?? []).length >= 2) name = name.replace(/-/g, ' ')
  // The release group at the end ("-GROUP"), or an uploader at the start ("uploader-some.game").
  let group = name.match(/^(.*\S)-([A-Za-z0-9]{2,15})\s*$/)
  if (group && !/[ ._]/.test(group[2])) name = group[1]
  else {
    let uploader = name.match(/^([A-Za-z0-9]{2,15})-(.+)$/)
    if (uploader && /[._]/.test(uploader[2])) name = uploader[2]
  }
  let update = false
  let label: string | null = repack ? 'Repack' : null
  // Updates and versions are read before dots become spaces: "Update.v1.1.2", "v1.7.c".
  let updateMatch = name.match(/(?:^|[ ._])Update(?:[ ._]+v?(\d[\w.]*))?\s*$/i)
  if (updateMatch) {
    update = true
    label = updateMatch[1] ? `Update ${updateMatch[1]}` : 'Update'
    name = name.slice(0, updateMatch.index)
  }
  name = name.replace(/(^|[ ._])v\d[\w.]*/gi, ' ')
  let words = name.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim()
  let console: 'pc' | 'switch' = /\bNSW\b/i.test(words) ? 'switch' : 'pc'
  words = words.replace(/\bNSW\b/gi, ' ').replace(/\s+/g, ' ').trim()
  return { title: words || folderName, key: gameKey(words || folderName), console, update, label }
}
