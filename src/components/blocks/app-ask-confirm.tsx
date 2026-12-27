// SOURCING: the app's Button and theme tokens. Host-side confirmation shown
// outside a running App's frame when the App asks to send a message to the
// conversation: displays the App's snapshotted name and full plain text and
// posts only on a trusted person press of Send after unbroken readable time.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { MessageOrigin } from '@/lib/theorem/message-origin'

/** Ignore Send presses during this window after the message appears, becomes readable, changes, or moves. */
export const APP_ASK_COOLDOWN_MS = 500

const CHECK_INTERVAL_MS = 100
const MAX_CHECK_GAP_MS = 300
const MIN_OPACITY = 0.5
const MIN_VISIBLE_PX = 8

/** A snapshotted message request from a running App waiting for the person. */
export interface PendingAppAsk {
  readonly id: string
  readonly origin: MessageOrigin
  readonly text: string
}

type CheckVisibilityEl = HTMLElement & {
  checkVisibility?: (opts?: Record<string, boolean>) => boolean
}

const defaultNow = () => performance.now()

const freshInput = () => ({
  keyDown: false,
  armedKey: null as 'Enter' | ' ' | null,
  blockedKey: false,
  blurredKey: false,
  pointerDown: false,
  pointerArmed: false,
})

const freshWait = () => ({
  since: Number.POSITIVE_INFINITY,
  checkedAt: Number.NEGATIVE_INFINITY,
  rect: null as DOMRect | null,
})

function rectMoved(a: DOMRect | null, b: DOMRect | null): boolean {
  if (!a || !b) return false
  return (
    Math.abs(a.left - b.left) > 1 ||
    Math.abs(a.top - b.top) > 1 ||
    Math.abs(a.width - b.width) > 1 ||
    Math.abs(a.height - b.height) > 1
  )
}

function overflowsBelow(el: HTMLElement | null): boolean {
  return Boolean(el && el.scrollHeight - el.scrollTop - el.clientHeight > 1)
}

function visibleViewport() {
  if (typeof window === 'undefined') return { left: 0, top: 0, right: 0, bottom: 0 }
  const vv = window.visualViewport
  if (vv && vv.width > 0 && vv.height > 0) {
    return {
      left: vv.offsetLeft,
      top: vv.offsetTop,
      right: vv.offsetLeft + vv.width,
      bottom: vv.offsetTop + vv.height,
    }
  }
  return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
}

function lineHeightOf(el: HTMLElement | null): number {
  if (!el || typeof getComputedStyle !== 'function') return 16
  const style = getComputedStyle(el)
  const lh = Number.parseFloat(style.lineHeight)
  if (Number.isFinite(lh) && lh > 0) return lh
  const fs = Number.parseFloat(style.fontSize)
  return Number.isFinite(fs) && fs > 0 ? fs * 1.2 : 16
}

