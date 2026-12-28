// SOURCING: DESIGN.md §9's Suggested state (a lighter tint and a dashed form, Confirm and Reject on hover or keyboard focus, double-click confirms, the context menu offers both; no badge, count or notification); Base UI ContextMenu in the chrome's menu style (shell/chrome-menu), as the workspace tree uses it; the record mark from ./cells; lucide-react marks
import { ContextMenu } from '@base-ui/react/context-menu'
import { Check, X } from 'lucide-react'
import type { SyntheticEvent } from 'react'
import type { FieldSpec, ObjectType } from '@/components/records/contract'
import { fieldByKey, recordTitle } from '@/components/records/model'
import { menuItem, useChromeMenuGlass } from '@/components/shell/chrome-menu'
import { VisibleText } from '@/components/ui/visible-text'
import { describeError, withoutCode } from '@/lib/theorem/client'
import { visibleText } from '@/lib/theorem/visible-text'
import { cn } from '@/lib/utils'
import { RecordMark } from './cells'
import { useCrmScope } from './context'
import {
  useDecideSuggestion,
  useDismissRefusedDecision,
  useRefusedDecisions,
} from './suggestions'
import type {
  Decision,
  RefusedDecision,
  RelationSuggestion,
} from './suggestions'

/** Nothing inside a suggestion reaches the row or cell behind it. */
const keep = (event: SyntheticEvent) => event.stopPropagation()

/** What the suggested record is called: its loaded title, the server's label, or its id. */
export function suggestedTitle(
  suggestion: RelationSuggestion,
  title: (id: string) => string | undefined,
) {
  return (
    title(suggestion.suggested.id) ??
    suggestion.suggested.label ??
    suggestion.suggested.id
  )
}

/** Where a guess came from, said once in the chip's description. */
export const suggestionSource = (suggestion: RelationSuggestion) =>
  suggestion.claimText
    ? `Suggested from “${visibleText(suggestion.claimText)}”`
    : 'Suggested by Theorem'

/**
 * A suggested link in a relation field: lighter than a held one and drawn
 * dashed, so it reads as not yet true without colour. Hovering or focusing it
 * shows Confirm and Reject; a double-click confirms; the context menu offers
 * both. It asks for nothing and waits where the field is shown.
 */
export function SuggestedLink({
  suggestion,
  field,
  target,
  tabIndex,
}: {
  suggestion: RelationSuggestion
  field: FieldSpec
  /** The type the field points at, for the record's mark. */
  target: ObjectType | undefined
  /** -1 inside a grid cell, where the grid moves focus. */
  tabIndex?: number
}) {
  const { recordById } = useCrmScope()
  const decide = useDecideSuggestion()
  const { attach, className: glass } = useChromeMenuGlass()
  const record = recordById(suggestion.suggested.id)
  const title = suggestedTitle(suggestion, (id) => {
    const held = recordById(id)
    return target && held ? recordTitle(target, held) : undefined
  })
  const busy = decide.isPending
  const run = (decision: Decision) => {
    if (busy) return
    decide.mutate({ suggestion, decision })
  }
  const refusal = useRefusedDecisions().find(
    (r) => r.suggestion.requestId === suggestion.requestId,
  )
  const failed = refusal ? withoutCode(describeError(refusal.error)) : undefined
  const spelledTitle = visibleText(title)
  const spelledField = visibleText(field.label)
  const describe = `${suggestionSource(suggestion)}. Double-click to confirm.`
  const action =
    'inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50'
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={<span />}
        data-suggested={suggestion.requestId}
        className="group/suggested inline-flex max-w-full min-w-0 shrink-0 items-center gap-0.5"
        onClick={keep}
        onDoubleClick={keep}
        onKeyDown={keep}
        onPointerDown={keep}
        onMouseDown={keep}
      >
        <button
          type="button"
          tabIndex={tabIndex}
          title={failed ? `${describe} ${visibleText(failed)}` : describe}
          aria-label={`${spelledTitle}, suggested for ${spelledField}`}
          disabled={busy}
          onDoubleClick={(event) => {
            event.stopPropagation()
            run('accept')
          }}
          className={cn(
            'box-border inline-flex min-h-5 max-w-full min-w-0 items-center gap-1 rounded-sm border border-dashed border-ink/25 bg-transparent px-1.5 py-0.5 text-start text-[13px] leading-tight text-ink-muted outline-none select-none hover:border-ink/40 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
            busy && 'opacity-60',
            failed && 'border-error-ink/60',
          )}
        >
          {target && (
            <span className="shrink-0 opacity-60">
              <RecordMark
                type={target}
                record={record}
                title={spelledTitle}
                size="xs"
              />
            </span>
          )}
          <span className="min-w-0 break-words whitespace-pre-wrap">
            <VisibleText text={title} />
          </span>
        </button>
        <span className="hidden items-center group-focus-within/suggested:inline-flex group-hover/suggested:inline-flex">
          <button
            type="button"
            tabIndex={tabIndex}
            aria-label={`Confirm ${spelledTitle} for ${spelledField}`}
            title="Confirm"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation()
              run('accept')
            }}
            className={action}
          >
            <Check aria-hidden className="size-3.5" />
          </button>
          <button
            type="button"
            tabIndex={tabIndex}
            aria-label={`Reject ${spelledTitle} for ${spelledField}`}
            title="Reject"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation()
              run('decline')
            }}
            className={action}
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </span>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50">
          <ContextMenu.Popup ref={attach} className={cn('min-w-40', glass)}>
            {suggestion.claimText && (
              <p className="max-w-xs border-b border-separator px-2 py-1.5 text-xs break-words whitespace-pre-wrap text-ink-muted">
                “<VisibleText text={suggestion.claimText} />”
              </p>
            )}
            <ContextMenu.Item
              className={menuItem}
              disabled={busy}
              onClick={() => run('accept')}
            >
              <Check aria-hidden className="size-4" />
              Confirm
            </ContextMenu.Item>
            <ContextMenu.Item
              className={menuItem}
              disabled={busy}
              onClick={() => run('decline')}
            >
              <X aria-hidden className="size-4" />
              Reject
            </ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

