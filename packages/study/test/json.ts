import { Schema } from "effect"

/** JSON text, checked for the part of its shape a test reads. */
export const readJson = <T>(schema: Schema.Decoder<T>, text: string): T =>
  Schema.decodeUnknownSync(schema)(JSON.parse(text))

/** An object with these fields that keeps every other key, so a test can edit it and write it back. */
export const Open = <const F extends Schema.Struct.Fields>(fields: F) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Unknown)])

const Fields = Schema.Record(Schema.String, Schema.Unknown)
const FileItem = Open({
  id: Schema.String,
  command: Fields,
  target: Schema.optionalKey(Schema.NullOr(Fields)),
})
type FileItem = typeof FileItem.Type

/** A saved study with its items' raw JSON edited, as a hand-edited or older file has them. */
export const editFileItems = (text: string, edit: (item: FileItem) => FileItem): string => {
  const file = readJson(Open({ items: Schema.Array(FileItem) }), text)
  return JSON.stringify({ ...file, items: file.items.map(edit) })
}
