import { describe, expect, it } from "vitest"
import { RESULT_FIELD_PRESENTATION, type ResultFieldKey, plotName, plotTitle } from "../src/fields"

/*
 * Plot names are read by people: in the legend's tooltip, the study tree and every rendered
 * picture's title. A render of the sample was titled "Robot arm link · Stress1 (-vonMises-)": the
 * field's id and SolidWorks' dash notation, not words.
 */

const FIELDS = Object.keys(RESULT_FIELD_PRESENTATION) as ResultFieldKey[]

/** Words that are code, not English: a field key, or any camelCase token. */
const codeIn = (text: string): readonly string[] => [
  ...FIELDS.filter((key) => /[A-Z]/.test(key) && text.includes(key)),
  ...(text.match(/\b[a-z]+[A-Z]\w*\b/g) ?? []),
]

describe("plot names", () => {
  it.each(FIELDS)("%s is named in words, with its note in plain parentheses", (field) => {
    for (const text of [plotName(field), plotTitle("Robot arm link", field)]) {
      expect(codeIn(text)).toEqual([])
      expect(text).not.toMatch(/\(-|-\)/)
    }
  })

  it("titles von Mises stress as people write it", () => {
    expect(plotTitle("Robot arm link", "vonMises")).toBe("Robot arm link · Stress1 (von Mises)")
  })
})
