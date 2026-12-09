import {
  type BodyId,
  type ContactSet,
  type Interface,
  type LoadpathError,
  CONTACT_KIND,
  commandText,
  loadpathError,
} from "@loadpath/contracts"
import { listWords } from "@loadpath/text"
import { Result } from "effect"
import { bodyWords } from "./body-words"
import { interfacesBetween, kindFits } from "./connections"
import type { LoadedGeometry } from "./features"
import { type ItemOf, type Study, type Target, itemsOf, targetFaces } from "./model"

/*
 * contact.set: which interface the two sides name, whether the kind fits it, and which earlier
 * connection it replaces (one item per interface).
 */

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/** The bodies a side touches: those with any of its faces. */
const bodiesOf = (geometry: LoadedGeometry, side: Target): readonly BodyId[] => {
  const faces = new Set(targetFaces(side))
  return geometry.index.bodies.filter((b) => b.faces.some((f) => faces.has(f))).map((b) => b.id)
}

/** "The steel block meets the larger body", or "The steel block meets nothing", per body of a side. */
const meetsWords = (geometry: LoadedGeometry, side: Target): string =>
  bodiesOf(geometry, side)
    .map((id) => {
      const others = geometry.index.interfaces.flatMap((i) =>
        i.bodies[0] === id ? [i.bodies[1]] : i.bodies[1] === id ? [i.bodies[0]] : [],
      )
      const words = bodyWords(geometry, id)
      return others.length === 0
        ? `${capital(words)} meets no other part.`
        : `${capital(words)} meets ${listWords(others.map((o) => bodyWords(geometry, o)))}.`
    })
    .join(" ")

const sideWords = (geometry: LoadedGeometry, side: Target): string =>
  listWords(bodiesOf(geometry, side).map((id) => bodyWords(geometry, id)))

/** The interface a contact.set names, or why it names none, or several. */
export const interfaceNamed = (
  geometry: LoadedGeometry,
  command: ContactSet,
  sides: readonly [Target, Target],
): Result.Result<Interface, LoadpathError> => {
  const found = interfacesBetween(geometry, sides)
  const [only, ...more] = found
  const pair = `${capital(sideWords(geometry, sides[0]))} and ${sideWords(geometry, sides[1])}`
  if (only === undefined)
    return Result.fail(
      loadpathError(
        "NoInterface",
        `${pair} do not meet, so there is nothing to join. ${meetsWords(geometry, sides[0])} ${meetsWords(geometry, sides[1])}`,
        `Name two parts that meet; ${commandText({ cmd: "study.check" })} lists every pair that meets.`,
      ),
    )
  if (more.length > 0)
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `${pair} meet in ${found.length} places; a connection joins one pair of parts.`,
        "Name one part on each side, e.g. by its handle (body1, body2).",
      ),
    )
  const misfit = kindFits(only, command.kind)
  if (misfit === null) return Result.succeed(only)
  return Result.fail(
    loadpathError(
      misfit.later ? "KindNotAvailable" : "InvalidCommand",
      `Cannot set ${CONTACT_KIND[command.kind].noun} between ${sideWords(geometry, sides[0])} and ${sideWords(geometry, sides[1])}: ${misfit.why}.`,
      misfit.later
        ? "Leave the pair as Loadpath set it, or change the CAD."
        : `Set another kind; ${commandText({ cmd: "study.check" })} proposes one for each pair.`,
    ),
  )
}

/** The connections an item on `named` replaces: every earlier one on the same interface. */
export const replacedBy = (
  study: Study,
  geometry: LoadedGeometry,
  named: Interface,
): readonly ItemOf<"contact">[] =>
  itemsOf(study, "contact").filter((item) => {
    const [a, b] = item.targets
    if (a === undefined || b === undefined || a.status === "lost" || b.status === "lost")
      return false
    return interfacesBetween(geometry, [a, b]).some((i) => i.id === named.id)
  })