function elementReadable(
  el: HTMLElement | null,
  minHeight: number,
  skipHitTest: boolean,
  contentBox: boolean,
): boolean {
  if (!el || !el.isConnected) return false
  if (el.closest('[inert], [hidden], [aria-hidden="true"], [data-visible="false"]')) {
    return false
  }
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false

  const checkVis = (el as CheckVisibilityEl).checkVisibility
  if (
    typeof checkVis === 'function' &&
    !checkVis.call(el, {
      opacityProperty: true,
      visibilityProperty: true,
      contentVisibilityAuto: true,
      checkOpacity: true,
      checkVisibilityCSS: true,
    })
  ) {
    return false
  }

  let opacity = 1
  let padTop = 0
  let padBottom = 0
  if (typeof getComputedStyle === 'function') {
    for (let node: HTMLElement | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.contentVisibility === 'hidden'
      ) {
        return false
      }
      if (node === el && contentBox) {
        padTop = Number.parseFloat(style.paddingTop) || 0
        padBottom = Number.parseFloat(style.paddingBottom) || 0
      }
      const value = Number.parseFloat(style.opacity)
      if (Number.isFinite(value)) opacity *= value
      if (opacity < MIN_OPACITY) return false
    }
  }

  const vp = visibleViewport()
  const useInner = contentBox && rect.bottom - padBottom > rect.top + padTop
  const boxTop = useInner ? rect.top + padTop : rect.top
  const boxBottom = useInner ? rect.bottom - padBottom : rect.bottom
  const left = Math.max(rect.left, vp.left)
  const right = Math.min(rect.right, vp.right)
  const top = Math.max(boxTop, vp.top)
  const bottom = Math.min(boxBottom, vp.bottom)
  const visW = right - left
  const visH = bottom - top
  if (
    visW < Math.min(rect.width, MIN_VISIBLE_PX) ||
    visH < Math.min(boxBottom - boxTop, minHeight)
  ) {
    return false
  }

  if (!skipHitTest && typeof document.elementFromPoint === 'function') {
    const ix = Math.min(0.5, visW / 4)
    const iy = Math.min(0.5, visH / 4)
    const cx = (f: number) => Math.min(right - ix, Math.max(left + ix, left + visW * f))
    const cy = (f: number) => Math.min(bottom - iy, Math.max(top + iy, top + visH * f))
    const points: ReadonlyArray<readonly [number, number]> = [
      [cx(0.5), cy(0.5)],
      [cx(0.2), cy(0.25)],
      [cx(0.8), cy(0.25)],
      [cx(0.2), cy(0.75)],
      [cx(0.8), cy(0.75)],
    ]
    let blocked = 0
    for (const [x, y] of points) {
      const hit = document.elementFromPoint(x, y)
      if (hit && hit !== el && !el.contains(hit) && ++blocked > 2) return false
    }
  }
  return true
}

function readable(
  heading: HTMLElement | null,
  textBox: HTMLElement | null,
  send: HTMLElement | null,
  skipSendHitTest: boolean,
): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return false
  }
  return (
    elementReadable(heading, MIN_VISIBLE_PX, false, false) &&
    elementReadable(textBox, lineHeightOf(textBox), false, true) &&
    elementReadable(send, MIN_VISIBLE_PX, skipSendHitTest, false)
  )
}