/** The page, panel or view the block of unsaved changes sits in. */
export const areaAround = (line: Element) =>
  line
    .closest('section')
    ?.parentElement?.closest<HTMLElement>('section, main, aside') ?? null

/** The area itself, made able to take focus, for when no control is left. */
export function focusableArea(area: HTMLElement | null) {
  if (area && !area.hasAttribute('tabindex')) area.tabIndex = -1
  return area
}

/**
 * Where focus goes when a refusal is put away, chosen while its line is still
 * on screen: the control of the line after or before it, else the guess it was
 * about when that is back, else the area itself. Only the area is searched:
 * other tabs stay mounted out of sight, with chips that cannot take focus.
 */
function afterDismissing(line: Element, requestId: string): HTMLElement | null {
  const neighbour = line.nextElementSibling ?? line.previousElementSibling
  const control = neighbour?.querySelector('button')
  if (control) return control
  const area = areaAround(line)
  const guess = [...(area?.querySelectorAll('[data-suggested]') ?? [])]
    .find((chip) => chip.getAttribute('data-suggested') === requestId)
    ?.querySelector('button')
  return guess ?? focusableArea(area)
}

/**
 * One decision the server did not take, listed with the other changes that are
 * not saved: it is read there even when the chip that asked is gone. Each line
 * announces itself, so a later refusal is not read out with the earlier ones.
 */
export function RefusedDecisionLine({
  refused,
  named,
}: {
  refused: RefusedDecision
  /** Name the record, where refusals for several records are listed. */
  named: boolean
}) {
  const { types, recordById } = useCrmScope()
  const dismiss = useDismissRefusedDecision()
  const { suggestion, decision, error } = refused
  const typeOf = (id: string | undefined) =>
    types.find((type) => type.object_type_id === id)
  const subjectType = typeOf(suggestion.objectTypeId)
  const subject = recordById(suggestion.subjectId)
  const label =
    (subjectType && fieldByKey(subjectType, suggestion.fieldKey)?.label) ??
    suggestion.fieldKey
  const title = suggestedTitle(suggestion, (id) => {
    const target = typeOf(suggestion.suggested.objectTypeId)
    const held = recordById(id)
    return target && held ? recordTitle(target, held) : undefined
  })
  const spelledTitle = visibleText(title)
  const spelledLabel = visibleText(label)
  return (
    <li>
      <div
        role="alert"
        className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1"
      >
        <p className="min-w-0 flex-1 basis-56 text-xs leading-5 break-words text-ink">
          {named && subjectType && subject && (
            <span className="font-medium">
              <VisibleText text={recordTitle(subjectType, subject)} />:{' '}
            </span>
          )}
          {decision === 'accept' ? 'Confirming' : 'Rejecting'}{' '}
          <VisibleText text={title} /> for <VisibleText text={label} /> did not
          go through. <VisibleText text={withoutCode(describeError(error))} />
        </p>
        <button
          type="button"
          className="shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium text-ink underline-offset-2 hover:bg-hover hover:underline focus-visible:outline-2 focus-visible:outline-focus"
          aria-label={`Dismiss the message about ${spelledTitle} for ${spelledLabel}`}
          onClick={(event) => {
            const line = event.currentTarget.closest('li')
            const next = line && afterDismissing(line, suggestion.requestId)
            dismiss(suggestion.requestId)
            next?.focus()
          }}
        >
          Dismiss
        </button>
      </div>
    </li>
  )
}
