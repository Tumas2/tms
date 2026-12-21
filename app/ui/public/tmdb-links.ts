// Addresses on TMDB (and AniList's pictures), for pages (no server-only imports).

// A picture's address on TMDB, in one of its sizes (w92, w185, w300, w342, w500, w780, w1280, original).
export function tmdbImageUrl(imagePath: string, size: string): string {
  return `https://image.tmdb.org/t/p/${size}${imagePath}`
}

export function tmdbPage(kind: 'tv' | 'movie', id: number): string {
  return `https://www.themoviedb.org/${kind}/${id}`
}

// A picture from TMDB (a path like "/abc.jpg", in one of its sizes) or AniList (a full address).
export function onlineImageUrl(pathOrUrl: string, size: string): string {
  return /^https?:/.test(pathOrUrl) ? pathOrUrl : tmdbImageUrl(pathOrUrl, size)
}
