// SOURCING: the app's Button and theme tokens. Host-side confirmation shown
// outside a running App's frame when the App asks to send a message to the
// conversation: displays the App's snapshotted name and full plain text and
// posts only on a trusted person press of Send after the visible cooldown.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { MessageOrigin } from '@/lib/theorem/message-origin'

/** Ignore Send presses during this window after the message appears, becomes visible, changes, or moves. */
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

function isElementReallyVisible(element: HTMLElement | null): boolean {
  if (!element || !element.isConnected) return false
  if (
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden'
  ) {
    return false
  }
  if (
    element.closest(
      '[inert], [hidden], [aria-hidden="true"], [data-visible="false"]',
    )
  ) {
    return false
  }
  const withCheck = element as HTMLElement & {
    checkVisibility?: (options?: {
      checkOpacity?: boolean
      checkVisibilityCSS?: boolean
    }) => boolean
  }
  if (typeof withCheck.checkVisibility === 'function') {
    if (
      !withCheck.checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
      })
    ) {
      return false
    }
  } else if (typeof getComputedStyle === 'function') {
    for (
      let node: HTMLElement | null = element;
      node;
      node = node.parentElement
    ) {
      const style = getComputedStyle(node)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.opacity === '0'
      ) {
        return false
      }
    }
  }
  if (typeof document.elementFromPoint === 'function') {
    const rect = element.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      if (
        cx < 0 ||
        cy < 0 ||
        (typeof window !== 'undefined' &&
          (cx > window.innerWidth || cy > window.innerHeight))
      ) {
        return false
      }
      const hit = document.elementFromPoint(cx, cy)
      if (hit && hit !== element && !element.contains(hit)) {
        return false
      }
    }
  }
  return true
}

