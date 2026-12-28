'use client'

import { useId, useRef, useState } from 'react'
import type { ComponentProps, KeyboardEvent, ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { VisibleText } from '@/components/ui/visible-text'
import { eachGraphemeCluster, visibleText } from '@/lib/theorem/visible-text'
import { cn } from '@/lib/utils'
import { useIsomorphicLayoutEffect } from '../utils/useIsomorphicLayoutEffect'
import { field, ghostButton, inkButton, liveEnter, mono } from './surfaces'
import { useReceiptFocus } from './receipt-focus'

export type ApprovalState = 'request' | 'running' | 'done' | 'denied'

const receiptText: Record<Exclude<ApprovalState, 'request'>, string> = {
  running: 'Approved, running',
  done: 'Finished',
  denied: 'Denied',
}

const ALLOW_SETTLE_MS = 500

/** Past this length, or with a line break, a title is a text to read, not a name. */
const LONG_TITLE = 120
/** Past this length, a screen reader hears that a request waits, not all of it. */
const ANNOUNCED = 600
/** Past this many characters a text counts as long however little it draws. */
const MEASURED = 4096

/** The length a text draws at, measured only while it is short. */
function drawnLength(text: string | undefined): number {
  if (!text) return 0
  return text.length > MEASURED ? text.length : visibleText(text).length
}

function briefSubtitleOf(text: string): { cut: boolean; shown: string } {
  const nl = text.indexOf('\n')
  const firstLine = nl === -1 ? text : text.slice(0, nl)
  let shown = ''
  let drawn = 0
  let count = 0
  let over = false
  for (const unit of eachGraphemeCluster(firstLine)) {
    const unitDrawn = visibleText(unit).length
    if (count >= LONG_TITLE || (drawn > 0 && drawn + unitDrawn > LONG_TITLE)) {
      over = true
      break
    }
    if (unitDrawn > LONG_TITLE) {
      let part = ''
      let partDrawn = 0
      let cpCount = 0
      for (const cp of unit) {
        if (cpCount >= LONG_TITLE) break
        const next = part + cp
        const nextDrawn = visibleText(next).length
        if (partDrawn > 0 && nextDrawn > LONG_TITLE) break
        part = next
        partDrawn = nextDrawn
        cpCount += 1
      }
      shown = part
      over = true
      break
    }
    shown += unit
    drawn += unitDrawn
    count += 1
  }
  const cut = over || nl !== -1
  return { cut, shown: cut ? `${shown}…` : text }
}

const FIXED_LABELS = {
  deny: 'Deny',
  alwaysAllow: 'Always allow',
  allowOnce: 'Allow once',
} as const

// Text the person decides on keeps its lines and indentation as written.
const written = 'whitespace-pre-wrap break-words'

type AskedSnapshot = {
  title: string
  subtitle: string
  description: string | undefined
  command: string | undefined
  // Details are compared in order: reordering changes what the person reads
  // first and therefore counts as a change that re-arms the 500 ms guard.
  details: readonly { label: string; value: string }[] | undefined
  hasAllowOnce: boolean
  hasAlwaysAllow: boolean
  hasDeny: boolean
  allowOnceLabel: string
  alwaysAllowLabel: string
  denyLabel: string
}

function sameAsked(a: AskedSnapshot, b: AskedSnapshot): boolean {
  if (
    a.title !== b.title ||
    a.subtitle !== b.subtitle ||
    a.description !== b.description ||
    a.command !== b.command ||
    a.hasAllowOnce !== b.hasAllowOnce ||
    a.hasAlwaysAllow !== b.hasAlwaysAllow ||
    a.hasDeny !== b.hasDeny ||
    a.allowOnceLabel !== b.allowOnceLabel ||
    a.alwaysAllowLabel !== b.alwaysAllowLabel ||
    a.denyLabel !== b.denyLabel
  ) {
    return false
  }
  const ad = a.details ?? []
  const bd = b.details ?? []
  if (ad.length !== bd.length) return false
  for (let i = 0; i < ad.length; i += 1) {
    if (ad[i]?.label !== bd[i]?.label || ad[i]?.value !== bd[i]?.value) {
      return false
    }
  }
  return true
}

/**
 * Whether a bounded box holds more than it shows. Observes both the scroll box
 * and its inner content wrapper so late font swaps or content growth inside a
 * clamped height still update the hint and keyboard tab stop.
 */
function useOverflow<T extends HTMLElement = HTMLDivElement>(
  revision: number,
  active = true,
) {
  const ref = useRef<HTMLDivElement>(null)
  const contentRef = useRef<T>(null)
  const [scrolls, setScrolls] = useState(false)
  const hintId = useId()

  useIsomorphicLayoutEffect(() => {
    const box = ref.current
    if (!active || !box) {
      setScrolls(false)
      return
    }
    if (revision > 1) {
      box.scrollTop = 0
    }
    let cancelled = false
    const measure = () => {
      if (cancelled) return
      setScrolls(box.scrollHeight > box.clientHeight + 1)
    }
    measure()
    void document.fonts?.ready?.then(measure)
    const onFontsLoaded = () => measure()
    document.fonts?.addEventListener?.('loadingdone', onFontsLoaded)
    const resized =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(measure)
    resized?.observe(box)
    if (contentRef.current) resized?.observe(contentRef.current)
    return () => {
      cancelled = true
      document.fonts?.removeEventListener?.('loadingdone', onFontsLoaded)
      resized?.disconnect()
    }
  }, [revision, active])

  const overflowing = active && scrolls
  return {
    ref,
    contentRef,
    scrolls: overflowing,
    hintId,
    tabIndex: overflowing ? 0 : undefined,
    describedBy: overflowing ? hintId : undefined,
  }
}

// Direct callers reusing one card across distinct requests should pass key={requestId}.
export function ApprovalCard({
  state,
  command,
  title,
  subtitle,
  description,
  details,
  variant = 'default',
  icon,
  onAllowOnce,
  onAlwaysAllow,
  onDeny,
  allowOnceLabel = FIXED_LABELS.allowOnce,
  alwaysAllowLabel = FIXED_LABELS.alwaysAllow,
  denyLabel = FIXED_LABELS.deny,
  statusLabel,
  className,
  ...props
}: Omit<
  ComponentProps<'div'>,
  | 'children'
  | 'state'
  | 'command'
  | 'title'
  | 'subtitle'
  | 'description'
  | 'details'
  | 'variant'
  | 'icon'
  | 'onAllowOnce'
  | 'onAlwaysAllow'
  | 'onDeny'
  | 'allowOnceLabel'
  | 'alwaysAllowLabel'
  | 'denyLabel'
  | 'statusLabel'
> & {
  state: ApprovalState
  command?: string | undefined
  title: string
  subtitle: string
  description?: string | undefined
  details?: readonly { label: string; value: string }[] | undefined
  variant?: 'default' | 'destructive' | undefined
  icon?: ReactNode | undefined
  onAllowOnce?: (() => void) | undefined
  onAlwaysAllow?: (() => void) | undefined
  onDeny?: (() => void) | undefined
  allowOnceLabel?: string | undefined
  alwaysAllowLabel?: string | undefined
  denyLabel?: string | undefined
  statusLabel?: string | undefined
}) {
  const titleId = useId()
  const descriptionId = useId()
  const titleDrawnLength = drawnLength(title)
  const longTitle = titleDrawnLength > LONG_TITLE || title.includes('\n')
  const named = longTitle
    ? {
        'aria-label':
          state === 'request' ? 'Review this request' : 'Approval record',
      }
    : { 'aria-labelledby': titleId }
  const { receiptRef, focusHandlers } = useReceiptFocus<HTMLDivElement>(props)

  // Allow works once the current request has been drawn unchanged for 500 ms
  // while the page is visible. Deny works at once, always.
  const currentAsked: AskedSnapshot = {
    title,
    subtitle,
    description,
    command,
    details,
    hasAllowOnce: Boolean(onAllowOnce),
    hasAlwaysAllow: Boolean(onAlwaysAllow),
    hasDeny: Boolean(onDeny),
    allowOnceLabel,
    alwaysAllowLabel,
    denyLabel,
  }
  const [asked, setAsked] = useState<{
    snapshot: AskedSnapshot
    state: ApprovalState
    revision: number
    alertEpoch: number
    changed: boolean
  }>(() => ({
    snapshot: currentAsked,
    state,
    revision: 1,
    alertEpoch: 1,
    changed: false,
  }))
  const [settledRevision, setSettledRevision] = useState(0)
  const contentChanged = !sameAsked(asked.snapshot, currentAsked)
  const needReturnWait =
    state === 'request' &&
    asked.state !== 'request' &&
    settledRevision >= asked.revision
  const wasBlocked = state === 'request' && settledRevision < asked.revision
  if (contentChanged || needReturnWait || asked.state !== state) {
    const bumpAlert = (contentChanged && !wasBlocked) || needReturnWait
    setAsked({
      snapshot: currentAsked,
      state,
      revision:
        contentChanged || needReturnWait ? asked.revision + 1 : asked.revision,
      alertEpoch: bumpAlert ? asked.alertEpoch + 1 : asked.alertEpoch,
      changed: contentChanged ? true : needReturnWait ? false : asked.changed,
    })
  }
  const allowBlocked = state === 'request' && settledRevision < asked.revision

  // Buttons always carry our fixed words so a server-supplied label cannot
  // dress up Allow as Deny. Differing supplied names sit outside the scrolling
  // text right above the buttons so they stay visible on screen.
  const suppliedOptions = [
    onDeny ? { action: FIXED_LABELS.deny, label: denyLabel } : null,
    onAlwaysAllow
      ? { action: FIXED_LABELS.alwaysAllow, label: alwaysAllowLabel }
      : null,
    onAllowOnce
      ? { action: FIXED_LABELS.allowOnce, label: allowOnceLabel }
      : null,
  ].filter(
    (option): option is NonNullable<typeof option> =>
      option !== null &&
      option.label.length > 0 &&
      option.label !== option.action,
  )

  const fixedButtonsLength =
    (onDeny ? FIXED_LABELS.deny.length : 0) +
    (onAlwaysAllow ? FIXED_LABELS.alwaysAllow.length : 0) +
    (onAllowOnce ? FIXED_LABELS.allowOnce.length : 0) +
    suppliedOptions.reduce((sum, option) => sum + option.action.length, 0)
  const announcedBriefly =
    state === 'request' &&
    fixedButtonsLength +
      titleDrawnLength +
      [
        subtitle,
        description,
        command,
        ...suppliedOptions.map((option) => option.label),
        ...(details ?? []).flatMap((detail) => [detail.label, detail.value]),
      ].reduce((length, text) => length + drawnLength(text), 0) >
      ANNOUNCED
  const briefSubtitle = announcedBriefly ? briefSubtitleOf(subtitle) : undefined

  const showSuppliedOptions = state === 'request' && suppliedOptions.length > 0
  const body = useOverflow(asked.revision, true)
  const optionsBox = useOverflow<HTMLDListElement>(
    asked.revision,
    showSuppliedOptions,
  )

  // One effect, one timer: starts when in `request` and the page is visible;
  // restarts from zero on asked change, return to `request`, or visibility
  // return (`visibilitychange`, `pageshow`); clears on hide, `pagehide`, and
  // unmount.
  useIsomorphicLayoutEffect(() => {
    if (!allowBlocked) return
    const target = asked.revision
    let timer: ReturnType<typeof setTimeout> | undefined

    const stop = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
    const start = () => {
      stop()
      if (document.visibilityState === 'visible') {
        timer = setTimeout(() => {
          timer = undefined
          setSettledRevision(target)
        }, ALLOW_SETTLE_MS)
      }
    }
    const onVisibilityChange = () =>
      document.visibilityState === 'visible' ? start() : stop()

    start()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pageshow', start)
    window.addEventListener('pagehide', stop)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pageshow', start)
      window.removeEventListener('pagehide', stop)
    }
  }, [allowBlocked, asked.revision])

  // Ignore held keys (`event.repeat`) and any Space pressed down before the
  // current request settled so key hold/release cannot answer across a change.
  const spaceRevisionRef = useRef<number | null>(null)
  const ignoreSpaceClickRef = useRef(false)

  const handleAllowKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const isSpace = event.key === ' ' || event.key === 'Spacebar'
    if (event.key !== 'Enter' && !isSpace) return
    if (event.repeat || allowBlocked) {
      event.preventDefault()
      if (isSpace && !event.repeat) spaceRevisionRef.current = -1
      return
    }
    ignoreSpaceClickRef.current = false
    if (isSpace) spaceRevisionRef.current = asked.revision
  }

  const handleAllowKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Spacebar') return
    const started = spaceRevisionRef.current
    spaceRevisionRef.current = null
    if (allowBlocked || (started !== null && started !== asked.revision)) {
      event.preventDefault()
      ignoreSpaceClickRef.current = true
      setTimeout(() => {
        ignoreSpaceClickRef.current = false
      }, 0)
    }
  }

  const clearSpaceState = () => {
    spaceRevisionRef.current = null
    ignoreSpaceClickRef.current = false
  }

  const handleAllowClick = (action: (() => void) | undefined) => {
    if (ignoreSpaceClickRef.current) {
      ignoreSpaceClickRef.current = false
      return
    }
    if (allowBlocked) return
    action?.()
  }

  const allowButtonProps = (action: (() => void) | undefined) => ({
    'aria-disabled': allowBlocked || undefined,
    onKeyDown: handleAllowKeyDown,
    onKeyUp: handleAllowKeyUp,
    onBlur: clearSpaceState,
    onPointerDown: clearSpaceState,
    onClick: () => handleAllowClick(action),
  })

  const buttonWrap =
    'max-w-full min-h-8 h-auto whitespace-normal break-words py-1.5 text-left'

  return (
    <Alert
      {...props}
      {...focusHandlers}
      // Announced while it asks; a settled card is only a record.
      role={state === 'request' && !announcedBriefly ? 'alert' : 'group'}
      variant={variant}
      data-variant={variant}
      data-slot="approval-card"
      {...named}
      aria-describedby={description ? descriptionId : undefined}
      className={cn('max-w-sm', liveEnter, className)}
    >
      {/* The Alert places a direct <svg> or painted mark child; every mark passed here is one. */}
      {icon ?? <Icon.Key aria-hidden />}
      <div className="flex min-w-0 flex-col gap-2">
        {briefSubtitle ? (
          <p key={asked.alertEpoch} role="alert" className="sr-only">
            A long request is waiting for your approval.{' '}
            <VisibleText text={briefSubtitle.shown} />
            {briefSubtitle.cut ? ' The full text is in the card.' : null}
          </p>
        ) : null}
        <div
          ref={body.ref}
          data-slot="approval-card-body"
          tabIndex={body.tabIndex}
          role={body.scrolls ? 'region' : undefined}
          aria-label={body.scrolls ? 'Request text' : undefined}
          aria-describedby={body.describedBy}
          className={cn(
            showSuppliedOptions
              ? 'max-h-[min(40dvh,20rem)]'
              : 'max-h-[min(56dvh,28rem)]',
            'overflow-y-auto rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
          )}
        >
          <div
            ref={body.contentRef}
            data-slot="approval-card-content"
            className="flex min-w-0 flex-col gap-3"
          >
            <AlertTitle
              id={titleId}
              className={cn(written, 'mb-0 text-sm leading-snug font-medium')}
            >
              <VisibleText text={title} />
            </AlertTitle>
            <AlertDescription className="flex min-w-0 flex-col gap-3">
              <p
                data-slot="approval-card-subtitle"
                className={cn(written, 'text-ink-muted text-xs')}
              >
                <VisibleText text={subtitle} />
              </p>

              {description ? (
                <p
                  id={descriptionId}
                  className={cn(written, 'text-foreground/60 text-sm')}
                >
                  <VisibleText text={description} />
                </p>
              ) : null}

              {command ? (
                <div
                  data-slot="approval-card-command"
                  className={cn(
                    field,
                    written,
                    'text-foreground/70 rounded-xl px-3.5 py-2.5 font-mono text-xs',
                  )}
                >
                  <VisibleText text={command} />
                </div>
              ) : null}

              {details?.length ? (
                <dl
                  className={cn(
                    field,
                    'flex flex-col gap-2 rounded-xl px-3.5 py-2.5',
                  )}
                >
                  {details.map((detail, index) => (
                    <div
                      key={`${detail.label}-${index}`}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4 text-xs"
                    >
                      <dt
                        className={cn(mono, written, 'text-muted-foreground')}
                      >
                        <VisibleText text={detail.label} />
                      </dt>
                      <dd className={cn(written, 'text-foreground/80 min-w-0')}>
                        <VisibleText text={detail.value} />
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </AlertDescription>
          </div>
        </div>

        {/* Fixed 1-line slot keeps buttons from shifting if overflow flips after first paint. */}
        <div
          data-slot="approval-card-hint-slot"
          className="text-ink-muted min-h-4 text-xs leading-4"
        >
          {body.scrolls ? (
            <p id={body.hintId}>Scroll to read all of it.</p>
          ) : null}
        </div>

        {showSuppliedOptions ? (
          <div className="flex min-w-0 flex-col gap-1">
            <div
              ref={optionsBox.ref}
              data-slot="approval-card-option-labels"
              tabIndex={optionsBox.tabIndex}
              role={optionsBox.scrolls ? 'region' : undefined}
              aria-label={optionsBox.scrolls ? 'Option labels' : undefined}
              aria-describedby={optionsBox.describedBy}
              className={cn(
                field,
                'max-h-[min(14dvh,7rem)] overflow-y-auto rounded-xl px-3.5 py-2 text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
              )}
            >
              <dl
                ref={optionsBox.contentRef}
                data-slot="approval-card-option-labels-content"
                className="flex min-w-0 flex-col gap-1.5"
              >
                {suppliedOptions.map((option) => (
                  <div
                    key={option.action}
                    className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-2"
                  >
                    <dt className="text-muted-foreground font-medium">
                      {option.action}:
                    </dt>
                    <dd className={cn(written, 'text-foreground/80 min-w-0')}>
                      <VisibleText text={option.label} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div
              data-slot="approval-card-options-hint-slot"
              className="text-ink-muted min-h-4 text-xs leading-4"
            >
              {optionsBox.scrolls ? (
                <p id={optionsBox.hintId}>
                  Scroll options to read all of them.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="flex min-h-8 flex-wrap items-center justify-end gap-2">
          {state === 'request' ? (
            <>
              {onDeny && (
                <button
                  type="button"
                  data-slot="approval-card-deny"
                  onClick={onDeny}
                  className={cn(
                    ghostButton,
                    buttonWrap,
                    'px-3.5 text-xs font-medium',
                  )}
                >
                  {FIXED_LABELS.deny}
                </button>
              )}
              {onAlwaysAllow && (
                <button
                  type="button"
                  data-slot="approval-card-always-allow"
                  {...allowButtonProps(onAlwaysAllow)}
                  className={cn(
                    ghostButton,
                    buttonWrap,
                    'px-3.5 text-xs font-medium aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                  )}
                >
                  {FIXED_LABELS.alwaysAllow}
                </button>
              )}
              {onAllowOnce && (
                <button
                  type="button"
                  data-slot="approval-card-allow-once"
                  {...allowButtonProps(onAllowOnce)}
                  className={cn(
                    variant === 'destructive'
                      ? 'bg-error-ink text-on-redwood transition-[background-color,scale] duration-150 hover:bg-error-ink/90 motion-reduce:transition-none'
                      : inkButton,
                    buttonWrap,
                    'flex items-center rounded-full px-3.5 text-xs font-medium aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                  )}
                >
                  {FIXED_LABELS.allowOnce}
                </button>
              )}
            </>
          ) : (
            <div
              key={state}
              ref={receiptRef}
              tabIndex={-1}
              role="status"
              className="fade-in animate-in text-muted-foreground flex min-w-0 items-start gap-2 text-xs duration-300 motion-reduce:animate-none"
            >
              {state === 'running' ? (
                <Icon.Refresh className="text-muted-foreground mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
              ) : state === 'denied' ? (
                <Icon.Close className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
              ) : (
                <Icon.Approved className="mt-0.5 size-3.5 shrink-0" />
              )}
              <span className={cn(written, 'min-w-0')}>
                <VisibleText text={statusLabel || receiptText[state]} />
              </span>
            </div>
          )}
        </div>

        {/* Below the buttons so appearing or clearing never shifts them. */}
        <p
          role="status"
          data-slot="approval-card-change-notice"
          className="text-ink-muted text-right text-xs leading-4 empty:sr-only"
        >
          {allowBlocked && asked.changed ? 'This request just changed.' : null}
        </p>
      </div>
    </Alert>
  )
}
