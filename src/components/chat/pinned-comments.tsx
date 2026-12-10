import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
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
  return (
    <details
      className="mt-2 text-xs"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary
        data-appearance-recipe="ui.label"
        className="w-fit cursor-pointer rounded px-1 py-0.5 text-ink-muted transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11"
      >
        Comments
      </summary>
      {open && (
        <>
          {notes.data?.pages
            .flatMap((page) => page.items)
            .filter((note) =>
              note.targets.some(
                (t) =>
                  t.location.anchor?.id === placement.blockId &&
                  t.location.revision === placement.revisionId,
              ),
            )
            .map((note) => (
              <div
                key={note.annotationId}
                data-annotation-id={note.annotationId}
                className="mt-2 border-l border-separator pl-2.5"
              >
                <span
                  data-appearance-recipe="metadata"
                  className="text-ink-muted"
                >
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
            <button type="button" onClick={() => void notes.fetchNextPage()}>
              More comments
            </button>
          )}
          {notes.isError && <p role="alert">Comments could not be loaded.</p>}
          <form
            className="mt-2 flex flex-col items-start gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (draft.trim() && !save.isPending) save.mutate(draft.trim())
            }}
          >
            <textarea
              aria-label="Comment on this passage"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={save.isPending}
              placeholder="Comment on this passage…"
              className="w-full resize-y rounded-md border border-separator bg-surface-raised/60 p-2 text-ink placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
            />
            <button
              disabled={!draft.trim() || save.isPending}
              className="rounded px-2 py-1 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
            >
              Post comment
            </button>
            {save.isError && (
              <p role="alert">Your comment could not be posted.</p>
            )}
          </form>
        </>
      )}
    </details>
  )
}
