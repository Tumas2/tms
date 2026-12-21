// File name helpers for stored relative paths (always '/'-separated). Plain string code, so pages
// using them also run in the app (no node:path).

// "a/b/Chapter 1.mp3" → "Chapter 1.mp3"
export function baseName(relativePath: string): string {
  return relativePath.slice(relativePath.lastIndexOf('/') + 1)
}

// "a/b/Chapter 1.mp3" → "Chapter 1"
export function fileStem(relativePath: string): string {
  let base = baseName(relativePath)
  let dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

// "a/b/Chapter 1.mp3" → ".mp3"
export function extension(relativePath: string): string {
  let base = baseName(relativePath)
  let dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot) : ''
}

// "a/b/Chapter 1.mp3" → ["a", "b"]
export function folders(relativePath: string): string[] {
  return relativePath.split('/').slice(0, -1).filter((part) => part && part !== '.')
}
