// SOURCING: Editorcn's `ActionContribution` (editorjs-cn/controller) for `/`, `+` and InsertTab actions,
// ItemPicker & NotePicker (../note-picker), useCollections & useClassRegistry (lib/objects/*), useSavedViews
// (lib/objects/views) for Saved Queries, and useOrganizedViews & useProjectOutputs (lib/theorem/organization).
import { blockView, outline } from '@theorem/automerge-editorjs'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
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

function stripSlashTrigger(
  doc: NotePageDocument,
  blockId: string | null,
  trigger: { start: number; end: number } | undefined,
) {
  if (!blockId || !trigger || trigger.end <= trigger.start) return
  doc.owner.edit('remove slash trigger', (session) => {
    const text = blockView(session.doc, blockId).text
    const start = Math.max(0, Math.min(trigger.start, text.length))
    const end = Math.max(start, Math.min(trigger.end, text.length))
    if (end > start && text.slice(start, end).includes('/')) {
      session.deleteText(blockId, start, end - start)
    } else {
      const slash = text.lastIndexOf('/')
      if (slash >= 0) session.deleteText(blockId, slash, text.length - slash)
    }
  })
}

export function insertEmbedRef(
  doc: NotePageDocument,
  anchorBlockId: string | null,
  embed: EmbedRef,
): ExecuteResult {
  const embedId = newBlockId()
  const embedJson = JSON.stringify(embed)
  const result = doc.owner.edit('insert embed block', (session) => {
    const targetId =
      anchorBlockId && session.doc.blocks[anchorBlockId]
        ? anchorBlockId
        : (outline(session.doc).ordered.at(-1)?.[0] ?? null)
    const targetView = targetId ? blockView(session.doc, targetId) : undefined
    const replace =
      targetId &&
      targetView &&
      !targetView.trashed &&
      doc.capabilities.kinds.get(targetView.kind)?.textBearing === true &&
      targetView.text.trim() === ''
        ? targetId
        : null
    session.createBlock(
      embedId,
      {
        kind: 'code',
        text: embedJson,
        attrs: { language: EMBED_LANGUAGE },
      },
      targetView?.parent ?? null,
      targetId === null ? { at: 'first' } : { at: 'after', block: targetId },
    )
    if (replace) session.trashBlock(replace)
  })
  return result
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
  const [asking, setAsking] = useState<{
    kind: EmbedInsertKind
    resolve: (embed: EmbedRef | null) => void
  } | null>(null)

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
      setAsking({ kind, resolve })
    })

  const pickEmbedRef = useRef(pickEmbed)
  useLayoutEffect(() => {
    pickEmbedRef.current = pickEmbed
  })

  const finish = (embed: EmbedRef | null) => {
    const active = asking
    setAsking(null)
    active?.resolve(embed)
  }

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
          const blockId =
            focusedBlockOf(request.target ?? null) ??
            request.target?.documentId ??
            null
          const anchor =
            focusedBlockOf(request.target ?? null) ??
            (outline(doc.session.doc).ordered.at(-1)?.[0] ?? null)
          const trigger = request.args?.trigger as
            | { start: number; end: number }
            | undefined
          stripSlashTrigger(doc, blockId, trigger)

          const picked = await pickEmbedRef.current(spec.kind)
          if (!picked) {
            return {
              status: 'refused',
              reason: 'not-applicable',
              message: 'Nothing was added.',
              code: 'cancelled',
            }
          }
          return insertEmbedRef(doc, anchor, picked)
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
          savedViews.isPending ? 'Loading…' : 'No saved queries have been made yet.'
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
