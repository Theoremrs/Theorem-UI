// SOURCING: crm/reference's recordReference (a record as the chat request's context reference) and the graph-object resource the composer's `@` mentions already send for a document (components/chat/composer-mentions).
//
// An `@` object in the Ask composer, as the context the thread's request carries.
import type { ComposerReference } from '@/components/chat/composer-references'
import { recordReference } from '@/components/crm/reference'
import type { ObjectEntry } from '@/lib/objects/library'

/** The context reference for `entry`: a record by its class and id, a document as a graph object. */
export function entryReference(entry: ObjectEntry): ComposerReference {
  if (entry.record)
    return recordReference(
      entry.cls.type.name_singular,
      entry.record.id,
      entry.title,
    )
  return {
    location: {
      resource: {
        kind: 'graph-object',
        objectId: entry.documentId ?? entry.ref,
        objectType: entry.cls.id,
      },
    },
    label: entry.title,
  }
}
