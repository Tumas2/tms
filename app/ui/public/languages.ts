// The languages a person can prefer for audio (on the "Who's watching?" page), and picking a
// video's audio track by them. Tracks are matched by their language code, which files give as
// two or three letters ("en", "eng"); the names vary too much. Used by the browser's player and,
// through the codes, by the box's (box/mpv-tms.lua).

export const AUDIO_LANGUAGES = [
  { code: 'en', name: 'English', codes: ['en', 'eng'] },
  { code: 'sv', name: 'Swedish', codes: ['sv', 'swe'] },
  { code: 'no', name: 'Norwegian', codes: ['no', 'nor', 'nb', 'nob', 'nn', 'nno'] },
  { code: 'da', name: 'Danish', codes: ['da', 'dan'] },
  { code: 'fi', name: 'Finnish', codes: ['fi', 'fin'] },
  { code: 'de', name: 'German', codes: ['de', 'ger', 'deu'] },
  { code: 'fr', name: 'French', codes: ['fr', 'fre', 'fra'] },
  { code: 'es', name: 'Spanish', codes: ['es', 'spa'] },
  { code: 'it', name: 'Italian', codes: ['it', 'ita'] },
  { code: 'pt', name: 'Portuguese', codes: ['pt', 'por'] },
  { code: 'nl', name: 'Dutch', codes: ['nl', 'dut', 'nld'] },
  { code: 'pl', name: 'Polish', codes: ['pl', 'pol'] },
  { code: 'ru', name: 'Russian', codes: ['ru', 'rus'] },
  { code: 'ja', name: 'Japanese', codes: ['ja', 'jpn'] },
  { code: 'ko', name: 'Korean', codes: ['ko', 'kor'] },
  { code: 'zh', name: 'Chinese', codes: ['zh', 'chi', 'zho'] },
  { code: 'ar', name: 'Arabic', codes: ['ar', 'ara'] },
  { code: 'hi', name: 'Hindi', codes: ['hi', 'hin'] },
  { code: 'tr', name: 'Turkish', codes: ['tr', 'tur'] },
] as const

export const DEFAULT_AUDIO_LANGUAGE = 'en'

// The codes to look for, for a person's choice (null: English).
export function audioCodes(choice: string | null | undefined): string[] {
  let language = AUDIO_LANGUAGES.find((l) => l.code === choice) ?? AUDIO_LANGUAGES.find((l) => l.code === DEFAULT_AUDIO_LANGUAGE)!
  return [...language.codes]
}

// The track to start with: the first in the language that isn't a commentary (or a commentary when
// that's all there is). -1 when none is in the language: the video's own default stays.
export function preferredAudio(tracks: { lang?: string | null; name?: string | null }[], codes: string[]): number {
  let matching = tracks.map((track, i) => ({ track, i })).filter(({ track }) => codes.includes((track.lang ?? '').toLowerCase().split('-')[0]))
  let plain = matching.find(({ track }) => !/comment/i.test(track.name ?? ''))
  return (plain ?? matching[0])?.i ?? -1
}
