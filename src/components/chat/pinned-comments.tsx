import {
  hashKey,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { commentOnPin, pinnedComments } from '@/lib/theorem/xanadu'
import type { ResourceLocationRecord } from '@/lib/theorem/xanadu'
import type { MarginPlacement } from './xanadu-surface'

export function PinnedComments({
  placement,
  principal,
}: {
  placement: MarginPlacement
  principal: string
}) {
  const location: ResourceLocationRecord = placement.resourceLocation ?? {
    resource: {
      kind: 'message',
      threadId: placement.sourceThreadId,
      messageId: placement.sourceMessageId,
    },
    anchor: { kind: 'block', id: placement.blockId },
    revision: placement.revisionId,
  }

  return (
    <PinnedCommentThread
      key={hashKey([principal, placement.placementId, location])}
      principal={principal}
      location={location}
    />
  )
}

function PinnedCommentThread({
  principal,
  location,
}: {
  principal: string
  location: ResourceLocationRecord
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const submitting = useRef(false)
  const textareaId = useId()
  const errorId = useId()
  const client = useQueryClient()
  const key = ['xanadu', 'comments', principal, location] as const
  const pin = hashKey([location])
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
      await client.invalidateQueries({ queryKey: key, exact: true })
    },
    onSettled: () => {
      submitting.current = false
    },
  })
  const matchingNotes =
    notes.data?.pages
      .flatMap((page) => page.items)
      .filter((note) =>
        note.targets.some((target) => hashKey([target.location]) === pin),
      ) ?? []
  const text = draft.trim()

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
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => void notes.fetchNextPage()}
          className="mt-2 min-w-6 text-ink-muted [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        >
          More comments
        </Button>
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
          if (!text || save.isPending || submitting.current) return
          submitting.current = true
          save.mutate(text)
        }}
      >
        <label htmlFor={textareaId} className="sr-only">
          Comment on this passage
        </label>
        <Textarea
          id={textareaId}
          name="comment"
          data-slot="xanadu-auto-textarea"
          rows={2}
          aria-describedby={save.isError ? errorId : undefined}
          aria-keyshortcuts="Meta+Enter Control+Enter"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              (event.metaKey || event.ctrlKey) &&
              !(event.nativeEvent.isComposing || event.keyCode === 229)
            ) {
              event.preventDefault()
              if (!event.repeat) event.currentTarget.form?.requestSubmit()
            }
          }}
          readOnly={save.isPending}
          placeholder="Comment on this passage…"
          className="resize-y rounded-md border-separator bg-surface-raised/60 text-ink placeholder:text-ink-muted md:text-xs dark:bg-surface-raised/60"
        />
        <Button
          type="submit"
          variant="ghost"
          size="xs"
          data-appearance-recipe="ui.label"
          disabled={!text || save.isPending}
          className="min-w-6 text-ochre-ink [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        >
          {save.isPending ? 'Posting…' : 'Post comment'}
        </Button>
        {save.isError && (
          <p id={errorId} role="alert" className="text-error-ink">
            Your comment could not be posted.
          </p>
        )}
      </form>
    </details>
  )
}
