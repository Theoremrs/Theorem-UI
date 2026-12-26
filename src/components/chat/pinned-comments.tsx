import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useId, useState } from 'react'
import { commentOnPin, pinnedComments } from '@/lib/theorem/xanadu'
import type { MarginPlacement } from './xanadu-surface'

export function PinnedComments({
  placement,
  principal,
}: {
  placement: MarginPlacement
  principal: string
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const textareaId = useId()
  const client = useQueryClient()
  const location = {
    resource: {
      kind: 'message',
      threadId: placement.sourceThreadId,
      messageId: placement.sourceMessageId,
    },
    anchor: { kind: 'block', id: placement.blockId },
    revision: placement.revisionId,
  }
  const key = ['xanadu', 'comments', principal, location] as const
  const notes = useInfiniteQuery({
    queryKey: key,
    enabled: open,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => pinnedComments(location, pageParam),
    getNextPageParam: (page) => page.nextCursor,
  })
  const save = useMutation({
    mutationFn: (text: string) => commentOnPin(location, text),
    onSuccess: async () => {
      setDraft('')
      await client.invalidateQueries({ queryKey: key })
    },
  })
  const matchingNotes =
    notes.data?.pages
      .flatMap((page) => page.items)
      .filter((note) =>
        note.targets.some(
          (t) =>
            t.location.anchor?.id === placement.blockId &&
            t.location.revision === placement.revisionId,
        ),
      ) ?? []

  return (
    <details
      className="mt-1.5 text-xs"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary
        data-appearance-recipe="metadata"
        className="min-h-6 w-fit cursor-pointer rounded px-1 py-0.5 leading-5 text-ink-muted transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:py-2.5"
      >
        Comments
      </summary>
      {matchingNotes.map((note) => (
        <div
          key={note.annotationId}
          data-annotation-id={note.annotationId}
          className="mt-2.5 flex flex-col gap-0.5"
        >
          <span data-appearance-recipe="metadata" className="text-ink-muted">
            {note.author.principalId === principal
              ? 'You'
              : note.author.displayName || note.author.principalId}
          </span>
          {note.bodies.map(
            (body, i) =>
              body.kind === 'textual' && (
                <p key={i} className="whitespace-pre-wrap text-ink">
                  {body.text}
                </p>
              ),
          )}
        </div>
      ))}
      {notes.hasNextPage && (
        <button
          type="button"
          onClick={() => void notes.fetchNextPage()}
          className="mt-2 inline-flex min-h-6 min-w-6 items-center rounded px-1.5 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        >
          More comments
        </button>
      )}
      {notes.isError && (
        <p role="alert" className="mt-2 text-error-ink">
          Comments could not be loaded.
        </p>
      )}
      <form
        className="mt-2.5 flex flex-col items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (draft.trim() && !save.isPending) save.mutate(draft.trim())
        }}
      >
        <label htmlFor={textareaId} className="sr-only">
          Comment on this passage
        </label>
        <textarea
          id={textareaId}
          name="comment"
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
              if (draft.trim() && !save.isPending) save.mutate(draft.trim())
            }
          }}
          disabled={save.isPending}
          placeholder="Comment on this passage…"
          className="w-full resize-y rounded-md border border-separator bg-surface-raised/60 p-2 text-ink placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        />
        <button
          type="submit"
          data-appearance-recipe="ui.label"
          disabled={!draft.trim() || save.isPending}
          className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2 py-1 font-medium text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:font-normal disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        >
          Post comment
        </button>
        {save.isError && (
          <p role="alert" className="text-error-ink">
            Your comment could not be posted.
          </p>
        )}
      </form>
    </details>
  )
}
