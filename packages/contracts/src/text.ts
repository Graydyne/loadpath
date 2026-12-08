const levenshtein = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0] ?? 0
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const current = row[j] ?? 0
      row[j] = Math.min(
        current + 1,
        (row[j - 1] ?? 0) + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      previous = current
    }
  }
  return row[b.length] ?? 0
}

/**
 * The candidates most similar to `input` (case-insensitive edit distance, prefix and substring
 * matches favoured), best first; ties keep the candidates' order, so a list that puts the common
 * choice first suggests it ("al-6061" → "al-6061-t6"). Used for "did you mean" in every not-found
 * error.
 */
export const closestMatches = (
  input: string,
  candidates: Iterable<string>,
  limit = 3,
): readonly string[] => {
  const needle = input.toLowerCase()
  const scored = [...new Set(candidates)].map((candidate) => {
    const hay = candidate.toLowerCase()
    // "top" is the end of "face.top": a dotted name's last part typed alone is as good as exact.
    if (hay.endsWith(`.${needle}`)) return { candidate, score: 0 }
    const bonus =
      hay.startsWith(needle) || needle.startsWith(hay) ? -2 : hay.includes(needle) ? -1 : 0
    return { candidate, score: levenshtein(needle, hay) + bonus }
  })
  const cutoff = Math.max(2, Math.ceil(needle.length * 0.6))
  return scored
    .filter((s) => s.score <= cutoff)
    .toSorted((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((s) => s.candidate)
}

export const quoteList = (items: readonly string[]): string => items.map((i) => `"${i}"`).join(", ")
