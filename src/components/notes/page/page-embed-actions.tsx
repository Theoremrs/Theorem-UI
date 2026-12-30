// SOURCING: Editorcn's `ActionContribution` (editorjs-cn/controller) for `/`, `+` and InsertTab actions,
// ItemPicker & NotePicker (../note-picker), useCollections & useClassRegistry (lib/objects/*), useSavedViews
// (lib/objects/views) for Saved Queries, and useOrganizedViews & useProjectOutputs (lib/theorem/organization).
import { blockView, outline } from '@theorem/automerge-editorjs'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type {
  ActionContribution,
  ExecuteRequest,
  ExecuteResult,
  SelectionTarget,
} from 'editorjs-cn/controller'
import { Icon } from '@/components/icons'
import { useActiveProject } from '@/components/shell/projects'
import { useCollections } from '@/lib/objects/collections'
import { useClassRegistry } from '@/lib/objects/register'
import { useSavedViews } from '@/lib/objects/views'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import { EMBED_LANGUAGE } from '@/lib/theorem/embeds'
import type { EmbedRef } from '@/lib/theorem/embeds'
import {
  useOrganizedViews,
  useProjectOutputs,
} from '@/lib/theorem/organization'
import type { ProjectOutput, ThreadEntry } from '@/lib/theorem/organization'
import type { CollectionView } from '../kinds/pickers'
import { ItemPicker, NotePicker } from '../note-picker'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'
import { isEmptyTextLine, nearestLiveBlock } from './page-paste-plan'
import { takeOut } from './page-paste-write'
import { removeSlashTrigger } from './page-slash-trigger'
import type { SlashTrigger } from './page-slash-trigger'

export type EmbedInsertKind =
  | `collection:${CollectionView}`
  | 'saved-query'
  | 'note-embed'
  | 'conversation'
  | 'artifact'

type ScopeChoice = { scope: string; label: string }
type QueryChoice = { id: string; title: string }

interface EmbedActionSpec {
  readonly id: string
  readonly kind: EmbedInsertKind
  readonly label: string
  readonly icon: string
  readonly keywords: readonly string[]
}

export const EMBED_INSERT_SPECS: readonly EmbedActionSpec[] = [
  {
    id: 'insert:collection-table',
    kind: 'collection:table',
    label: 'Collection table',
    icon: 'collection-table',
    keywords: ['collection', 'database', 'table', 'objects', 'records'],
  },
  {
    id: 'insert:collection-kanban',
    kind: 'collection:kanban',
    label: 'Kanban board',
    icon: 'collection-kanban',
    keywords: ['collection', 'kanban', 'board', 'columns'],
  },
  {
    id: 'insert:collection-gallery',
    kind: 'collection:gallery',
    label: 'Gallery',
    icon: 'collection-gallery',
    keywords: ['collection', 'gallery', 'cards', 'grid'],
  },
  {
    id: 'insert:saved-query',
    kind: 'saved-query',
    label: 'Saved query',
    icon: 'saved-query',
    keywords: ['query', 'saved', 'dataview', 'filter', 'view'],
  },
  {
    id: 'insert:note-embed',
    kind: 'note-embed',
    label: 'Page embed',
    icon: 'note-embed',
    keywords: ['page', 'note', 'embed', 'transclude'],
  },
  {
    id: 'insert:conversation',
    kind: 'conversation',
    label: 'Conversation',
    icon: 'conversation',
    keywords: ['chat', 'thread', 'conversation'],
  },
  {
    id: 'insert:artifact',
    kind: 'artifact',
    label: 'App or artifact',
    icon: 'artifact',
    keywords: ['app', 'artifact', 'notebook', 'output'],
  },
]

const outputIsOpenable = (item: ProjectOutput) =>
  (item.kind === 'app' || item.kind === 'artifact') && Boolean(item.artifactId)

function focusedBlockOf(target: SelectionTarget | null): string | null {
  if (!target) return null
  if (target.kind === 'caret') return target.at.blockId
  if (target.kind === 'range') return target.end.blockId
  return target.blockIds.at(-1) ?? null
}

