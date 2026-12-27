// SOURCING: the app's Button and theme tokens. Host-side confirmation shown
// outside a running App's frame when the App asks to send a message to the
// conversation: displays the App's snapshotted name and full plain text and
// posts only on a trusted person press of Send after the cooldown window.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { MessageOrigin } from '@/lib/theorem/message-origin'

/** Ignore Send presses during this window after the message appears, changes, or moves. */
export const APP_ASK_COOLDOWN_MS = 500

/** A snapshotted message request from a running App waiting for the person. */
export interface PendingAppAsk {
  readonly id: string
  readonly origin: MessageOrigin
  readonly text: string
}

interface RectSnapshot {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

const defaultNow = () => performance.now()

function readRect(element: HTMLElement | null): RectSnapshot | null {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  }
}

function rectMoved(
  previous: RectSnapshot | null,
  next: RectSnapshot | null,
): boolean {
  if (!previous || !next) return false
  return (
    Math.abs(previous.left - next.left) > 1 ||
    Math.abs(previous.top - next.top) > 1 ||
    Math.abs(previous.width - next.width) > 1 ||
    Math.abs(previous.height - next.height) > 1
  )
}

function overflowsBelow(element: HTMLElement | null): boolean {
  if (!element) return false
  return element.scrollHeight - element.scrollTop - element.clientHeight > 1
}

