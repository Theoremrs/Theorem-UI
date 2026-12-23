'use client'

import { trim } from 'lodash-es'
import { useCallback, useId, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { cn } from '@/lib/utils'
import { useIsomorphicLayoutEffect } from '../utils/useIsomorphicLayoutEffect'
import { field, ghostButton, inkButton, liveEnter, mono } from './surfaces'
import { useReceiptFocus } from './receipt-focus'
import { spelledOut } from './spelled-out'

export type ApprovalState = 'request' | 'running' | 'done' | 'denied'

const receiptText: Record<Exclude<ApprovalState, 'request'>, string> = {
  running: 'Approved, running',
  done: 'Finished',
  denied: 'Denied',
}

/** Past this length, or with a line break, a title is a text to read, not a heading. */
const LONG_TITLE = 120
/** Past this length, arguments scroll in place too. */
const LONG_COMMAND = 400
/** Past this length, a screen reader hears that a request waits, not all of it. */
const ANNOUNCED = 600

/**
 * A long request in full, as plain text, scrolling in place so the buttons stay
 * close, and saying when part of it is still out of sight.
 */
function RequestText({
  text,
  label,
  slot,
  textClassName,
}: {
  text: string
  label: string
  slot: string
  textClassName: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLParagraphElement>(null)
  const [rest, setRest] = useState<'none' | 'below' | 'seen'>('none')

  const measure = useCallback(() => {
    const box = boxRef.current
    if (!box) return
    // A pixel of slack: zoomed pages report fractional scroll positions.
    const hidden = box.scrollHeight - box.clientHeight
    setRest(
      hidden <= 1 ? 'none' : hidden - box.scrollTop > 1 ? 'below' : 'seen',
    )
  }, [])

  useIsomorphicLayoutEffect(() => {
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    // The box changes with the window, the text inside it with its width and fonts.
    for (const element of [boxRef.current, textRef.current])
      if (element) observer.observe(element)
    return () => observer.disconnect()
  }, [measure, text])

  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={boxRef}
        tabIndex={0}
        role="region"
        aria-label={label}
        data-slot={slot}
        onScroll={measure}
        className={cn(
          field,
          'max-h-[min(12rem,35dvh)] overflow-y-auto rounded-xl px-3.5 py-2.5 outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
        )}
      >
        <p
          ref={textRef}
          className={cn(
            'leading-normal [overflow-wrap:anywhere] whitespace-pre-wrap',
            textClassName,
          )}
        >
          {text}
        </p>
      </div>
      {rest === 'none' ? null : (
        // Hidden rather than removed at the end, so the buttons do not move.
        <p
          data-slot="approval-card-more"
          className={cn(
            'text-foreground flex items-center gap-1 text-xs font-medium',
            rest === 'seen' && 'invisible',
          )}
        >
          <Icon.ChevronDown aria-hidden className="size-3.5" />
          More below, scroll to read it all
        </p>
      )}
    </div>
  )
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
  allowOnceLabel = 'Allow once',
  alwaysAllowLabel = 'Always allow',
  denyLabel = 'Deny',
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
  // The request and its names come from a model or a program: nothing in them
  // may hide or reorder what a person is about to allow.
  // Not a pattern: `[ \t\r\n]+$` takes quadratic time on a long run of blanks.
  // The title is the server's summary, which carries its own wrap points.
  const said = spelledOut(trim(title, ' \t\r\n'), { wrapPoints: true })
  const long = said.length > LONG_TITLE || said.includes('\n')
  const argued = command ? spelledOut(command) : undefined
  const tall =
    argued !== undefined &&
    (argued.length > LONG_COMMAND || argued.includes('\n'))
  const unannounced =
    state === 'request' && said.length + (argued?.length ?? 0) > ANNOUNCED
  const spelledSubtitle = spelledOut(subtitle)
  const { receiptRef, focusHandlers } = useReceiptFocus<HTMLDivElement>(props)

  return (
    <Alert
      {...props}
      {...focusHandlers}
      // Announced while it asks; a settled card is only a record.
      role={state === 'request' && !unannounced ? 'alert' : 'group'}
      variant={variant}
      data-variant={variant}
      data-slot="approval-card"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cn('max-w-sm', liveEnter, className)}
    >
      {/* The Alert places a direct <svg> or painted mark child; every mark passed here is one. */}
      {icon ?? <Icon.Key aria-hidden />}
      <AlertTitle
        id={titleId}
        className="text-sm font-medium whitespace-pre-wrap"
      >
        {long ? 'Review this request' : said}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <p className="text-ink-muted text-xs">{spelledSubtitle}</p>

        {unannounced ? (
          <p role="alert" className="sr-only">
            A long request is waiting for your approval. {spelledSubtitle}
          </p>
        ) : null}

        {long ? (
          <RequestText
            text={said}
            label="Full request"
            slot="approval-card-request"
            textClassName="text-foreground text-sm"
          />
        ) : null}

        {description ? (
          <p id={descriptionId} className="text-foreground/60 text-sm">
            {spelledOut(description)}
          </p>
        ) : null}

        {argued === undefined ? null : tall ? (
          <RequestText
            text={argued}
            label="Arguments"
            slot="approval-card-command"
            textClassName="text-foreground/70 font-mono text-xs"
          />
        ) : (
          <div
            className={cn(
              field,
              'text-foreground/70 rounded-xl px-3.5 py-2.5 font-mono text-xs',
              '[overflow-wrap:anywhere] whitespace-pre-wrap',
            )}
          >
            {argued}
          </div>
        )}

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
                <dt className={cn(mono, 'text-muted-foreground')}>
                  {spelledOut(detail.label)}
                </dt>
                <dd className="text-foreground/80 break-words">
                  {spelledOut(detail.value)}
                </dd>
              </div>
            ))}
          </dl>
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
                    'h-8 px-3.5 text-xs font-medium whitespace-nowrap',
                  )}
                >
                  {spelledOut(denyLabel)}
                </button>
              )}
              {onAlwaysAllow && (
                <button
                  type="button"
                  data-slot="approval-card-always-allow"
                  onClick={onAlwaysAllow}
                  className={cn(
                    ghostButton,
                    'h-8 px-3.5 text-xs font-medium whitespace-nowrap',
                  )}
                >
                  {spelledOut(alwaysAllowLabel)}
                </button>
              )}
              {onAllowOnce && (
                <button
                  type="button"
                  data-slot="approval-card-allow-once"
                  onClick={onAllowOnce}
                  className={cn(
                    variant === 'destructive'
                      ? 'bg-error-ink text-on-redwood transition-[background-color,scale] duration-150 hover:bg-error-ink/90 motion-reduce:transition-none'
                      : inkButton,
                    'flex h-8 items-center rounded-full px-3.5 text-xs font-medium whitespace-nowrap',
                  )}
                >
                  {spelledOut(allowOnceLabel)}
                </button>
              )}
            </>
          ) : (
            <div
              key={state}
              ref={receiptRef}
              tabIndex={-1}
              role="status"
              className="fade-in animate-in text-muted-foreground flex items-center gap-2 text-xs duration-300 motion-reduce:animate-none"
            >
              {state === 'running' ? (
                <>
                  <Icon.Refresh className="text-muted-foreground size-3.5 animate-spin motion-reduce:animate-none" />
                  {spelledOut(statusLabel ?? receiptText.running)}
                </>
              ) : state === 'denied' ? (
                <>
                  <Icon.Close className="text-muted-foreground size-3.5" />
                  {spelledOut(statusLabel ?? receiptText.denied)}
                </>
              ) : (
                <>
                  <Icon.Approved className="size-3.5" />
                  {spelledOut(statusLabel ?? receiptText.done)}
                </>
              )}
            </div>
          )}
        </div>
      </AlertDescription>
    </Alert>
  )
}
