/** "a", "a and b", "a, b and c" (or "or"); `separator` between all but the last two. */
export const listWords = (
  xs: readonly string[],
  conjunction: "and" | "or" = "and",
  separator = ", ",
): string => {
  const last = xs.at(-1)
  if (last === undefined) return ""
  return xs.length === 1 ? last : `${xs.slice(0, -1).join(separator)} ${conjunction} ${last}`
}
