// SOURCING: @tanstack/react-query (server state for the schema register and its records through ./api: infinite record pages, optimistic cell writes with rollback over every cached copy of a class's rows through setQueriesData/getQueriesData, schema writes that re-read the model)
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useReducer } from 'react'
import { isSignedOut } from '@/lib/theorem/client'
import * as api from './api'
import { recordTitle, resolveObjectType } from './model'
import type {
  DataModel,
  ObjectType,
  ObjectTypeInput,
  PinRequest,
  RecordPage,
  RecordRow,
} from './contract'

const RECORDS = ['theorem', 'records'] as const
// The CRM mode keeps the same saved records under keys of its own
// (components/crm/queries); a write here makes its copies stale.
const CRM = ['theorem', 'crm'] as const
export const recordKeys = {
  /** The model without what is only observed: what every surface but the Data Model page reads. */
  model: [...RECORDS, 'model'] as const,
  /**
   * The model with the shapes and relations the graph holds that no class
   * declares. Nested under `model`, so invalidating `model` reaches both
   * answers (and only an active one is read again).
   */
  observedModel: [...RECORDS, 'model', 'observed'] as const,
  rows: (nodeLabel: string) => [...RECORDS, 'rows', nodeLabel] as const,
  record: (id: string) => [...RECORDS, 'record', id] as const,
}

const retry = (failures: number, error: unknown) =>
  !isSignedOut(error) && failures < 1

/** Whether records can be written here; undefined until the schema answers. */
export const useRecordWrites = () =>
  useQuery({
    queryKey: [...RECORDS, 'writes'],
    queryFn: api.readRecordWritesServed,
    staleTime: 5 * 60_000,
    retry,
  }).data

/**
 * The declared classes, with their counts and how records drift from them.
 * Theorem scans the graph for undeclared shapes only when asked, which takes
 * seconds on a large vault, so nothing but the Data Model page asks.
 */
export const useDataModel = () =>
  useQuery({
    queryKey: recordKeys.model,
    queryFn: () => api.readDataModel(false),
    staleTime: 30_000,
    retry,
  })

/** The Data Model page's read: the same model, with what is seen in the graph and not declared. */
export const useObservedDataModel = () =>
  useQuery({
    queryKey: recordKeys.observedModel,
    queryFn: () => api.readDataModel(true),
    staleTime: 30_000,
    retry,
  })

/** Declared types, live ones first by label; retired types stay out of views. */
export function activeObjectTypes(model: DataModel | undefined) {
  return (model?.objectTypes ?? [])
    .filter((type) => !type.retired)
    .sort((a, b) => a.label_plural.localeCompare(b.label_plural))
}

type Pages = InfiniteData<RecordPage, string | undefined>

export const useRecords = (objectType: ObjectType | undefined) =>
  useInfiniteQuery({
    queryKey: recordKeys.rows(objectType?.node_label ?? ''),
    queryFn: ({ pageParam }) =>
      api.readClassPage(objectType!.object_type_id, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.cursor,
    enabled: !!objectType,
    staleTime: 15_000,
    retry,
  })

export const flattenRows = (data: { pages: RecordPage[] } | undefined) =>
  data?.pages.flatMap((page) => page.rows) ?? []

/**
 * Loads the rows of every type a type's relations point at, and names a
 * related id from them. The returned function changes when a target's rows
 * arrive, so sorting and filtering by related titles re-run.
 */
export function useRelationTitleOf(
  model: DataModel | undefined,
  objectType: ObjectType | undefined,
) {
  const client = useQueryClient()
  const targets = useMemo(() => {
    const found = new Map<string, ObjectType>()
    for (const field of objectType?.fields ?? []) {
      if (field.field_type.kind !== 'relation') continue
      const target = resolveObjectType(
        model,
        field.field_type.target_object_type_id,
      )
      if (target) found.set(field.key, target)
    }
    return found
  }, [model, objectType])
  const [version, bump] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    const labels = new Set([...targets.values()].map((t) => t.node_label))
    for (const target of new Map(
      [...targets.values()].map((t) => [t.node_label, t]),
    ).values())
      void client.prefetchInfiniteQuery({
        queryKey: recordKeys.rows(target.node_label),
        queryFn: ({ pageParam }) =>
          api.readClassPage(target.object_type_id, pageParam),
        initialPageParam: undefined as string | undefined,
        staleTime: 15_000,
      })
    return client.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey
      if (
        event.type === 'updated' &&
        key[2] === 'rows' &&
        labels.has(String(key[3])) &&
        event.action.type === 'success'
      )
        bump()
    })
  }, [client, targets])

  return useCallback(
    (fieldKey: string, id: string) => {
      void version
      const target = targets.get(fieldKey)
      if (!target) return id
      const row = flattenRows(
        client.getQueryData<Pages>(recordKeys.rows(target.node_label)),
      ).find((r) => r.id === id)
      return row ? recordTitle(target, row) : id
    },
    [client, targets, version],
  )
}

/** A record from whatever page holds it, else read on its own. */
export function useRecord(objectType: ObjectType | undefined, id: string) {
  const client = useQueryClient()
  return useQuery({
    queryKey: recordKeys.record(id),
    queryFn: async () => {
      const held = objectType
        ? flattenRows(
            client.getQueryData<Pages>(recordKeys.rows(objectType.node_label)),
          ).find((row) => row.id === id)
        : undefined
      return held ?? (await api.readRecord(id)) ?? null
    },
    // A pane that holds no record (a library) passes no id; there is nothing to read.
    enabled: id !== '',
    retry,
  })
}

