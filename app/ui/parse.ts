// Empty means "no number". Returns undefined when the text isn't a whole number from 0 up.
export function parseNumber(text: string): number | null | undefined {
  let trimmed = text.trim()
  if (trimmed === '') return null
  let value = Number(trimmed)
  return Number.isInteger(value) && value >= 0 && value < 100000 ? value : undefined
}

// Empty means "no year". Returns undefined when the text isn't a valid year.
export function parseYear(text: string): number | null | undefined {
  let trimmed = text.trim()
  if (trimmed === '') return null
  let year = Number(trimmed)
  return Number.isInteger(year) && year >= 1800 && year <= 2200 ? year : undefined
}
