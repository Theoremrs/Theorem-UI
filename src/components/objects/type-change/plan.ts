// SOURCING: views/bulk (BatchCall, BulkPlan and its one-request runner and Undo: a Change type or a Merge is a plan of register calls like any bulk action). The verbs are the schema register's change_class and merge_records (docs/plans/notes-port/contracts.md, "Schema register additions"). NP-TYPE-01, NP-TYPE-02
import type { FieldSpec } from '@/components/records/contract'
import type { BatchCall, BulkPlan } from '@/components/objects/views/bulk'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'

/** The id the register knows an object by: a record's id, or a document's. */
export const idOf = (entry: ObjectEntry) =>
  entry.record?.id ?? entry.documentId ?? entry.ref

/** The properties an object can move: the ones its class declares itself. */
export const movable = (cls: ObjectClass): FieldSpec[] =>
  cls.type.fields.filter((f) => !f.system)

const normal = (text: string) => text.trim().toLowerCase()

/**
 * Where each property goes by default: the target property with the same key,
 * else the same label. A property with no match is left out of the map, and
 * its value moves to Previous fields.
 */
export function suggestMap(
  from: readonly FieldSpec[],
  to: readonly FieldSpec[],
): Record<string, string> {
  const map: Record<string, string> = {}
  const taken = new Set<string>()
  for (const field of from) {
    const match =
      to.find((t) => t.key === field.key && !taken.has(t.key)) ??
      to.find(
        (t) => normal(t.label) === normal(field.label) && !taken.has(t.key),
      )
    if (!match) continue
    map[field.key] = match.key
    taken.add(match.key)
  }
  return map
}

/** The map with every unset or unknown source dropped: what is sent. */
export const cleanMap = (map: Record<string, string>) =>
  Object.fromEntries(Object.entries(map).filter(([, to]) => to))

const classCall = (
  cls: ObjectClass,
  verb: BatchCall['verb'],
  input: Record<string, unknown>,
): BatchCall => ({
  typeId: cls.id,
  label: cls.type.node_label,
  verb,
  input,
})

/**
 * Moving one object to another class keeps its id, links and backlinks. The
 * way back asks the target to change it to the first class with the map
 * turned around; values the map left out wait in Previous fields and return
 * with the object's own values on the way back.
 */
export function planChangeType(
  entry: ObjectEntry,
  to: ObjectClass,
  map: Record<string, string>,
): BulkPlan {
  const field_map = cleanMap(map)
  const id = idOf(entry)
  return {
    calls: [
      classCall(entry.cls, 'change_class', { id, to_class: to.id, field_map }),
    ],
    inverse: [
      classCall(to, 'change_class', {
        id,
        to_class: entry.cls.id,
        field_map: Object.fromEntries(
          Object.entries(field_map).map(([from, target]) => [target, from]),
        ),
      }),
    ],
    skipped: 0,
  }
}

/**
 * Folds `other` into `keep`, which keeps its single values, fills its empty
 * ones from `other`, unions lists, appends `other`'s body, takes over its
 * links and retires it to the Trash. Theorem does the folding in one call;
 * the Trash is the way back.
 */
export const planMerge = (keep: ObjectEntry, other: ObjectEntry): BulkPlan => ({
  calls: [
    classCall(keep.cls, 'merge_records', {
      keep: idOf(keep),
      other: idOf(other),
    }),
  ],
  skipped: 0,
})
