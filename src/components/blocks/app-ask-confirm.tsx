// SOURCING: the app's Button and theme tokens. Host-side confirmation shown
// outside a running App's frame when the App asks to send a message to the
// conversation: displays the App's snapshotted name and full plain text and
// posts only on a trusted person press of Send after the cooldown window.
import { useId, useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import type { MessageOrigin } from '@/lib/theorem/message-origin'

/** Ignore Send presses during this window after the message appears or changes. */
export const APP_ASK_COOLDOWN_MS = 500

/** A snapshotted message request from a running App waiting for the person. */
export interface PendingAppAsk {
  readonly id: string
  readonly origin: MessageOrigin
  readonly text: string
}

const defaultNow = () => performance.now()

/**
 * Host confirmation strip for a running App's request to send a chat message.
 * Keeps focus untouched, renders the full snapshotted text as plain text,
 * announces once to screen readers when a request arrives, and accepts only a
 * trusted press of Send after `APP_ASK_COOLDOWN_MS`.
 */
export function AppAskConfirm({
  pending,
  onSend,
  onCancel,
  now = defaultNow,
}: {
  pending: PendingAppAsk | undefined
  onSend: () => void
  onCancel: () => void
  now?: () => number
}) {
  const headingId = useId()
  const nowRef = useRef(now)
  useLayoutEffect(() => {
    nowRef.current = now
  })
  const shownAtRef = useRef<number>(Number.POSITIVE_INFINITY)
  const pendingId = pending?.id
  const pendingText = pending?.text

  // Start the cooldown once this exact request text is committed to the DOM.
  useLayoutEffect(() => {
    shownAtRef.current =
      pendingId !== undefined && pendingText !== undefined
        ? nowRef.current()
        : Number.POSITIVE_INFINITY
  }, [pendingId, pendingText])

  const announcement = pending
    ? `${pending.origin.name} wants to send a message to this chat.`
    : ''

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only pointer-events-none"
      >
        {announcement}
      </div>
      {pending && (
        <section
          aria-labelledby={headingId}
          data-slot="app-ask-confirm"
          className="flex flex-col gap-2 rounded-lg border border-separator bg-raised px-3 py-2.5 text-xs text-ink shadow-sm"
        >
          <p id={headingId} className="text-ink-muted">
            <span className="font-medium text-ink">{pending.origin.name}</span>{' '}
            wants to send this message to the chat:
          </p>
          <div
            tabIndex={0}
            role="region"
            aria-label="Message text"
            data-slot="app-ask-text"
            className="max-h-48 overflow-y-auto rounded-md border border-separator bg-background px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {pending.text}
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              type="button"
              size="xs"
              variant="default"
              onClick={(event) => {
                if (!event.nativeEvent.isTrusted) return
                if (nowRef.current() - shownAtRef.current < APP_ASK_COOLDOWN_MS)
                  return
                onSend()
              }}
            >
              Send
            </Button>
          </div>
        </section>
      )}
    </>
  )
}
