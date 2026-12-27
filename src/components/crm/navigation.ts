// SOURCING: the Index's place (components/index/navigation): the CRM lives in the Index, so a type's table is the Index view `default:records:<name>`, a record's page is `default:record:<name>/<id>`, and the record previewed beside a table is the Index's open item `record:<name>/<id>`; the table's filter and sort are the place's too, so Back and reload return to the same view. Opening a record is observed as the Index observes any item
import { useSearch } from '@tanstack/react-router'
import { useMemo } from 'react'
import { useExplorations } from './exploration-store'
import { hold, peek, release } from './held-state'
import { subjectRef } from './without'
import type { WithoutSubject } from './without'
import {
  indexSearch,
  useIndexNavigate,
  useMaybeIndexPlace,
} from '@/components/index/navigation'
import type { IndexSearch, TableSearch } from '@/components/index/navigation'
import { observer } from '@/components/index/observe'
import {
  ASK_ITEM_PREFIX,
  BELIEF_ITEM_PREFIX,
  RECORDS_PREFIX,
  REVIEW_VIEW_ID,
  SOURCES_VIEW_ID,
  SOURCE_ITEM_PREFIX,
  withoutViewId,
  dataModelViewId,
  parseRecordPageViewId,
  recordPageViewId,
  recordsViewId,
} from '@/components/index/programs'
import type { Scope } from '@/components/index/contract'
import type { ObjectType } from '@/components/records/contract'
import {
  RECORD_ITEM_PREFIX,
  parseRecordItemId,
  recordItemId,
} from '@/components/records/model'

const HOME: Scope = { kind: 'home' }

/** The Index search the CRM is drawn from: its place's, else the URL's. */
function useSearchHere(): IndexSearch {
  const place = useMaybeIndexPlace()
  const url = useSearch({ strict: false })
  return place?.search ?? indexSearch(url)
}

/** Where the CRM is: a type's table or one record's page, by the type's name. */
export function useCrmPlace(): { nameSingular?: string; recordId?: string } {
  const { view } = useSearchHere()
  const page = parseRecordPageViewId(view)
  if (page) return page
  if (view?.startsWith(RECORDS_PREFIX))
    return { nameSingular: view.slice(RECORDS_PREFIX.length) }
  return {}
}

export function useCrmNavigate() {
  const place = useMaybeIndexPlace()
  const url = useIndexNavigate()
  const navigate = place?.navigate ?? url
  const scope = place?.search.scope ?? HOME
  const viewId = place?.search.view
  return useMemo(() => {
    const opened = (subject: string) =>
      observer().record({
        kind: 'item_opened',
        scope,
        viewId,
        subjects: [subject],
      })
    return {
      openType: (type: ObjectType, options?: { replace?: boolean }) =>
        navigate.openView(recordsViewId(type.name_singular), HOME, {
          closeItem: true,
          replace: options?.replace,
        }),
      /** The type's fields in the data model, where they are added, renamed and retired. */
      openDataModel: (type: ObjectType) =>
        navigate.openView(dataModelViewId(type.name_singular), HOME, {
          closeItem: true,
        }),
      openRecord: (type: ObjectType, recordId: string) => {
        opened(recordItemId(type, recordId))
        navigate.openView(
          recordPageViewId(type.name_singular, recordId),
          HOME,
          {
            closeItem: true,
          },
        )
      },
      /** A record's page by the type's name, as an Index result names it. */
      openRecordNamed: (nameSingular: string, recordId: string) => {
        opened(`record:${nameSingular}/${recordId}`)
        navigate.openView(recordPageViewId(nameSingular, recordId), HOME, {
          closeItem: true,
        })
      },
      /** A document beside the view, as the Index opens any item. */
      openDocument: (documentId: string) => {
        opened(documentId)
        navigate.openItem(documentId)
      },
      /** Opens a record beside the table, or closes the one that is open. */
      preview: (type: ObjectType, recordId: string | undefined) => {
        if (!recordId) return navigate.closeItem()
        const item = recordItemId(type, recordId)
        opened(item)
        navigate.openItem(item)
      },
      setTable: (patch: TableSearch) => navigate.setTable(patch),
    }
  }, [navigate, scope, viewId])
}