/**
 * Host confirmation strip for a running App's request to send a chat message.
 * Keeps focus untouched, renders the full snapshotted text as plain text,
 * announces once to screen readers when a request arrives, puts Send before
 * Cancel so Shift+Tab out of the App lands on Cancel, keeps a fixed-height
 * overflow hint slot so scrolling does not shift Send, and accepts only a
 * trusted press of Send after `APP_ASK_COOLDOWN_MS` of unbroken readable time.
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
  const headingRef = useRef<HTMLParagraphElement | null>(null)
  const textBoxRef = useRef<HTMLDivElement | null>(null)
  const sendButtonRef = useRef<HTMLButtonElement | null>(null)
  const waitRef = useRef(freshWait())
  const inputRef = useRef(freshInput())
  const [overflow, setOverflow] = useState<{ id: string; more: boolean }>({
    id: '',
    more: false,
  })

  const pendingId = pending?.id
  const pendingName = pending?.origin.name
  const pendingText = pending?.text
  const active =
    pendingId !== undefined && pendingName !== undefined && pendingText !== undefined
  const hasMoreBelow = active && overflow.id === pendingId && overflow.more

  const syncOverflow = useCallback((id: string) => {
    const more = overflowsBelow(textBoxRef.current)
    setOverflow((prev) => (prev.id === id && prev.more === more ? prev : { id, more }))
  }, [])

  const sample = (skipSendHitTest = false): boolean => {
    const current = nowRef.current()
    if (!readable(headingRef.current, textBoxRef.current, sendButtonRef.current, skipSendHitTest)) {
      waitRef.current = freshWait()
      inputRef.current = freshInput()
      return false
    }
    const sendRect = sendButtonRef.current?.getBoundingClientRect() ?? null
    const prev = waitRef.current
    const gap =
      prev.checkedAt !== Number.NEGATIVE_INFINITY &&
      current - prev.checkedAt > MAX_CHECK_GAP_MS
    if (prev.since === Number.POSITIVE_INFINITY || rectMoved(prev.rect, sendRect) || gap) {
      prev.since = current
      inputRef.current = freshInput()
    }
    prev.checkedAt = current
    prev.rect = sendRect
    return true
  }

  const sampleRef = useRef(sample)
  useLayoutEffect(() => {
    nowRef.current = now
    sampleRef.current = sample
  })

  // Reset the wait and scroll position whenever this exact request changes.
  useLayoutEffect(() => {
    waitRef.current = freshWait()
    inputRef.current = freshInput()
    if (pendingId === undefined || pendingName === undefined || pendingText === undefined) {
      return
    }
    if (textBoxRef.current) textBoxRef.current.scrollTop = 0
    sampleRef.current()
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) syncOverflow(pendingId)
    })
    return () => {
      cancelled = true
    }
  }, [pendingId, pendingName, pendingText, syncOverflow])

  // Poll readability every 100 ms only while a request is shown.
  useEffect(() => {
    if (pendingId === undefined || pendingName === undefined || pendingText === undefined) {
      return
    }
    const onFocus = () => {
      waitRef.current = freshWait()
      inputRef.current = freshInput()
      sampleRef.current()
    }
    const onBlur = () => {
      inputRef.current = freshInput()
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    const timer = setInterval(() => {
      sampleRef.current()
      syncOverflow(pendingId)
    }, CHECK_INTERVAL_MS)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
    }
  }, [pendingId, pendingName, pendingText, syncOverflow])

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
          <p ref={headingRef} id={headingId} className="min-w-0 break-words text-ink-muted">
            {unnamedApp ? (
              <span className="font-medium text-ink">This App</span>
            ) : (
              <bdi className="font-medium break-words text-ink">{pending.origin.name}</bdi>
            )}{' '}
            wants to send this message to the chat:
          </p>
          <div
            ref={textBoxRef}
            tabIndex={0}
            role="region"
            aria-label="Message text"
            data-slot="app-ask-text"
            onScroll={() => syncOverflow(pending.id)}
            className="max-h-48 overflow-y-auto rounded-md border border-separator bg-background px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {pending.text}
          </div>
          {/* Fixed-height hint slot so scrolling to the bottom never shifts Send. */}
          <div className="h-4 min-h-4 text-[11px] leading-4 text-ink-muted">
            {hasMoreBelow ? (
              <span data-slot="app-ask-more">More below — scroll to read all</span>
            ) : (
              <span aria-hidden="true" className="invisible">&nbsp;</span>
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
                inputRef.current.pointerDown = true
                inputRef.current.pointerArmed =
                  event.nativeEvent.isTrusted &&
                  sample(true) &&
                  nowRef.current() - waitRef.current.since >= APP_ASK_COOLDOWN_MS
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                inputRef.current.keyDown = true
                inputRef.current.blurredKey = false
                if (
                  !event.nativeEvent.isTrusted ||
                  event.repeat ||
                  !sample() ||
                  nowRef.current() - waitRef.current.since < APP_ASK_COOLDOWN_MS
                ) {
                  event.preventDefault()
                  inputRef.current.armedKey = null
                  inputRef.current.blockedKey = true
                  return
                }
                inputRef.current.armedKey = event.key
                inputRef.current.blockedKey = false
              }}
              onBlur={() => {
                if (inputRef.current.keyDown) inputRef.current.blurredKey = true
                inputRef.current.armedKey = null
                inputRef.current.pointerDown = false
                inputRef.current.pointerArmed = false
              }}
              onClick={(event) => {
                const input = inputRef.current
                inputRef.current = freshInput()
                if (!event.nativeEvent.isTrusted) return
                const isPointer = event.nativeEvent.detail > 0 || input.pointerDown
                if (!sample(isPointer)) return
                if (nowRef.current() - waitRef.current.since < APP_ASK_COOLDOWN_MS) return
                if (event.nativeEvent.detail === 0) {
                  if (input.pointerDown && !input.pointerArmed) return
                  if (input.blurredKey) return
                  if (input.keyDown && (!input.armedKey || input.blockedKey)) return
                } else if (input.pointerDown && !input.pointerArmed) {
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
