'use client'

import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { cn } from '@/lib/utils'
import { field, ghostButton, inkButton, liveEnter, mono } from './surfaces'
import { useReceiptFocus } from './receipt-focus'

export type ApprovalState = 'request' | 'running' | 'done' | 'denied'

const receiptText: Record<Exclude<ApprovalState, 'request'>, string> = {
  running: 'Approved, running',
  done: 'Finished',
  denied: 'Denied',
}

// Characters that draw nothing, or reorder or break the text around them. The
// joiners inside an emoji are part of its picture and are kept (group 1).
const UNSEEN =
  /(\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]*(?:\u200D\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]*)*)|(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu

/** What is being approved, with every character in it on screen. */
function visibly(text: string) {
  return text
    .replaceAll('\r\n', '\n')
    .replace(UNSEEN, (match: string, emoji?: string) =>
      emoji
        ? match
        : `⟨U+${match.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`,
    )
}

// Text the person decides on keeps its lines and indentation as written.
const written = 'overflow-y-auto whitespace-pre-wrap break-words'

/**
 * Whether a box holds more than it shows. Phones hide scrollbars, so the card
 * has to say it, and a keyboard has to be able to reach the box.
 */
function useScrolls<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [scrolls, setScrolls] = useState(false)
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const measure = () => setScrolls(box.scrollHeight > box.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const resized = new ResizeObserver(measure)
    resized.observe(box)
    return () => resized.disconnect()
  })
  return { ref, scrolls, tabIndex: scrolls ? 0 : undefined }
}

const scrollHint = (
  <p className="text-ink-muted text-xs">Scroll to read all of it.</p>
)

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
  const { receiptRef, focusHandlers } = useReceiptFocus<HTMLDivElement>(props)
  const question = useScrolls<HTMLHeadingElement>()
  const explanation = useScrolls<HTMLParagraphElement>()
  const request = useScrolls<HTMLDivElement>()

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
      <AlertTitle
        ref={question.ref}
        id={titleId}
        tabIndex={question.tabIndex}
        className={cn(
          written,
          'max-h-[28dvh] text-sm leading-snug font-medium',
        )}
      >
        {visibly(title)}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        {question.scrolls && scrollHint}
        <p className="text-ink-muted text-xs">{subtitle}</p>

        {description ? (
          <p
            ref={explanation.ref}
            id={descriptionId}
            tabIndex={explanation.tabIndex}
            className={cn(written, 'text-foreground/60 max-h-[20dvh] text-sm')}
          >
            {visibly(description)}
          </p>
        ) : null}

        {explanation.scrolls && scrollHint}

        {command ? (
          <div
            ref={request.ref}
            data-slot="approval-card-command"
            tabIndex={request.tabIndex}
            className={cn(
              field,
              written,
              'text-foreground/70 max-h-[22dvh] rounded-xl px-3.5 py-2.5 font-mono text-xs',
            )}
          >
            {visibly(command)}
          </div>
        ) : null}
        {request.scrolls && scrollHint}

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
                  {detail.label}
                </dt>
                <dd className="text-foreground/80 max-h-[20dvh] overflow-y-auto break-words whitespace-pre-wrap">
                  {visibly(detail.value)}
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
                  {denyLabel}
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
                  {alwaysAllowLabel}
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
                  {allowOnceLabel}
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
                  {statusLabel ?? receiptText.running}
                </>
              ) : state === 'denied' ? (
                <>
                  <Icon.Close className="text-muted-foreground size-3.5" />
                  {statusLabel ?? receiptText.denied}
                </>
              ) : (
                <>
                  <Icon.Approved className="size-3.5" />
                  {statusLabel ?? receiptText.done}
                </>
              )}
            </div>
          )}
        </div>
      </AlertDescription>
    </Alert>
  )
}
