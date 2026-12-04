import { formatSelector } from "@loadpath/contracts"
import { type Target, targetFaces as faces } from "../src"

export { attachGeometry, itemsOf } from "../src"

export const targetFaces = (target: Target | undefined) =>
  target === undefined ? [] : faces(target)
export const formatSelectorOf = (target: Target | undefined) =>
  target === undefined ? "" : formatSelector(target.selector)