/**
 * Host confirmation strip for a running App's request to send a chat message.
 * Keeps focus untouched, renders the full snapshotted text as plain text,
 * announces once to screen readers when a request arrives, puts Send before
 * Cancel so Shift+Tab out of the App lands on Cancel, and accepts only a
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
  const sendButtonRef = useRef<HTMLButtonElement | null>(null)
  const textBoxRef = useRef<HTMLDivElement | null>(null)
  const shownAtRef = useRef<number>(Number.POSITIVE_INFINITY)
  const lastRectRef = useRef<RectSnapshot | null>(null)
  const armedKeyRef = useRef<'Enter' | ' ' | null>(null)
  const pointerDownSeenRef = useRef(false)
  const pointerArmedRef = useRef(false)
  const [overflow, setOverflow] = useState<{ id: string; more: boolean }>({
    id: '',
    more: false,
  })

  const pendingId = pending?.id
  const pendingName = pending?.origin.name
  const pendingText = pending?.text
  const active =
    pendingId !== undefined &&
    pendingName !== undefined &&
    pendingText !== undefined
  const hasMoreBelow = active && overflow.id === pendingId && overflow.more

  const restartCooldown = () => {
    shownAtRef.current = nowRef.current()
    armedKeyRef.current = null
    pointerArmedRef.current = false
  }

  const checkSendMoved = (): boolean => {
    const next = readRect(sendButtonRef.current)
    if (rectMoved(lastRectRef.current, next)) {
      lastRectRef.current = next
      restartCooldown()
      return true
    }
    if (next && !lastRectRef.current) lastRectRef.current = next
    return false
  }

  // Start or restart the cooldown once this exact request (id, name, text) is
  // committed to the DOM, and check whether the message overflows vertically.
  useLayoutEffect(() => {
    if (
      pendingId === undefined ||
      pendingName === undefined ||
      pendingText === undefined
    ) {
      shownAtRef.current = Number.POSITIVE_INFINITY
      lastRectRef.current = null
      armedKeyRef.current = null
      pointerDownSeenRef.current = false
      pointerArmedRef.current = false
      return
    }
    shownAtRef.current = nowRef.current()
    armedKeyRef.current = null
    pointerDownSeenRef.current = false
    pointerArmedRef.current = false
    lastRectRef.current = readRect(sendButtonRef.current)
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setOverflow({ id: pendingId, more: overflowsBelow(textBoxRef.current) })
    })
    return () => {
      cancelled = true
    }
  }, [pendingId, pendingName, pendingText])

  // Restart the cooldown when the window regains focus, the page or Send
  // control becomes visible again, or the Send button moves on screen.
  useEffect(() => {
    if (
      pendingId === undefined ||
      pendingName === undefined ||
      pendingText === undefined
    )
      return
    const restart = () => {
      shownAtRef.current = nowRef.current()
      armedKeyRef.current = null
      pointerArmedRef.current = false
      lastRectRef.current = readRect(sendButtonRef.current)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') restart()
      else {
        armedKeyRef.current = null
        pointerArmedRef.current = false
      }
    }
    const onWindowBlur = () => {
      armedKeyRef.current = null
      pointerArmedRef.current = false
    }
    const onLayoutChange = () => {
      const next = readRect(sendButtonRef.current)
      if (rectMoved(lastRectRef.current, next)) {
        lastRectRef.current = next
        restart()
      }
      setOverflow({ id: pendingId, more: overflowsBelow(textBoxRef.current) })
    }

    window.addEventListener('focus', restart)
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('resize', onLayoutChange)
    window.addEventListener('scroll', onLayoutChange, true)
    document.addEventListener('visibilitychange', onVisibilityChange)

    let resizeObserver: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(onLayoutChange)
      if (sendButtonRef.current) resizeObserver.observe(sendButtonRef.current)
      if (textBoxRef.current) resizeObserver.observe(textBoxRef.current)
    }

    let intersectionObserver: IntersectionObserver | undefined
    let wasVisible: boolean | undefined
    if (typeof IntersectionObserver !== 'undefined' && sendButtonRef.current) {
      intersectionObserver = new IntersectionObserver((entries) => {
        const entry = entries.at(-1)
        if (!entry) return
        if (entry.isIntersecting) {
          if (wasVisible === false) restart()
          wasVisible = true
        } else {
          wasVisible = false
          armedKeyRef.current = null
          pointerArmedRef.current = false
        }
      })
      intersectionObserver.observe(sendButtonRef.current)
    }

    return () => {
      window.removeEventListener('focus', restart)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('resize', onLayoutChange)
      window.removeEventListener('scroll', onLayoutChange, true)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
    }
  }, [pendingId, pendingName, pendingText])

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
          className="flex min-w-0 flex-col gap-2 rounded-lg border border-separator bg-raised px-3 py-2.5 text-xs text-ink shadow-sm"
        >
          <p id={headingId} className="min-w-0 break-words text-ink-muted">
            <bdi className="font-medium break-words text-ink">
              {pending.origin.name}
            </bdi>{' '}
            wants to send this message to the chat:
          </p>
          <div
            ref={textBoxRef}
            tabIndex={0}
            role="region"
            aria-label="Message text"
            data-slot="app-ask-text"
            onScroll={() =>
              setOverflow({
                id: pending.id,
                more: overflowsBelow(textBoxRef.current),
              })
            }
            className="max-h-48 overflow-y-auto rounded-md border border-separator bg-background px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {pending.text}
          </div>
          {hasMoreBelow && (
            <p data-slot="app-ask-more" className="text-[11px] text-ink-muted">
              More below — scroll to read all
            </p>
          )}
          {/* Send precedes Cancel in DOM order so Shift+Tab out of the App
              frame lands on Cancel rather than Send. Focus never moves to
              Send automatically. */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              ref={sendButtonRef}
              type="button"
              size="xs"
              variant="default"
              onPointerDown={(event) => {
                pointerDownSeenRef.current = true
                if (!event.nativeEvent.isTrusted) {
                  pointerArmedRef.current = false
                  return
                }
                if (checkSendMoved()) {
                  pointerArmedRef.current = false
                  return
                }
                pointerArmedRef.current =
                  nowRef.current() - shownAtRef.current >= APP_ASK_COOLDOWN_MS
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                if (!event.nativeEvent.isTrusted || event.repeat) {
                  event.preventDefault()
                  armedKeyRef.current = null
                  return
                }
                if (
                  checkSendMoved() ||
                  nowRef.current() - shownAtRef.current < APP_ASK_COOLDOWN_MS
                ) {
                  event.preventDefault()
                  armedKeyRef.current = null
                  return
                }
                armedKeyRef.current = event.key
              }}
              onBlur={() => {
                armedKeyRef.current = null
                pointerDownSeenRef.current = false
                pointerArmedRef.current = false
              }}
              onClick={(event) => {
                const armedKey = armedKeyRef.current
                const pointerDownSeen = pointerDownSeenRef.current
                const pointerArmed = pointerArmedRef.current
                armedKeyRef.current = null
                pointerDownSeenRef.current = false
                pointerArmedRef.current = false
                if (!event.nativeEvent.isTrusted) return
                if (checkSendMoved()) return
                if (nowRef.current() - shownAtRef.current < APP_ASK_COOLDOWN_MS)
                  return
                if (event.nativeEvent.detail === 0) {
                  if (!armedKey && !pointerArmed) return
                } else if (pointerDownSeen && !pointerArmed) {
                  return
                }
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
