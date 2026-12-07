// SOURCING: none: opening a package (TR-17/18) — the one place authored code
// runs, and it runs on a package that has already been validated. Each object's
// state is read by ITS definition's codec, migrated by that codec's declared
// steps; the scene is then a construction, ready to be acted on, with the
// relationships the package carried and the revision it was saved at.
//
// A state any part of which cannot be read refuses the WHOLE open, with the
// reason, and the package's bytes are untouched: a half-read scene is worse than
// a scene that was not opened. Nothing is written back, and nothing of the
// original page, conversation or session is consulted.
import { Construction } from '../construction'
import type { RestoredObject } from '../construction'
import { readState, writeState } from '../codec'
import { reasonOf, refuse } from '../refusal'
import type { Reason } from '../refusal'
import type { AnyDefinition, Relationship } from '../types'
import type { ArtifactSourceRef, BuildRef } from '@theorem/runtime'
import type { ImportedPackage } from './schema'

/** What opening a package found. */
export type OpenedPackage =
  | {
      status: 'opened'
      /** The scene at the revision it was saved at, ready to be acted on. */
      construction: Construction
      /** What each object's codec had to migrate to read it. */
      migrations: Array<{ object: string; from: string; to: string }>
    }
  | { status: 'refused'; reason: Reason }

/**
 * The package's scene, as a construction the caller's definitions give meaning
 * to. The definitions are the caller's own: a package names a definition by id
 * and the version it was written at, and the codec the caller has now is what
 * reads the state (migrating it where the codec declares how).
 */
export async function openPackage(
  pkg: ImportedPackage,
  given: {
    /** The definitions as their author declares them now. */
    definitions: ReadonlyArray<AnyDefinition>
    /** The artifact revision the opened scene's calls keep results under. */
    source: ArtifactSourceRef
    build?: BuildRef['id']
    /** Registers the artifact's operations on the opened scene. */
    register?: (construction: Construction) => void
  },
): Promise<OpenedPackage> {
  try {
    const definitions = new Map(
      given.definitions.map((definition) => [definition.id, definition]),
    )
    const restore: Array<RestoredObject> = []
    const migrations: Array<{ object: string; from: string; to: string }> = []
    for (const object of pkg.state.construction.objects) {
      const definition = definitions.get(object.definition.id)
      if (!definition)
        throw refuse(
          'unknown-definition',
          `${object.id} is ${object.definition.id}@${object.definition.version}, which this reader does not have.`,
          { object: object.id, definition: object.definition.id },
        )
      const read = readState(definition.state.codec, object.state)
      if (read.status === 'refused')
        throw refuse(read.reason.code, `${object.id}: ${read.reason.message}`, {
          object: object.id,
          codec: read.reason.code,
        })
      if (read.status === 'migrated')
        migrations.push({ object: object.id, from: read.from, to: read.to })
      restore.push({
        id: object.id,
        // The object is the definition the caller has NOW: what an older version
        // was is provenance, and its state has been migrated above.
        definition: { id: definition.id, version: definition.version },
        slot: object.slot,
        revision: object.revision,
        state: writeState(definition.state.codec, read.state).value,
      })
    }

    // The scene's three graphs are part of what it is, so they are restored with
    // it rather than added after: a package that carried a tie reopens joined.
    const relationships: Array<Relationship> = [
      ...pkg.state.relationships.containment,
      ...pkg.state.relationships.constraints,
      ...pkg.state.relationships.connections,
    ]
    const construction = new Construction({
      definitions: given.definitions,
      source: given.source,
      ...(given.build && { build: given.build }),
      restore,
      // What the scene had taken out stays taken out, and the definitions an
      // extract act saved stay saved: a package that carried them does not hand
      // an identity to a new object or forget a declared sub-construction.
      ...(pkg.state.construction.tombstones && {
        retired: structuredClone(pkg.state.construction.tombstones),
      }),
      ...(pkg.state.construction.definitions && {
        declare: structuredClone(pkg.state.construction.definitions),
      }),
      ...(relationships.length > 0 && {
        related: structuredClone(relationships),
      }),
    })
    given.register?.(construction)
    return { status: 'opened', construction, migrations }
  } catch (error) {
    return { status: 'refused', reason: reasonOf(error) }
  }
}
