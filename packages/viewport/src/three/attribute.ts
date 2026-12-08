import { BufferAttribute, type BufferGeometry } from "three"

/**
 * A float attribute this package built on `geometry` (position, displacement, scalar, ...), with
 * its array to write in place. Missing, interleaved or not float: a bug, so it throws.
 */
export const floatAttribute = (
  geometry: BufferGeometry,
  name: string,
): { readonly attribute: BufferAttribute; readonly array: Float32Array } => {
  const attribute: unknown = geometry.getAttribute(name)
  if (!(attribute instanceof BufferAttribute) || !(attribute.array instanceof Float32Array))
    throw new Error(`The geometry has no float attribute "${name}".`)
  return { attribute, array: attribute.array }
}
