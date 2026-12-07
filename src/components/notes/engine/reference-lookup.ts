// SOURCING: the same owners the Notes surface's `@` reads.
//
// Documents v2 `list` with its server-side `query` search (the call
// `lib/objects/scoped.ts` makes for a document page), the register's own
// `find_many` record verb with `recordQuery` (the call it makes for a record
// class), the class registry's non-native classes (its filter), and the SDK
// client `lib/theorem/client` -- so `@` in the engine offers the objects the
// Markdown editor's `@` offers, read the same way, without a second index.
//
// The one shape this file adds is the target: a document by its `documentId`, a
// record by its node id beside the class it belongs to. That is what the
// canonical `reference` mark carries as JSON, and it is the identity the graph
// owner uses.
import { useMemo } from 'react'
import type { Reference } from '@theorem/loro-editorjs'
import { findRecords } from '@/components/records/api'
import { recordTitle } from '@/components/records/model'
import { SCHEMA } from '@/lib/objects/library'
import type { ObjectClass } from '@/lib/objects/classes'
import { recordQuery } from '@/lib/objects/scoped'
import { useClassRegistry } from '@/lib/objects/register'
import { theorem } from '@/lib/theorem/client'
import { isRetired } from '@/lib/theorem/notes'

/** How many objects one keystroke offers. */
export const REFERENCE_LIMIT = 8

/** One thing `@` can point at. */
export interface ReferenceCandidate {
  /** The text the reference covers: the object's title. */
  readonly label: string
  /** What picking it says beside the title (`Note`, `Person`). */
  readonly detail?: string
  /** The node it names. */
  readonly target: Reference
}

/**
 * What `@` asks the host for.
 *
 * A lookup rather than a list, because a person types while the results are
 * still being read: the tool re-asks on every keystroke and shows what came
 * back. A host with no lookup (a bare binding, a component test) passes none,
 * and `@` simply stays the character that was typed.
 */
export interface ReferenceLookup {
  readonly search: (query: string) => Promise<readonly ReferenceCandidate[]>
}

/**
 * The object lookup, over the classes this workspace declares.
 *
 * Documents are read with `query` (Theorem's own search) and records through
 * each non-native class's `find_many`, which is exactly what the Notes library
 * and the Markdown editor's `@` read. Nothing is filtered twice: the owner's
 * search decides the match, this only puts the two owners' answers in one list,
 * documents first, and stamps each with the identity the reference carries.
 *
 * A failed read says nothing rather than guessing: a lookup that cannot reach
 * an owner offers what it could read, and the person's `@query` stays their
 * text.
 */
export function createObjectLookup(
  classes: readonly ObjectClass[],
): ReferenceLookup {
  return {
    async search(query: string): Promise<readonly ReferenceCandidate[]> {
      const search = query.trim()
      const [documents, records] = await Promise.all([
        searchDocuments(search),
        searchRecords(classes, search),
      ])
      return [...documents, ...records].slice(0, REFERENCE_LIMIT)
    },
  }
}

/** The saved documents one search names, as reference targets. */
async function searchDocuments(
  search: string,
): Promise<readonly ReferenceCandidate[]> {
  try {
    const page = await theorem().documents.list({
      schema: SCHEMA,
      limit: REFERENCE_LIMIT,
      includeAgentEncoded: false,
      ...(search.length > 0 ? { query: search } : {}),
    })
    return page.documents
      .filter((summary) => !isRetired(summary))
      .map((summary) => ({
        label: summary.title.trim() || 'Untitled',
        detail: 'Note',
        target: { type: 'document', id: summary.documentId },
      }))
  } catch {
    return []
  }
}

/** The records one search names, across every non-native class. */
async function searchRecords(
  classes: readonly ObjectClass[],
  search: string,
): Promise<readonly ReferenceCandidate[]> {
  const out: ReferenceCandidate[] = []
  for (const cls of classes.filter((candidate) => !candidate.native)) {
    try {
      const page = await findRecords(cls.id, {
        ...recordQuery(cls.type, search, 'updated'),
        limit: REFERENCE_LIMIT,
      })
      for (const row of page.rows)
        out.push({
          label: recordTitle(cls.type, row),
          detail: cls.label,
          target: {
            type: 'record',
            id: row.id,
            class: cls.type.name_singular,
          },
        })
    } catch {
      // One class that cannot be read does not hide the others.
    }
  }
  return out
}

/**
 * The app's lookup: the object search over the effective class registry.
 *
 * The classes come from the register (`useClassRegistry`), so a class the
 * workspace declares is offered with no code change, and a workspace with none
 * offers its documents.
 */
export function useReferenceLookup(): ReferenceLookup {
  const { registry } = useClassRegistry()
  return useMemo(() => createObjectLookup(registry.workspace), [registry])
}