/**
 * Host confirmation strip for a running App's request to send a chat message.
 * Keeps focus untouched, renders the full snapshotted text as plain text,
 * announces once to screen readers when a request arrives, puts Send before
 * Cancel so Shift+Tab out of the App lands on Cancel, keeps a fixed-height
 * overflow hint slot so scrolling does not shift Send, and accepts only a
 * trusted press of Send after `APP_ASK_COOLDOWN_MS` of visible time.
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
  const visibleRef = useRef(false)
  const intersectingRef = useRef(true)
  const lastRectRef = useRef<RectSnapshot | null>(null)
  const keyDownSeenRef = useRef(false)
  const armedKeyRef = useRef<'Enter' | ' ' | null>(null)
  const blockedKeyRef = useRef(false)
  const blurredDuringKeyRef = useRef(false)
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

  const clearInputState = () => {
    keyDownSeenRef.current = false
    armedKeyRef.current = null
    blockedKeyRef.current = false
    blurredDuringKeyRef.current = false
    pointerDownSeenRef.current = false
    pointerArmedRef.current = false
  }

  const markHidden = () => {
    visibleRef.current = false
    shownAtRef.current = Number.POSITIVE_INFINITY
    clearInputState()
  }

  const restartCooldown = () => {
    if (
      !isElementReallyVisible(sendButtonRef.current) ||
      !intersectingRef.current
    ) {
      markHidden()
      return
    }
    visibleRef.current = true
    shownAtRef.current = nowRef.current()
    clearInputState()
    lastRectRef.current = readRect(sendButtonRef.current)
  }

  const syncVisibility = (): boolean => {
    const currentlyVisible =
      isElementReallyVisible(sendButtonRef.current) && intersectingRef.current
    if (!currentlyVisible) {
      markHidden()
      return false
    }
    if (!visibleRef.current) {
      visibleRef.current = true
      shownAtRef.current = nowRef.current()
      clearInputState()
      lastRectRef.current = readRect(sendButtonRef.current)
    }
    return true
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
  // committed to the DOM and really visible, and check whether the text scrolls.
  useLayoutEffect(() => {
    if (
      pendingId === undefined ||
      pendingName === undefined ||
      pendingText === undefined
    ) {
      shownAtRef.current = Number.POSITIVE_INFINITY
      visibleRef.current = false
      intersectingRef.current = true
      lastRectRef.current = null
      keyDownSeenRef.current = false
      armedKeyRef.current = null
      blockedKeyRef.current = false
      blurredDuringKeyRef.current = false
      pointerDownSeenRef.current = false
      pointerArmedRef.current = false
      return
    }
    intersectingRef.current = true
    keyDownSeenRef.current = false
    armedKeyRef.current = null
    blockedKeyRef.current = false
    blurredDuringKeyRef.current = false
    pointerDownSeenRef.current = false
    pointerArmedRef.current = false
    if (isElementReallyVisible(sendButtonRef.current)) {
      visibleRef.current = true
      shownAtRef.current = nowRef.current()
      lastRectRef.current = readRect(sendButtonRef.current)
    } else {
      visibleRef.current = false
      shownAtRef.current = Number.POSITIVE_INFINITY
      lastRectRef.current = null
    }
    if (textBoxRef.current) textBoxRef.current.scrollTop = 0
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setOverflow({ id: pendingId, more: overflowsBelow(textBoxRef.current) })
    })
    return () => {
      cancelled = true
    }
  }, [pendingId, pendingName, pendingText])

  // Restart the cooldown when the window regains focus, the card transitions
  // from hidden/inert/covered to visible, or the Send button moves on screen.
  useEffect(() => {
    if (
      pendingId === undefined ||
      pendingName === undefined ||
      pendingText === undefined
    )
      return

    const clearInputs = () => {
      keyDownSeenRef.current = false
      armedKeyRef.current = null
      blockedKeyRef.current = false
      blurredDuringKeyRef.current = false
      pointerDownSeenRef.current = false
      pointerArmedRef.current = false
    }
    const hide = () => {
      visibleRef.current = false
      shownAtRef.current = Number.POSITIVE_INFINITY
      clearInputs()
    }
    const restart = () => {
      if (
        !isElementReallyVisible(sendButtonRef.current) ||
        !intersectingRef.current
      ) {
        hide()
        return
      }
      visibleRef.current = true
      shownAtRef.current = nowRef.current()
      clearInputs()
      lastRectRef.current = readRect(sendButtonRef.current)
    }
    const checkVisibilityMutation = () => {
      const currentlyVisible =
        isElementReallyVisible(sendButtonRef.current) && intersectingRef.current
      if (!currentlyVisible) {
        hide()
        return
      }
      if (!visibleRef.current) {
        restart()
        return
      }
      const next = readRect(sendButtonRef.current)
      if (rectMoved(lastRectRef.current, next)) {
        lastRectRef.current = next
        restart()
      }
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') restart()
      else hide()
    }
    const onWindowBlur = () => {
      clearInputs()
    }
    const onLayoutChange = () => {
      checkVisibilityMutation()
      if (!visibleRef.current) return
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
    if (typeof IntersectionObserver !== 'undefined' && sendButtonRef.current) {
      intersectionObserver = new IntersectionObserver((entries) => {
        const entry = entries.at(-1)
        if (!entry) return
        const wasIntersecting = intersectingRef.current
        intersectingRef.current = entry.isIntersecting
        if (entry.isIntersecting) {
          if (!wasIntersecting || !visibleRef.current) restart()
        } else {
          hide()
        }
      })
      intersectionObserver.observe(sendButtonRef.current)
    }

    // Observe ancestor visibility/inert changes (e.g. ArtifactRuntimeHost
    // toggling visibility:hidden, inert, or data-visible) so time spent hidden
    // or inert never counts toward the wait.
    let mutationObserver: MutationObserver | undefined
    if (typeof MutationObserver !== 'undefined' && sendButtonRef.current) {
      mutationObserver = new MutationObserver(checkVisibilityMutation)
      for (
        let node: HTMLElement | null = sendButtonRef.current;
        node;
        node = node.parentElement
      ) {
        mutationObserver.observe(node, {
          attributes: true,
          attributeFilter: [
            'class',
            'style',
            'inert',
            'hidden',
            'aria-hidden',
            'data-visible',
          ],
        })
      }
      mutationObserver.observe(document.body, { childList: true })
    }

    return () => {
      window.removeEventListener('focus', restart)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('resize', onLayoutChange)
      window.removeEventListener('scroll', onLayoutChange, true)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
      mutationObserver?.disconnect()
    }
  }, [pendingId, pendingName, pendingText])

  const unnamedApp = pending?.origin.name === 'App'
  const announcement = pending
    ? unnamedApp
      ? 'This App wants to send a message to this chat.'
      : `${pending.origin.name} wants to send a message to this chat.`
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
            {unnamedApp ? (
              <span className="font-medium text-ink">This App</span>
            ) : (
              <bdi className="font-medium break-words text-ink">
                {pending.origin.name}
              </bdi>
            )}{' '}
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
          {/* Fixed-height hint slot so scrolling to the bottom never shifts Send. */}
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
                if (!event.nativeEvent.isTrusted || !syncVisibility()) {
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
                keyDownSeenRef.current = true
                blurredDuringKeyRef.current = false
                if (
                  !event.nativeEvent.isTrusted ||
                  event.repeat ||
                  !syncVisibility()
                ) {
                  event.preventDefault()
                  armedKeyRef.current = null
                  blockedKeyRef.current = true
                  return
                }
                if (
                  checkSendMoved() ||
                  nowRef.current() - shownAtRef.current < APP_ASK_COOLDOWN_MS
                ) {
                  event.preventDefault()
                  armedKeyRef.current = null
                  blockedKeyRef.current = true
                  return
                }
                armedKeyRef.current = event.key
                blockedKeyRef.current = false
              }}
              onBlur={() => {
                if (keyDownSeenRef.current) blurredDuringKeyRef.current = true
                armedKeyRef.current = null
                pointerDownSeenRef.current = false
                pointerArmedRef.current = false
              }}
              onClick={(event) => {
                const keyDownSeen = keyDownSeenRef.current
                const armedKey = armedKeyRef.current
                const blockedKey = blockedKeyRef.current
                const blurredDuringKey = blurredDuringKeyRef.current
                const pointerDownSeen = pointerDownSeenRef.current
                const pointerArmed = pointerArmedRef.current
                clearInputState()
                if (!event.nativeEvent.isTrusted) return
                if (!syncVisibility()) return
                if (checkSendMoved()) return
                if (nowRef.current() - shownAtRef.current < APP_ASK_COOLDOWN_MS)
                  return
                if (event.nativeEvent.detail === 0) {
                  if (pointerDownSeen && !pointerArmed) return
                  if (blurredDuringKey) return
                  if (keyDownSeen && (!armedKey || blockedKey)) return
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
