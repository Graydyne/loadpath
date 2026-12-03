/** One C3D10 on the unit corner points, held at three corners, pulled at the fourth. */
export const oneTetDeck = (extra: string): string => {
  const corners = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  const edges = [
    [0, 1],
    [1, 2],
    [2, 0],
    [0, 3],
    [1, 3],
    [2, 3],
  ] as const
  const nodes = [
    ...corners,
    ...edges.map(([a, b]) =>
      [0, 1, 2].map((i) => ((corners[a]?.[i] ?? 0) + (corners[b]?.[i] ?? 0)) / 2),
    ),
  ]
  return [
    "*NODE, NSET=NALL",
    ...nodes.map((p, i) => `${i + 1}, ${p.join(", ")}`),
    "*ELEMENT, TYPE=C3D10, ELSET=EALL",
    "1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10",
    "*MATERIAL, NAME=M",
    "*ELASTIC",
    "70000, 0.3",
    "*SOLID SECTION, ELSET=EALL, MATERIAL=M",
    "*BOUNDARY",
    "1, 1, 3",
    "2, 2, 3",
    "3, 1",
    "3, 3",
    "*STEP",
    "*STATIC",
    "*CLOAD",
    "4, 3, 10.",
    "*NODE FILE",
    "U",
    "*EL FILE",
    "S",
    extra,
    "*END STEP",
    "",
  ].join("\n")
}