/**
 * Puts `embed` into the page as one undo step: the typed `/` query goes, and the block lands after the line
 * the person was on (or the closest line still there), taking the place of that line when it is now empty.
 */
export function insertEmbedRef(
  doc: NotePageDocument,
  anchorBlockId: string | null,
  embed: EmbedRef,
  trigger?: SlashTrigger,
): ExecuteResult {
  const embedJson = JSON.stringify(embed)
  return doc.owner.edit('insert embed block', (session) => {
    const targetId = nearestLiveBlock(
      session.doc,
      anchorBlockId ?? outline(session.doc).ordered.at(-1)?.[0] ?? null,
    )
    removeSlashTrigger(session, targetId, trigger)
    const targetView = targetId ? blockView(session.doc, targetId) : undefined
    const replace = isEmptyTextLine(doc.capabilities, targetView)
      ? targetId
      : null
    const embedId = newBlockId()
    session.createBlock(
      embedId,
      { kind: 'code', text: embedJson, attrs: { language: EMBED_LANGUAGE } },
      targetView?.parent ?? null,
      targetId === null ? { at: 'first' } : { at: 'after', block: targetId },
    )
    if (replace) takeOut(session, [replace], embedId, [embedId])
  })
}

export function usePageEmbedInserts({
  excludeNote,
  documentRef,
}: {
  excludeNote: string
  documentRef: RefObject<NotePageDocument | null>
}) {
  const { project } = useActiveProject()
  const projectId = project?.projectId
  const [asking, setAsking] = useState<{ kind: EmbedInsertKind } | null>(null)
  // Who is waiting on the picker: one at a time, and always settled, so an action never hangs.
  const waiting = useRef<((embed: EmbedRef | null) => void) | null>(null)

  const { registry } = useClassRegistry()
  const collections = useCollections(registry)
  const savedViews = useSavedViews()
  const organized = useOrganizedViews()
  const outputs = useProjectOutputs(
    asking?.kind === 'artifact' ? projectId : undefined,
  )

  const scopes: ScopeChoice[] = asking?.kind.startsWith('collection:')
    ? [
        ...registry.workspace.map((cls) => ({
          scope: `class:${cls.id}`,
          label: cls.plural,
        })),
        ...collections.curated.map((c) => ({
          scope: `collection:${c.id}`,
          label: c.name,
        })),
      ]
    : []

  const queries: QueryChoice[] =
    asking?.kind === 'saved-query'
      ? (savedViews.data ?? []).map((v) => ({
          id: v.id,
          title: v.title || v.id,
        }))
      : []

  const threads = [...organized.byId.values()]
  const artifacts = (outputs.data?.items ?? []).filter(outputIsOpenable)

  const pickEmbed = (kind: EmbedInsertKind) =>
    new Promise<EmbedRef | null>((resolve) => {
      // A second action while a picker is open replaces it: the first is told nothing was picked.
      waiting.current?.(null)
      waiting.current = resolve
      setAsking({ kind })
    })

  const pickEmbedRef = useRef(pickEmbed)
  useLayoutEffect(() => {
    pickEmbedRef.current = pickEmbed
  })

  const finish = (embed: EmbedRef | null) => {
    const resolve = waiting.current
    waiting.current = null
    setAsking(null)
    resolve?.(embed)
  }

  // A page closed with a picker open leaves no action waiting.
  useEffect(
    () => () => {
      waiting.current?.(null)
      waiting.current = null
    },
    [],
  )

  const close = (next: boolean) => {
    if (!next) finish(null)
  }

  const contributions = useMemo<readonly ActionContribution[]>(
    () =>
      EMBED_INSERT_SPECS.map((spec): ActionContribution => ({
        describe: (_target, { state }) => ({
          id: spec.id,
          label: spec.label,
          group: 'insert',
          kind: 'command',
          effect: 'insert',
          applicability: 'any',
          icon: spec.icon,
          keywords: spec.keywords,
          enabled: state.editable,
          ...(state.editable
            ? {}
            : { disabledReason: state.readOnlyReason ?? 'Read-only' }),
        }),
        run: async (request: ExecuteRequest): Promise<ExecuteResult> => {
          const doc = documentRef.current
          if (!doc) {
            return {
              status: 'refused',
              reason: 'not-ready',
              message: 'The page is still opening',
            }
          }
          const anchor =
            focusedBlockOf(request.target ?? null) ??
            outline(doc.session.doc).ordered.at(-1)?.[0] ??
            null
          const trigger = request.args?.trigger as SlashTrigger | undefined

          const picked = await pickEmbedRef.current(spec.kind)
          if (!picked) {
            return {
              status: 'refused',
              reason: 'not-applicable',
              message: 'Nothing was added.',
              code: 'cancelled',
            }
          }
          // The page was held across the picker: it is read again, and the insert lands where its line is now.
          return insertEmbedRef(
            documentRef.current ?? doc,
            anchor,
            picked,
            trigger,
          )
        },
      })),
    [documentRef],
  )

  const element = (
    <>
      <ItemPicker<ScopeChoice>
        open={Boolean(asking?.kind.startsWith('collection:'))}
        onOpenChange={close}
        title="Add a collection"
        placeholder="Search object types and collections"
        items={scopes}
        itemKey={(choice) => choice.scope}
        itemLabel={(choice) => choice.label}
        ItemIcon={Icon.Table}
        empty={
          collections.isPending
            ? 'Loading…'
            : 'No object type or collection matches.'
        }
        onPick={(choice) => {
          const view = (asking?.kind.slice('collection:'.length) ??
            'table') as CollectionView
          finish({
            kind: 'collection',
            id: choice.scope,
            title: choice.label,
            block: `blk_${crypto.randomUUID()}`,
            v: 1,
            settings: { view, mode: 'live' },
          })
        }}
      />
      <ItemPicker<QueryChoice>
        open={asking?.kind === 'saved-query'}
        onOpenChange={close}
        title="Add a saved query"
        placeholder="Search saved queries"
        items={queries}
        itemKey={(item) => item.id}
        itemLabel={(item) => item.title}
        ItemIcon={Icon.Search}
        empty={
          savedViews.isPending
            ? 'Loading…'
            : 'No saved queries have been made yet.'
        }
        onPick={(item) =>
          finish({
            kind: 'query',
            id: item.id,
            title: item.title,
            v: 1,
          })
        }
      />
      <NotePicker
        open={asking?.kind === 'note-embed'}
        onOpenChange={close}
        title="Embed a page"
        exclude={excludeNote}
        onPick={(doc) =>
          finish({
            kind: 'document',
            id: doc.documentId,
            title: doc.title,
            settings: { view: 'embed' },
          })
        }
      />
      <ItemPicker<ThreadEntry>
        open={asking?.kind === 'conversation'}
        onOpenChange={close}
        title="Add a conversation"
        placeholder="Search conversations"
        items={threads}
        itemKey={(thread) => thread.threadId}
        itemLabel={(thread) => thread.title || 'Untitled'}
        ItemIcon={Icon.Chat}
        empty="No conversations match."
        onPick={(thread) =>
          finish({
            kind: 'thread',
            id: thread.threadId,
            title: thread.title,
          })
        }
      />
      <ItemPicker<ProjectOutput>
        open={asking?.kind === 'artifact'}
        onOpenChange={close}
        title="Add an app or artifact"
        placeholder="Search this project's outputs"
        items={artifacts}
        itemKey={(item) => item.outputId}
        itemLabel={(item) => item.title}
        ItemIcon={Icon.Artifact}
        empty={
          outputs.isPending ? 'Loading…' : 'Nothing has been made here yet.'
        }
        onPick={(item) =>
          finish({
            kind: 'artifact',
            id: item.artifactId ?? item.outputId,
            title: item.title,
            threadId: item.threadId,
            documentId: item.documentId,
          })
        }
      />
    </>
  )

  return {
    contributions,
    element,
  }
}
