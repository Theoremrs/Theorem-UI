// SOURCING: @tanstack/react-query, lib/theorem/xanadu (/api/xanadu/v1/annotations/*), lib/theorem/client (bootstrap), and ./notes-tools (ToolSubject) — shared headless Xanadu annotation surface for Document Engine v2 notes (X09).
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { bootstrap } from '@/lib/theorem/client'
import {
  amendXanaduAnnotation,
  commentOnPin,
  pinnedComments,
  retractXanaduAnnotation,
  startActivityFromResource,
  xanaduKeys,
} from '@/lib/theorem/xanadu'
import type { PinnedComment } from '@/lib/theorem/xanadu'
import { useXanaduDock } from '@/lib/theorem/xanadu-dock'
import type { ToolSubject } from './notes-tools'

export function NoteAnnotationsPane({ subject }: { subject: ToolSubject }) {
  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const createInputId = useId()
  const editInputId = useId()
  const queryClient = useQueryClient()
  const projectId = useShell((s) => s.projectId)
  const router = useRouter({ warn: false }) as
    | ReturnType<typeof useRouter>
    | undefined

  const sessionQuery = useQuery({
    queryKey: ['xanadu', 'principal'] as const,
    queryFn: async () => {
      const session = await bootstrap()
      return session.principalId || 'human'
    },
    retry: false,
    staleTime: 60_000,
  })
  const principal = sessionQuery.data ?? 'human'

  const location = {
    resource: {
      kind: 'graph-object',
      objectType: 'document',
      objectId: subject.key,
    },
  }
  const queryKey = xanaduKeys.annotations(subject.key)

  const annotationsQuery = useInfiniteQuery({
    queryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => pinnedComments(location, pageParam),
    getNextPageParam: (page) => page.nextCursor,
  })

  const createMutation = useMutation({
    mutationFn: (text: string) => commentOnPin(location, text),
    onSuccess: async () => {
      setDraft('')
      await queryClient.invalidateQueries({ queryKey })
    },
  })

  const amendMutation = useMutation({
    mutationFn: ({
      annotationId,
      revision,
      text,
    }: {
      annotationId: string
      revision: number
      text: string
    }) => amendXanaduAnnotation(annotationId, revision, text),
    onSuccess: async () => {
      setEditingId(null)
      setEditDraft('')
      await queryClient.invalidateQueries({ queryKey })
    },
  })

  const retractMutation = useMutation({
    mutationFn: ({
      annotationId,
      revision,
    }: {
      annotationId: string
      revision: number
    }) => retractXanaduAnnotation(annotationId, revision, 'retracted from note'),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey })
    },
  })

  const startInvestigationMutation = useMutation({
    mutationFn: () =>
      startActivityFromResource({
        ...(projectId ? { projectId } : {}),
        originResource: location,
        ...(draft.trim()
          ? { selectionSnapshot: { excerpt: draft.trim() } }
          : {}),
      }),
    onSuccess: (envelope) => {
      void queryClient.invalidateQueries({ queryKey: xanaduKeys.all })
      const created = envelope.record.discussion.thread
      const docked = useXanaduDock.getState().openDiscussionBeside({
        discussionThreadId: created.threadId,
        ...(projectId ? { projectId } : {}),
        title: created.title ?? 'Document investigation',
      })
      if (!docked) {
        void router?.navigate({
          to: '/c/$threadId',
          params: { threadId: created.threadId },
        })
      }
    },
  })

  const items: PinnedComment[] =
    annotationsQuery.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <div
      data-slot="xanadu-note-annotations"
      data-document-id={subject.key}
      className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3 pb-14 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div
          data-appearance-recipe="ui.section"
          className="font-medium text-ink-muted"
        >
          Annotations
        </div>
        <button
          type="button"
          data-action="start-investigation-from-resource"
          disabled={startInvestigationMutation.isPending}
          onClick={() => startInvestigationMutation.mutate()}
          className="inline-flex min-h-6 items-center gap-1 rounded px-2 py-0.5 text-xs font-medium text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11"
        >
          {startInvestigationMutation.isPending
            ? 'Starting…'
            : 'Start investigation'}
        </button>
      </div>

      {items.length === 0 && !annotationsQuery.isLoading && (
        <p className="text-ink-muted">
          No annotations on this document yet.
        </p>
      )}

      {items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((note) => {
            const textBody =
              note.bodies.find((b) => b.kind === 'textual')?.text ?? ''
            const isEditing = editingId === note.annotationId
            const revision = note.revision ?? 1
            return (
              <li
                key={note.annotationId}
                data-slot="xanadu-note-annotation-item"
                data-annotation-id={note.annotationId}
                className="flex flex-col gap-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    data-appearance-recipe="metadata"
                    className="text-ink-muted"
                  >
                    {note.author.principalId === principal
                      ? 'You'
                      : note.author.displayName || note.author.principalId}
                  </span>
                  <span className="flex items-center gap-1.5 text-ink-muted">
                    {!isEditing && (
                      <button
                        type="button"
                        data-slot="xanadu-amend-note-annotation"
                        onClick={() => {
                          setEditingId(note.annotationId)
                          setEditDraft(textBody)
                        }}
                        className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                      >
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      data-slot="xanadu-retract-note-annotation"
                      disabled={retractMutation.isPending}
                      onClick={() =>
                        retractMutation.mutate({
                          annotationId: note.annotationId,
                          revision,
                        })
                      }
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Retract
                    </button>
                  </span>
                </div>
                {isEditing ? (
                  <form
                    className="mt-1.5 flex flex-col gap-1.5"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (!editDraft.trim() || amendMutation.isPending) return
                      amendMutation.mutate({
                        annotationId: note.annotationId,
                        revision,
                        text: editDraft.trim(),
                      })
                    }}
                  >
                    <label htmlFor={editInputId} className="sr-only">
                      Edit document annotation
                    </label>
                    <textarea
                      id={editInputId}
                      name="editAnnotation"
                      data-slot="xanadu-auto-textarea"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Enter' &&
                          (event.metaKey || event.ctrlKey) &&
                          !(
                            event.nativeEvent.isComposing ||
                            event.keyCode === 229
                          )
                        ) {
                          event.preventDefault()
                          if (!editDraft.trim() || amendMutation.isPending) {
                            return
                          }
                          amendMutation.mutate({
                            annotationId: note.annotationId,
                            revision,
                            text: editDraft.trim(),
                          })
                        }
                      }}
                      className="w-full resize-y rounded-md border border-separator bg-surface-raised/60 p-2 text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={!editDraft.trim() || amendMutation.isPending}
                        className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2 py-0.5 font-medium text-ochre-ink hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:font-normal disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2 py-0.5 text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="whitespace-pre-wrap text-ink">
                    {textBody}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {annotationsQuery.hasNextPage && (
        <button
          type="button"
          onClick={() => void annotationsQuery.fetchNextPage()}
          className="inline-flex min-h-6 min-w-6 items-center self-start rounded px-2 py-1 text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        >
          More annotations
        </button>
      )}

      <form
        data-slot="xanadu-note-annotation-form"
        className="mt-auto flex flex-col items-start gap-2 border-t border-separator pt-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (draft.trim() && !createMutation.isPending) {
            createMutation.mutate(draft.trim())
          }
        }}
      >
        <label htmlFor={createInputId} className="sr-only">
          Annotate this document
        </label>
        <textarea
          id={createInputId}
          name="annotation"
          data-slot="xanadu-auto-textarea"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              (event.metaKey || event.ctrlKey) &&
              !(event.nativeEvent.isComposing || event.keyCode === 229)
            ) {
              event.preventDefault()
              if (draft.trim() && !createMutation.isPending) {
                createMutation.mutate(draft.trim())
              }
            }
          }}
          disabled={createMutation.isPending}
          placeholder="Add an annotation to this document…"
          className="w-full resize-y rounded-md border border-separator bg-surface-raised/60 p-2 text-ink placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        />
        <button
          type="submit"
          data-slot="xanadu-post-note-annotation"
          disabled={!draft.trim() || createMutation.isPending}
          className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2.5 py-1 font-medium text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:font-normal disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        >
          Post annotation
        </button>
      </form>
    </div>
  )
}