/**
 * Apply `change` to every cached copy of a type's rows: the register's own
 * pages, and each library, collection and every-object read kept under the
 * same prefix, paged or not. A board move shows in the library at once.
 */
function editRows(
  client: QueryClient,
  nodeLabel: string,
  change: (rows: RecordRow[]) => RecordRow[],
) {
  client.setQueriesData<unknown>(
    { queryKey: recordKeys.rows(nodeLabel) },
    (data: unknown) => {
      if (!data || typeof data !== 'object') return data
      if ('pages' in data && Array.isArray(data.pages))
        return {
          ...data,
          pages: (data as Pages).pages.map((page) => ({
            ...page,
            rows: change(page.rows),
          })),
        }
      if ('rows' in data && Array.isArray(data.rows))
        return { ...data, rows: change(data.rows as RecordRow[]) }
      return data
    },
  )
}

type Copies = Array<[QueryKey, unknown]>

/** Every cached copy of a type's rows, to put back when a write fails. */
const copiesOf = (client: QueryClient, nodeLabel: string): Copies =>
  client.getQueriesData({ queryKey: recordKeys.rows(nodeLabel) })

const putBack = (client: QueryClient, copies: Copies | undefined) => {
  for (const [key, data] of copies ?? []) client.setQueryData(key, data)
}

/**
 * Re-reads the library's, collections' and every-object reads of a type: all
 * under its prefix but the register's own pages, which keep a new row where
 * Add New put it.
 */
function refreshScopes(client: QueryClient, nodeLabel: string) {
  const prefix = recordKeys.rows(nodeLabel)
  return client.invalidateQueries({
    queryKey: prefix,
    predicate: (query) => query.queryKey.length > prefix.length,
  })
}

/** A new row lands on the last page, so it shows where Add New is. */
function appendRow(client: QueryClient, nodeLabel: string, row: RecordRow) {
  client.setQueryData<Pages>(recordKeys.rows(nodeLabel), (data) => {
    if (!data?.pages.length) return data
    if (data.pages.some((page) => page.rows.some((r) => r.id === row.id)))
      return data
    const pages = [...data.pages]
    const last = pages[pages.length - 1]!
    pages[pages.length - 1] = { ...last, rows: [...last.rows, row] }
    return { ...data, pages }
  })
}

export function useUpdateRecord(objectType: ObjectType) {
  const client = useQueryClient()
  const rowsKey = recordKeys.rows(objectType.node_label)
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string
      patch: Record<string, unknown>
    }) => api.updateRecord(objectType.object_type_id, id, patch),
    onMutate: async ({ id, patch }) => {
      await client.cancelQueries({ queryKey: rowsKey })
      const copies = copiesOf(client, objectType.node_label)
      const record = client.getQueryData<RecordRow | null>(
        recordKeys.record(id),
      )
      const apply = (row: RecordRow) =>
        row.id === id ? { ...row, values: { ...row.values, ...patch } } : row
      editRows(client, objectType.node_label, (rows) => rows.map(apply))
      if (record) client.setQueryData(recordKeys.record(id), apply(record))
      return { copies, record }
    },
    onError: (_error, { id }, context) => {
      putBack(client, context?.copies)
      if (context?.record)
        client.setQueryData(recordKeys.record(id), context.record)
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: CRM })
      void refreshScopes(client, objectType.node_label)
    },
  })
}

export function useCreateRecord(objectType: ObjectType) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (values: Record<string, unknown>) =>
      api.createRecord(objectType.object_type_id, values),
    onSuccess: (row) => {
      appendRow(client, objectType.node_label, row)
      // The model's record counts are now one short.
      void client.invalidateQueries({ queryKey: recordKeys.model })
      void client.invalidateQueries({ queryKey: CRM })
      // A library or board filtered or sorted by Theorem places it itself.
      void refreshScopes(client, objectType.node_label)
    },
  })
}

export function useDeleteRecords(objectType: ObjectType) {
  const client = useQueryClient()
  const rowsKey = recordKeys.rows(objectType.node_label)
  return useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids)
        await api.deleteRecord(objectType.object_type_id, id)
    },
    onMutate: async (ids) => {
      await client.cancelQueries({ queryKey: rowsKey })
      const copies = copiesOf(client, objectType.node_label)
      const gone = new Set(ids)
      editRows(client, objectType.node_label, (rows) =>
        rows.filter((row) => !gone.has(row.id)),
      )
      return { copies }
    },
    onError: (_error, _ids, context) => putBack(client, context?.copies),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: recordKeys.model })
      void client.invalidateQueries({ queryKey: CRM })
      void refreshScopes(client, objectType.node_label)
    },
  })
}

/** Schema writes re-read the model; the records keep their cache. */
function useSchemaWrite<TArgs, TResult>(
  run: (args: TArgs) => Promise<TResult>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSettled: () =>
      void client.invalidateQueries({ queryKey: recordKeys.model }),
  })
}

export const useDeclareObjectType = () =>
  useSchemaWrite(
    ({ input, anchor }: { input: ObjectTypeInput; anchor?: string }) =>
      api.declareObjectType(input, anchor),
  )

export const usePinObserved = () =>
  useSchemaWrite((request: PinRequest) => api.pinObserved(request))

export const useRetireObjectType = () =>
  useSchemaWrite((objectTypeId: string) => api.retireObjectType(objectTypeId))
