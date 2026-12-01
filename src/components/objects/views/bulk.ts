// SOURCING: the register's record verbs (components/records/api invokeRecordVerb: update_one, delete_one, change_class and merge_records from the schema register) sent as aliased fields of ONE GraphQL mutation through lib/theorem/graphql and lib/theorem/client's mutate (CSRF and an idempotency key), and @tanstack/react-query for the cache; the register has no many-at-once verb, so the batch is the request, not the verb. NP-TYPE-06
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { recordKeys } from '@/components/records/queries'
import { mutate } from '@/lib/theorem/client'
import { graphql } from '@/lib/theorem/graphql'
import type { ObjectEntry } from '@/lib/objects/library'
import { isEmpty } from './query'

/** One register verb on one record. */
export type BatchCall = {
  typeId: string
  /** The graph label of the class, whose cached rows the call makes stale. */
  label: string
  verb: 'update_one' | 'delete_one' | 'change_class' | 'merge_records'
  input: Record<string, unknown>
}

export type BulkOp =
  | { kind: 'set'; field: string; value: unknown }
  | { kind: 'tag'; tag: string }
  | {
      kind: 'collection'
      collection: {
        id: string
        members: string[]
        typeId: string
        label: string
      }
    }
  | { kind: 'type'; to: { typeId: string; label: string; fields: string[] } }
  | { kind: 'delete' }

export type BulkPlan = {
  calls: BatchCall[]
  /** What puts every change back, in one batch. Absent when nothing can. */
  inverse?: BatchCall[]
  /** Objects the action does not apply to (no such property on their class). */
  skipped: number
}

const tagsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(String)
    : typeof value === 'string' && value
      ? value.split(',').map((t) => t.trim())
      : []

const normalTag = (tag: string) => tag.trim().replace(/^#/, '')

/**
 * What one action on a selection does, as register calls, and the calls that
 * undo it. Only records are written here: a Page's properties are its note's
 * frontmatter, which its own pane edits.
 */
export function planBulk(
  entries: readonly ObjectEntry[],
  op: BulkOp,
): BulkPlan {
  const records = entries.filter((e) => e.record && !e.cls.native)
  const skipped = entries.length - records.length
  const call = (
    entry: ObjectEntry,
    verb: BatchCall['verb'],
    input: Record<string, unknown>,
  ): BatchCall => ({
    typeId: entry.cls.id,
    label: entry.cls.type.node_label,
    verb,
    input: { ...input, id: entry.record!.id },
  })
  if (op.kind === 'collection') {
    const { collection } = op
    const members = [
      ...new Set([...collection.members, ...entries.map((e) => e.ref)]),
    ]
    const base = {
      typeId: collection.typeId,
      label: collection.label,
      verb: 'update_one' as const,
    }
    return {
      calls: [{ ...base, input: { id: collection.id, members } }],
      inverse: [
        { ...base, input: { id: collection.id, members: collection.members } },
      ],
      skipped: 0,
    }
  }
  if (op.kind === 'delete')
    return {
      calls: records.map((e) => call(e, 'delete_one', {})),
      skipped,
    }
  if (op.kind === 'type')
    return {
      // The id stays; a property the target also declares keeps its value.
      calls: records.map((e) =>
        call(e, 'change_class', {
          to_class: op.to.typeId,
          field_map: Object.fromEntries(
            Object.keys(e.record!.values)
              .filter((key) => op.to.fields.includes(key))
              .map((key) => [key, key]),
          ),
        }),
      ),
      // The record now belongs to the target, so the way back is asked of it.
      inverse: records.map((e) => ({
        ...call(e, 'change_class', {
          to_class: e.cls.id,
          field_map: Object.fromEntries(
            Object.keys(e.record!.values)
              .filter((key) => op.to.fields.includes(key))
              .map((key) => [key, key]),
          ),
        }),
        typeId: op.to.typeId,
        label: op.to.label,
      })),
      skipped,
    }
  // set and tag: the class must declare the property.
  const key = op.kind === 'set' ? op.field : 'tags'
  const has = records.filter((e) =>
    e.cls.type.fields.some((f) => f.key === key),
  )
  const next = (entry: ObjectEntry) => {
    if (op.kind === 'set') return op.value
    const tag = normalTag(op.tag)
    const held = tagsOf(entry.record!.values.tags)
    return held.includes(tag) ? held : [...held, tag]
  }
  const written = has.filter(
    (e) =>
      JSON.stringify(next(e)) !== JSON.stringify(e.record!.values[key] ?? null),
  )
  return {
    calls: written.map((e) => call(e, 'update_one', { [key]: next(e) })),
    inverse: written.map((e) =>
      call(e, 'update_one', {
        [key]: isEmpty(e.record!.values[key]) ? null : e.record!.values[key],
      }),
    ),
    skipped: entries.length - has.length,
  }
}

/** One mutation holding every call as an aliased field. */
export function batchDocument(calls: readonly BatchCall[]) {
  const variables: Record<string, unknown> = {}
  const params: string[] = []
  const fields = calls.map((call, i) => {
    params.push(`$t${i}: String!`, `$v${i}: String!`, `$i${i}: JSON!`)
    variables[`t${i}`] = call.typeId
    variables[`v${i}`] = call.verb
    variables[`i${i}`] = call.input
    return `r${i}: invokeRecordVerb(objectTypeId: $t${i}, verb: $v${i}, input: $i${i})`
  })
  return {
    query: `mutation Batch(${params.join(', ')}) { ${fields.join('\n')} }`,
    variables,
  }
}

/** Every call in one request to Theorem. */
export async function runBatch(calls: readonly BatchCall[]) {
  if (!calls.length) return
  const { query, variables } = batchDocument(calls)
  await mutate((headers) => graphql(query, variables, headers))
}

/** What the person did last, for the one Undo that puts it back. */
export type Done = { summary: string; inverse?: BatchCall[] }

/**
 * Runs bulk actions: each is one request, and the last one can be undone
 * with one more. The rows of every class touched are read again after.
 */
export function useBulk() {
  const client = useQueryClient()
  const [done, setDone] = useState<Done>()
  const refresh = useCallback(
    (calls: readonly BatchCall[]) => {
      for (const label of new Set(calls.map((c) => c.label)))
        void client.invalidateQueries({ queryKey: recordKeys.rows(label) })
      void client.invalidateQueries({ queryKey: recordKeys.model })
    },
    [client],
  )
  const run = useMutation({
    mutationFn: async ({
      plan,
      summary,
    }: {
      plan: BulkPlan
      summary: string
    }) => {
      await runBatch(plan.calls)
      return { plan, summary }
    },
    onSuccess: ({ plan, summary }) => {
      refresh([...plan.calls, ...(plan.inverse ?? [])])
      setDone({ summary, inverse: plan.inverse })
    },
  })
  const undo = useMutation({
    mutationFn: async (batch: BatchCall[]) => runBatch(batch),
    onSuccess: (_x, batch) => {
      refresh(batch)
      setDone(undefined)
    },
  })
  return {
    run: run.mutateAsync,
    undo: () => done?.inverse && undo.mutate(done.inverse),
    done,
    dismiss: () => setDone(undefined),
    pending: run.isPending || undo.isPending,
    error: run.error ?? undo.error,
  }
}
