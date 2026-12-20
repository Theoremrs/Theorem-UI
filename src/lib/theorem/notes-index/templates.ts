// SOURCING: the SDK's schema.templates client for the schema register's template application route, the SDK's files().search for the templates of a class (the `[template_for:Class]` property operator of the Files search), createRecord and copyNote (importNote for a legacy note) for the copy a template is saved as (as objects/views/duplicate makes copies), declareObjectType (records/api) to set a class's default, @tanstack/react-query. Contract: docs/plans/notes-port/contracts.md, "Schema register additions" (templates).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createRecord, declareObjectType } from '@/components/records/api'
import type { ObjectType } from '@/components/records/contract'
import { recordItemId } from '@/components/records/model'
import { recordKeys } from '@/components/records/queries'
import { toInput } from '@/components/records/schema-edit'
import type { ObjectEntry } from '@/lib/objects/library'
import { mutate, theorem } from '@/lib/theorem/client'
import type { Theorem } from '@/lib/theorem/client'
import {
  copyNote,
  importNote,
  isPageNote,
  fetchNote,
  noteLibraryKey,
  primeNote,
} from '@/lib/theorem/notes'

const SCHEMA = 'theorem-files/1'

export type TemplateChoice = { id: string; title: string }

/** What applying a template made: a document or a record, by the ids Theorem gives. */
export type Applied = Theorem.TemplateApplication

/** The ref to open for what a template made: its document, or its record. */
export const openedRef = (
  type: ObjectType,
  made: Pick<Applied, 'object_id' | 'document_id'>,
) => made.document_id ?? recordItemId(type, made.object_id)

/** The class's default template, when it names one. */
export const defaultTemplateOf = (type: Pick<ObjectType, 'extensions'>) =>
  (type as { default_template?: string }).default_template || undefined

/** The templates of a class: notes and records that carry `template_for: <Class>`. */
export async function templatesFor(
  className: string,
): Promise<TemplateChoice[]> {
  const page = await theorem().files.search({
    schema: SCHEMA,
    query: `[template_for:${className}]`,
    limit: 50,
  })
  return (
    page.hits as Array<{ entryId?: string; title: string; path: string }>
  ).flatMap((hit) =>
    hit.entryId
      ? [{ id: hit.entryId.replace(/^doc:/, ''), title: hit.title }]
      : [],
  )
}

export const useTemplates = (className: string | undefined) =>
  useQuery({
    queryKey: ['theorem', 'templates', className ?? ''],
    queryFn: () => templatesFor(className!),
    enabled: !!className,
    staleTime: 10_000,
  })

/**
 * Makes a new object from a template. Theorem copies the body with new block
 * ids, merges the properties, keeps references as links and expands the
 * variables; nothing in the new object points back at the template.
 */
export function applyTemplate(input: {
  templateId: string
  className: string
  title: string
  values?: Record<string, unknown>
}) {
  return mutate((headers) =>
    theorem().schema.templates.apply({
      ...headers,
      templateId: input.templateId,
      class: input.className,
      title: input.title,
      values: input.values ?? {},
      // Date variables expand in the writer's own day.
      utcOffsetMinutes: -new Date().getTimezoneOffset(),
    }),
  )
}

export const useApplyTemplate = () => {
  const client = useQueryClient()
  return useMutation({
    mutationFn: applyTemplate,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: noteLibraryKey })
      void client.invalidateQueries({ queryKey: recordKeys.model })
      void client.invalidateQueries({
        queryKey: ['theorem', 'records', 'rows'],
      })
    },
  })
}

/** Sets or clears a class's default template (the declaration's `default_template`). */
export function useSetDefaultTemplate(type: ObjectType) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (templateId: string | undefined) =>
      declareObjectType(
        {
          ...toInput(type),
          default_template: templateId ?? null,
        } as ReturnType<typeof toInput>,
        type.content_anchor,
      ),
    onSettled: () => client.invalidateQueries({ queryKey: recordKeys.model }),
  })
}

// ----------------------------------------------------------- save as

/** `markdown` carrying `template_for: <class>` in its frontmatter. */
export function withTemplateFor(markdown: string, className: string) {
  const line = `template_for: ${className}`
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown)
  if (!front) return `---\n${line}\n---\n${markdown}`
  const body = front[1]!
    .split(/\r?\n/)
    .filter((l) => !/^template_for\s*:/.test(l))
  return `---\n${[...body, line].join('\n')}\n---\n${markdown.slice(front[0].length)}`
}

/**
 * Copies an object into a template of its class: a note is copied with the
 * `template_for` property, a record through create_one with the same value.
 * The source is not touched and the copy is not linked to it.
 */
export async function saveAsTemplate(
  entry: ObjectEntry,
  client?: ReturnType<typeof useQueryClient>,
): Promise<string> {
  const className = entry.cls.type.name_singular
  if (entry.documentId && entry.cls.native === 'page') {
    const source = await fetchNote(entry.documentId)
    // A page keeps its blocks; pages hold no properties yet, so `template_for` waits on the server (plan §20).
    const note = isPageNote(source)
      ? await copyNote(source)
      : await importNote(withTemplateFor(source.markdown, className))
    if (client) {
      primeNote(client, note)
      void client.invalidateQueries({ queryKey: noteLibraryKey })
      void client.invalidateQueries({ queryKey: ['theorem', 'templates'] })
    }
    return note.documentId
  }
  if (!entry.record || entry.cls.native)
    throw new Error(
      `A ${entry.cls.label.toLowerCase()} is made by the agent, not copied here.`,
    )
  const { type } = entry.cls
  const system = new Set(type.fields.filter((f) => f.system).map((f) => f.key))
  const values = Object.fromEntries(
    Object.entries(entry.record.values).filter(
      ([key, value]) => !system.has(key) && key !== 'id' && value !== undefined,
    ),
  )
  values.template_for = className
  const row = await createRecord(type.object_type_id, values)
  void client?.invalidateQueries({ queryKey: recordKeys.rows(type.node_label) })
  void client?.invalidateQueries({ queryKey: ['theorem', 'templates'] })
  return row.id
}