/** The record preview a belief panel was opened over. */
const PREVIEW_BEHIND = 'inspector:behind'

/** Set where a comparison is opened from inside the app, so Back returns there. */
export const withoutOriginKey = (heldKey: string) => `origin:${heldKey}`

/** The preview a closing belief panel returns to, once. */
export function takePreviewBehind() {
  const behind = peek<string>(PREVIEW_BEHIND)
  release(PREVIEW_BEHIND)
  return behind
}

/**
 * The Index's memory views and panels, opened from wherever the person is: a
 * record field, a row, a card in chat.
 */
export function useMemoryNavigate() {
  const { item } = useSearchHere()
  const place = useMaybeIndexPlace()
  const url = useIndexNavigate()
  const navigate = place?.navigate ?? url
  return useMemo(
    () => ({
      openBelief: (issueKey: string) => {
        // A record previewed beside its table makes way, and comes back.
        if (item?.startsWith(RECORD_ITEM_PREFIX)) hold(PREVIEW_BEHIND, item)
        else release(PREVIEW_BEHIND)
        navigate.openItem(`${BELIEF_ITEM_PREFIX}${issueKey}`)
      },
      openSource: (connectionId: string) =>
        navigate.openItem(`${SOURCE_ITEM_PREFIX}${connectionId}`),
      ask: (question: string) =>
        navigate.openItem(
          `${ASK_ITEM_PREFIX}${useExplorations.getState().start(question)}`,
        ),
      openReview: () =>
        navigate.openView(REVIEW_VIEW_ID, HOME, { closeItem: true }),
      openSources: (preset?: string) =>
        navigate.openView(
          preset ? `${SOURCES_VIEW_ID}:${preset}` : SOURCES_VIEW_ID,
          HOME,
          { closeItem: true },
        ),
      tryWithout: (subject: WithoutSubject) => {
        const ref = subjectRef(subject)
        hold(withoutOriginKey(`fork:${ref}`), true)
        navigate.openView(withoutViewId(ref), HOME, { closeItem: true })
      },
      /** The subject of a comparison that was not opened from somewhere in the app. */
      openSubject: ({ kind, id }: Pick<WithoutSubject, 'kind' | 'id'>) => {
        if (kind === 'person')
          navigate.openView(recordPageViewId('person', id), HOME, { closeItem: true })
        else if (kind === 'source')
          navigate.openView(SOURCES_VIEW_ID, HOME, { item: `${SOURCE_ITEM_PREFIX}${id}` })
        else
          navigate.openView(REVIEW_VIEW_ID, HOME, { item: `${BELIEF_ITEM_PREFIX}${id}` })
      },
      close: () => navigate.closeItem(),
    }),
    [navigate, item],
  )
}

/** The id of the panel item with this prefix that is open beside the view. */
export function useCrmPanelItem(prefix: string) {
  const { item } = useSearchHere()
  return item?.startsWith(prefix) ? item.slice(prefix.length) : undefined
}

/**
 * What a table is showing: the record previewed beside it (the Index's open
 * item, when it is one of this type's records), the text it is searched
 * for, and the fields it is sorted by.
 */
export type CrmTableSearch = TableSearch & { record?: string }

/** A type's table view and the way to change it. */
export function useCrmTableSearch(type: ObjectType) {
  const search = useSearchHere()
  const { preview, setTable } = useCrmNavigate()
  const open = parseRecordItemId(search.item ?? '')
  const record =
    open?.nameSingular === type.name_singular ? open.recordId : undefined
  const change = useMemo(
    () => (patch: CrmTableSearch) => {
      const { record: next, ...table } = patch
      if ('record' in patch && next !== record) preview(type, next)
      if (Object.keys(table).length) setTable(table)
    },
    [preview, setTable, type, record],
  )
  return {
    record,
    q: search.q,
    sort: search.sort,
    desc: search.desc,
    then: search.then,
    change,
  }
}
