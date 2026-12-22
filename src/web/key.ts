export const keyFromLabel = (value: string): string => {
  const words = value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
  const [first = "field", ...rest] = words
  const key = `${first.toLowerCase()}${rest.map(word => `${word[0]?.toUpperCase() ?? ""}${word.slice(1).toLowerCase()}`).join("")}`
  return /^[a-z]/.test(key) ? key : `field${key}`
}
