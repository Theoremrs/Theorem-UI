// SOURCING: the app's Button and theme tokens. Host-side confirmation strip
// shown outside a running App's frame: displays the snapshotted App name and
// full plain text, keeps focus untouched with aria-disabled while waiting, and
// posts only on a trusted person press of Send after 500 ms unchanged while
// the page is visible.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { subscribeSessionOwner } from '@/lib/theorem/client'
import type { MessageOrigin } from '@/lib/theorem/message-origin'

const APP_ASK_SETTLE_MS = 500

/** A snapshotted message request from a running App waiting for the person. */
export interface PendingAppAsk {
  readonly id: string
  readonly documentId?: string
  readonly conversation?: string
  readonly origin: MessageOrigin
  readonly text: string
}

export function announcementForAsk(ask: PendingAppAsk | undefined): string {
  if (!ask) return ''
  return ask.origin.name === 'App'
    ? 'This App wants to send a message to this chat.'
    : `${ask.origin.name} wants to send a message to this chat.`
}

export function AskLiveNotice({ text }: { text: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="sr-only pointer-events-none"
    >
      {text}
    </div>
  )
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
  announce = true,
}: {
  pending: PendingAppAsk | undefined
  onSend: () => void
  onCancel: () => void
  announce?: boolean
}) {
  const headingId = useId()
  const textBoxRef = useRef<HTMLDivElement | null>(null)
  const pressRef = useRef(freshPress())
  const pageHiddenRef = useRef(false)
  const [ownerEpoch, setOwnerEpoch] = useState(0)
  const [readyKey, setReadyKey] = useState<string | null>(null)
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
  const ready = askKey !== null && readyKey === askKey

  useLayoutEffect(() => {
    const held = pressRef.current.keyHeld
    pressRef.current = { ...freshPress(), keyHeld: held, blockedKey: held }
    if (!askKey) return
    if (textBoxRef.current) textBoxRef.current.scrollTop = 0

    let timer: ReturnType<typeof setTimeout> | undefined
    const clear = (hidePage = false) => {
      if (hidePage) pageHiddenRef.current = true
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      pressRef.current.spaceArmed = false
      pressRef.current.pointerReady = false
      if (pressRef.current.keyHeld) pressRef.current.blockedKey = true
      setReadyKey(null)
    }
    const start = (showPage = false) => {
      if (showPage) pageHiddenRef.current = false
      clear()
      if (
        pageHiddenRef.current ||
        (typeof document !== 'undefined' &&
          document.visibilityState === 'hidden')
      )
        return
      timer = setTimeout(() => {
        timer = undefined
        setReadyKey(askKey)
      }, APP_ASK_SETTLE_MS)
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') clear()
      else start(true)
    }
    const onPageShow = () => start(true)
    const onPageHide = () => clear(true)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('pagehide', onPageHide)
    start()

    return () => {
      if (timer !== undefined) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [askKey])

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

  return (
    <>
      {announce && <AskLiveNotice text={announcementForAsk(pending)} />}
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
            className="flex flex-wrap items-center justify-end gap-2"
          >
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
                if (event.key === 'Enter' || event.key === ' ')
                  pressRef.current.keyHeld = false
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
