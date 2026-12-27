'use client'

import { useId, useMemo, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { visibleTextSegments } from '@/lib/theorem/visible-text'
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

const ALLOW_COOLDOWN_MS = 500

const FIXED_LABELS = {
  deny: 'Deny',
  alwaysAllow: 'Always allow',
  allowOnce: 'Allow once',
} as const

// Spelled-out codes wear a distinct inline frame so literal `⟨U+202E⟩` text
// cannot pass for an escaped hidden character.
function VisibleText({ text }: { text: string }) {
  const parts = useMemo(() => visibleTextSegments(text), [text])
  if (parts.length === 0) return null
  if (parts.length === 1 && parts[0]?.kind === 'text') return parts[0].text
  return (
    <>
      {parts.map((part, index) =>
        part.kind === 'code' ? (
          <span
            key={index}
            data-slot="unseen-char"
            className="mx-0.5 inline-block rounded-sm border border-current/35 bg-current/15 px-1 font-mono text-[0.85em] leading-snug align-baseline"
          >
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </>
  )
}

// Text the person decides on keeps its lines and indentation as written.
const written = 'whitespace-pre-wrap break-words'

type AskedSnapshot = {
  title: string
  subtitle: string
  description: string | undefined
  command: string | undefined
  details: readonly { label: string; value: string }[] | undefined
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
 * Whether the bounded approval body holds more than it shows. Observes both the
 * scroll box and its inner content wrapper so late font swaps or content growth
 * inside a clamped height still update the hint and keyboard tab stop.
 */
function useBodyScrolls(changeCount: number) {
  const ref = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  const hintId = useId()

  useIsomorphicLayoutEffect(() => {
    const box = ref.current
    if (!box) {
      setScrolls(false)
      return
    }
    if (changeCount > 0) {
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
  }, [changeCount])

  return {
    ref,
    contentRef,
    scrolls,
    hintId,
    tabIndex: scrolls ? 0 : undefined,
    describedBy: scrolls ? hintId : undefined,
  }
}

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
  const { receiptRef, focusHandlers } = useReceiptFocus<HTMLDivElement>(props)
  const actionsRef = useRef<HTMLDivElement>(null)

  const currentAsked: AskedSnapshot = {
    title,
    subtitle,
    description,
    command,
    details,
    allowOnceLabel,
    alwaysAllowLabel,
    denyLabel,
  }
  const [asked, setAsked] = useState<{
    snapshot: AskedSnapshot
    changeCount: number
    cooldownChange: number
  }>(() => ({
    snapshot: currentAsked,
    changeCount: 0,
    cooldownChange: 0,
  }))
  if (!sameAsked(asked.snapshot, currentAsked)) {
    const nextChange = asked.changeCount + 1
    setAsked({
      snapshot: currentAsked,
      changeCount: nextChange,
      cooldownChange: state === 'request' ? nextChange : asked.cooldownChange,
    })
  }
  const [clearedCooldown, setClearedCooldown] = useState(0)
  const allowBlocked =
    state === 'request' &&
    asked.cooldownChange > 0 &&
    clearedCooldown < asked.cooldownChange

  const body = useBodyScrolls(asked.changeCount)

  // When what is asked changes while the card is waiting: blur a focused
  // approval button and disarm Allow for 500 ms (Deny stays immediate).
  useIsomorphicLayoutEffect(() => {
    if (!allowBlocked) return
    const active = document.activeElement
    if (active instanceof HTMLElement && actionsRef.current?.contains(active)) {
      if (active instanceof HTMLButtonElement && active.disabled) {
        active.disabled = false
        active.blur()
        active.disabled = true
      } else {
        active.blur()
      }
    }
    const target = asked.cooldownChange
    const timer = setTimeout(() => {
      setClearedCooldown(target)
    }, ALLOW_COOLDOWN_MS)
    return () => clearTimeout(timer)
  }, [allowBlocked, asked.cooldownChange])

  // Buttons always carry our fixed words so a server-supplied label cannot
  // dress up Allow as Deny. Any differing supplied name is shown in the body
  // through the same visible-text rule.
  const suppliedOptions: Array<{ action: string; label: string }> = []
  if (onDeny && denyLabel.length > 0 && denyLabel !== FIXED_LABELS.deny) {
    suppliedOptions.push({ action: FIXED_LABELS.deny, label: denyLabel })
  }
  if (
    onAlwaysAllow &&
    alwaysAllowLabel.length > 0 &&
    alwaysAllowLabel !== FIXED_LABELS.alwaysAllow
  ) {
    suppliedOptions.push({
      action: FIXED_LABELS.alwaysAllow,
      label: alwaysAllowLabel,
    })
  }
  if (
    onAllowOnce &&
    allowOnceLabel.length > 0 &&
    allowOnceLabel !== FIXED_LABELS.allowOnce
  ) {
    suppliedOptions.push({
      action: FIXED_LABELS.allowOnce,
      label: allowOnceLabel,
    })
  }

  const handleAllowOnce = () => {
    if (allowBlocked) return
    onAllowOnce?.()
  }

  const handleAlwaysAllow = () => {
    if (allowBlocked) return
    onAlwaysAllow?.()
  }

  const buttonWrap =
    'max-w-full min-h-8 h-auto whitespace-normal break-words py-1.5 text-left'

  return (
    <Alert
      {...props}
      {...focusHandlers}
      // Announced while it asks; a settled card is only a record.
      role={state === 'request' ? 'alert' : 'group'}
      variant={variant}
      data-variant={variant}
      data-slot="approval-card"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cn('max-w-sm', liveEnter, className)}
    >
      {/* The Alert places a direct <svg> or painted mark child; every mark passed here is one. */}
      {icon ?? <Icon.Key aria-hidden />}
      <div className="flex min-w-0 flex-col gap-2">
        <div
          ref={body.ref}
          data-slot="approval-card-body"
          tabIndex={body.tabIndex}
          role={body.scrolls ? 'region' : undefined}
          aria-labelledby={body.scrolls ? titleId : undefined}
          aria-describedby={body.describedBy}
          className="max-h-[min(56dvh,28rem)] overflow-y-auto rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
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

              {state === 'request' && suppliedOptions.length > 0 ? (
                <dl
                  data-slot="approval-card-option-labels"
                  className={cn(
                    field,
                    'flex flex-col gap-1.5 rounded-xl px-3.5 py-2 text-xs',
                  )}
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
              ) : null}
            </AlertDescription>
          </div>
        </div>

        {/* Fixed 1-line slot keeps buttons from shifting if overflow flips after first paint. */}
        <div className="text-ink-muted min-h-4 text-xs leading-4">
          {body.scrolls ? (
            <p id={body.hintId}>Scroll to read all of it.</p>
          ) : null}
        </div>

        <div
          ref={actionsRef}
          className="flex min-h-8 flex-wrap items-center justify-end gap-2"
        >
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
                  disabled={allowBlocked}
                  onClick={handleAlwaysAllow}
                  className={cn(
                    ghostButton,
                    buttonWrap,
                    'px-3.5 text-xs font-medium disabled:pointer-events-none disabled:opacity-50',
                  )}
                >
                  {FIXED_LABELS.alwaysAllow}
                </button>
              )}
              {onAllowOnce && (
                <button
                  type="button"
                  data-slot="approval-card-allow-once"
                  disabled={allowBlocked}
                  onClick={handleAllowOnce}
                  className={cn(
                    variant === 'destructive'
                      ? 'bg-error-ink text-on-redwood transition-[background-color,scale] duration-150 hover:bg-error-ink/90 motion-reduce:transition-none'
                      : inkButton,
                    buttonWrap,
                    'flex items-center rounded-full px-3.5 text-xs font-medium disabled:pointer-events-none disabled:opacity-50',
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
                <>
                  <Icon.Refresh className="text-muted-foreground mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
                  <span className={cn(written, 'min-w-0')}>
                    <VisibleText text={statusLabel ?? receiptText.running} />
                  </span>
                </>
              ) : state === 'denied' ? (
                <>
                  <Icon.Close className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
                  <span className={cn(written, 'min-w-0')}>
                    <VisibleText text={statusLabel ?? receiptText.denied} />
                  </span>
                </>
              ) : (
                <>
                  <Icon.Approved className="mt-0.5 size-3.5 shrink-0" />
                  <span className={cn(written, 'min-w-0')}>
                    <VisibleText text={statusLabel ?? receiptText.done} />
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </Alert>
  )
}
