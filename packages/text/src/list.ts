import { type ResultsListed, formatCount } from "@loadpath/contracts"

/*
 * A results.list table as an agent or a terminal reads it: its notes, then the CSV (units in the
 * header). A JSON table is named by its columns, since the caller asked for the rows as data.
 */

const header = (c: ResultsListed["columns"][number]) =>
  c.unit === "" ? c.label : `${c.label} (${c.unit})`

export const formatListed = (l: ResultsListed): string =>
  [
    ...l.notes,
    l.format === "csv"
      ? l.csv
      : `${formatCount(l.count)} ${l.count === 1 ? "row" : "rows"}: ${l.columns.map(header).join(", ")}.`,
  ].join("\n")
