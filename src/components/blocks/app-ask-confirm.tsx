// SOURCING: the app's Button and theme tokens. Host-side confirmation strip
// shown outside a running App's frame: displays the snapshotted App name and
// full plain text, keeps focus untouched with aria-disabled while waiting, and
// posts only on a trusted person press of Send after 500 ms unchanged while
// the page is visible.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useVisibleSettle } from '@/components/assistant-ui/utils/use-visible-settle'
import { Button } from '@/components/ui/button'
import { subscribeSessionOwner } from '@/lib/theorem/client'
import type { MessageOrigin } from '@/lib/theorem/message-origin'
import { quoteSafeName } from '@/lib/theorem/outside-origin'

/** A snapshotted message request from a running App waiting for the person. */
export interface PendingAppAsk {
  readonly id: string
  readonly documentId?: string
  readonly conversation?: string
  readonly origin: MessageOrigin
  readonly text: string
}

function overflowsBelow(el: HTMLElement | null): boolean {
  return Boolean(el && el.scrollHeight - el.scrollTop - el.clientHeight > 1)
}

const freshPress = () => ({
  keyHeld: false,
  spaceArmed: false,
  blockedKey: false,
  pointerDown: false,
  pointerReady: false,
})

/**
 * Host confirmation strip for a running App's request to send a chat message.
 * Keeps focus untouched, renders full snapshotted plain text, puts Send before
 * Cancel so Shift+Tab lands on Cancel, keeps a fixed-height overflow hint slot,
 * and accepts a trusted Send press only after 500 ms unchanged while visible.
 */
export function AppAskConfirm({
  pending,
  onSend,
  onCancel,
  moreWaiting = 0,
}: {
  pending: PendingAppAsk | undefined
  onSend: () => void
  onCancel: () => void
  moreWaiting?: number
}) {
  const headingId = useId()
  const textBoxRef = useRef<HTMLDivElement | null>(null)
  const pressRef = useRef(freshPress())
  const [ownerEpoch, setOwnerEpoch] = useState(0)
  const [hasMoreBelow, setHasMoreBelow] = useState(false)

  useEffect(() => {
    let lastSignedInKey: string | undefined
    return subscribeSessionOwner((owner) => {
      const next = owner
        ? `${owner.tenantId}\u0000${owner.personKey ?? owner.principalId}`
        : null
      if (next === null) {
        if (lastSignedInKey !== undefined) setOwnerEpoch((e) => e + 1)
        return
      }
      if (lastSignedInKey !== undefined && lastSignedInKey !== next)
        setOwnerEpoch((e) => e + 1)
      lastSignedInKey = next
    })
  }, [])

  const askKey = pending
    ? `${pending.id}\u0000${pending.documentId ?? ''}\u0000${pending.origin.name}\u0000${pending.text}\u0000${ownerEpoch}`
    : null
  const ready = useVisibleSettle(askKey)

  useLayoutEffect(() => {
    const held = pressRef.current.keyHeld
    pressRef.current = { ...freshPress(), keyHeld: held, blockedKey: held }
    if (askKey && textBoxRef.current) textBoxRef.current.scrollTop = 0
  }, [askKey])

  useLayoutEffect(() => {
    if (!ready) {
      pressRef.current.spaceArmed = false
      pressRef.current.pointerReady = false
      if (pressRef.current.keyHeld) pressRef.current.blockedKey = true
    }
  }, [ready])

  useLayoutEffect(() => {
    if (!askKey || !textBoxRef.current) return
    const check = () => setHasMoreBelow(overflowsBelow(textBoxRef.current))
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) check()
    })
    const resize =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(check)
        : undefined
    resize?.observe(textBoxRef.current)
    return () => {
      cancelled = true
      resize?.disconnect()
    }
  }, [askKey])

  const unnamedApp = pending?.origin.name === 'App'
  const safeName = pending ? quoteSafeName(pending.origin.name) : ''

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only pointer-events-none"
      >
        {pending
          ? unnamedApp
            ? 'This App wants to send a message to this chat.'
            : `“${safeName}” wants to send a message to this chat.`
          : ''}
      </div>
      {pending && (
        <section
          aria-labelledby={headingId}
          data-slot="app-ask-confirm"
          className="flex min-w-0 flex-col gap-2 rounded-lg border border-separator bg-raised px-3 py-2.5 text-xs text-ink shadow-sm"
        >
          <p id={headingId} className="min-w-0 break-words text-ink-muted">
            {unnamedApp ? (
              <span className="font-medium text-ink">This App</span>
            ) : (
              <>
                {'“'}
                <bdi className="font-medium break-words text-ink">
                  {safeName}
                </bdi>
                {'”'}
              </>
            )}{' '}
            wants to send this message to the chat:
          </p>
          <div
            ref={textBoxRef}
            tabIndex={0}
            role="region"
            aria-label="Message text"
            data-slot="app-ask-text"
            onScroll={() => setHasMoreBelow(overflowsBelow(textBoxRef.current))}
            className="max-h-[min(12rem,30dvh)] min-h-8 overflow-y-auto rounded-md border border-separator bg-background px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {pending.text}
          </div>
          <div className="h-4 min-h-4 text-[11px] leading-4 text-ink-muted">
            {hasMoreBelow ? (
              <span data-slot="app-ask-more">
                More below — scroll to read all
              </span>
            ) : (
              <span aria-hidden="true" className="invisible">
                &nbsp;
              </span>
            )}
          </div>
          <div
            data-slot="app-ask-actions"
            className="flex items-center justify-end gap-2"
          >
            {moreWaiting > 0 && (
              <span
                data-slot="app-ask-waiting"
                className="mr-auto min-w-0 truncate text-[11px] leading-4 text-ink-muted"
              >
                {moreWaiting === 1
                  ? '1 more app is waiting'
                  : `${moreWaiting} more apps are waiting`}
              </span>
            )}
            <Button
              type="button"
              size="xs"
              variant="default"
              aria-disabled={!ready || undefined}
              className="aria-disabled:opacity-50"
              onPointerDown={(event) => {
                pressRef.current = {
                  ...freshPress(),
                  pointerDown: true,
                  pointerReady: ready && event.nativeEvent.isTrusted,
                }
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                pressRef.current.keyHeld = true
                if (
                  event.key === ' ' &&
                  event.repeat &&
                  pressRef.current.spaceArmed &&
                  ready
                )
                  return
                if (!ready || !event.nativeEvent.isTrusted || event.repeat) {
                  event.preventDefault()
                  pressRef.current.spaceArmed = false
                  pressRef.current.blockedKey = true
                  return
                }
                pressRef.current.blockedKey = false
                pressRef.current.spaceArmed = event.key === ' '
              }}
              onKeyUp={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                pressRef.current.keyHeld = false
                if (pressRef.current.blockedKey) {
                  if (event.key === ' ') event.preventDefault()
                  setTimeout(() => {
                    if (!pressRef.current.keyHeld)
                      pressRef.current.blockedKey = false
                  }, 0)
                }
              }}
              onBlur={() => {
                pressRef.current = freshPress()
              }}
              onClick={(event) => {
                const state = pressRef.current
                pressRef.current = freshPress()
                if (!ready || !event.nativeEvent.isTrusted) return
                if (
                  state.blockedKey ||
                  (state.pointerDown && !state.pointerReady)
                )
                  return
                onSend()
              }}
            >
              Send
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </section>
      )}
    </>
  )
}
