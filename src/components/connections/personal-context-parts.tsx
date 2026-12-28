// SOURCING: native <details> for disclosure (keyboard and screen reader support
// without script), ui/text-diff for the change view, ui/button for actions.
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { TextDiff } from '@/components/ui/text-diff'
import { useAllowSettle } from '@/components/ui/use-allow-settle'
import { VisibleText } from '@/components/ui/visible-text'
import { visibleText } from '@/lib/theorem/visible-text'

export function Panel({
  id,
  title,
  hint,
  open,
  onOpenChange,
  children,
}: {
  id: string
  title: string
  hint?: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <details
      id={id}
      open={open}
      className="group"
      onToggle={(event) => {
        if (event.currentTarget.open !== open)
          onOpenChange(event.currentTarget.open)
      }}
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 p-3 hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
        <Icon.ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <span className="font-medium">{title}</span>
        {hint && (
          <span className="ms-auto min-w-0 text-sm text-ink-muted">{hint}</span>
        )}
      </summary>
      <div className="flex min-w-0 flex-col gap-3 px-3 pb-3">{children}</div>
    </details>
  )
}

function Exact({ label, text }: { label: string; text: string | null }) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-ink-muted">{label}</p>
      <pre
        tabIndex={0}
        role="region"
        aria-label={`${label}, exact text`}
        className="max-h-48 overflow-auto rounded-md border border-separator p-2 text-xs wrap-break-word whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-focus"
      >
        {text !== null ? <VisibleText text={text} /> : 'No file'}
      </pre>
    </div>
  )
}

/** Both texts exactly as the owner gave them, then what differs between them. */
export function Compare({
  before,
  after,
  beforeLabel,
  afterLabel,
  name,
}: {
  before: string | null
  after: string | null
  beforeLabel: string
  afterLabel: string
  name?: string
}) {
  const [showDiff, setShowDiff] = useState(false)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <Exact label={beforeLabel} text={before} />
        <Exact label={afterLabel} text={after} />
      </div>
      {before !== null && after !== null && before !== after && (
        <>
          <div>
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={showDiff}
              onClick={() => setShowDiff(!showDiff)}
            >
              {showDiff ? 'Hide line changes' : 'Show line changes'}
            </Button>
          </div>
          {showDiff && (
            <TextDiff
              before={visibleText(before)}
              after={visibleText(after)}
              name={name}
            />
          )}
        </>
      )}
    </div>
  )
}

/** The exact text, newlines included, which a selection from the page can lose. */
export function CopyText({ label, text }: { label: string; text: string }) {
  const [outcome, setOutcome] = useState<string>()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          navigator.clipboard.writeText(text).then(
            () => setOutcome('Copied.'),
            () => setOutcome('Could not copy. Select the text above.'),
          )
        }
      >
        {label}
      </Button>
      <span role="status" className="text-sm text-ink-muted">
        {outcome}
      </span>
    </div>
  )
}

/**
 * An action that takes a second, explicit step. The explanation is read where
 * the second button appears, and focus moves to it, so a keyboard lands there.
 */
export function ConfirmAction({
  label,
  confirmLabel,
  explanation,
  disabled,
  settleKey,
  onConfirm,
}: {
  label: string
  confirmLabel: string
  explanation: ReactNode
  disabled?: boolean
  /** When set, restarts a 500 ms visible-settle wait each time the confirm step opens. */
  settleKey?: string
  onConfirm: () => void
}) {
  const [asking, setAsking] = useState(false)
  const explains = useId()
  const confirm = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const prevAsking = useRef(false)
  useEffect(() => {
    if (asking) confirm.current?.focus()
    else if (prevAsking.current) trigger.current?.focus()
    prevAsking.current = asking
  }, [asking])
  const close = () => setAsking(false)
  const { allowButtonProps } = useAllowSettle(
    Boolean(settleKey) && asking,
    settleKey ?? '',
  )
  if (!asking)
    return (
      <Button
        ref={trigger}
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        {label}
      </Button>
    )
  return (
    <div
      role="group"
      aria-label={label}
      className="flex basis-full flex-col gap-2 rounded-md border border-separator p-2"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}
    >
      <p id={explains} className="text-sm">
        {explanation}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          ref={confirm}
          size="sm"
          aria-describedby={explains}
          {...(settleKey
            ? allowButtonProps(() => {
                close()
                onConfirm()
              }, disabled)
            : {
                disabled,
                onClick: () => {
                  close()
                  onConfirm()
                },
              })}
        >
          {confirmLabel}
        </Button>
        <Button size="sm" variant="ghost" onClick={close}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

const proposalKey = () => crypto.randomUUID().slice(0, 8)

const proposalFor = (key: string) => {
  const folder = `./personal-context-${key}`
  return {
    folder,
    reviewKey: `edit-${key}`,
    command: `theorem vault personal prepare ${folder} --review-key edit-${key} --candidate-out proposal-${key}.json`,
  }
}

/** Writes the saved selection into the folder a proposal is prepared from. */
export const projectCommand = (revision: number | undefined, folder: string) =>
  `theorem vault personal project personal --revision ${revision} ${folder}`

/**
 * The folder and command for one proposal. The server keeps one proposal per
 * review key and the CLI never overwrites a file, so each proposal gets its own
 * folder, key and file name. They stay as they are until `next` is called.
 */
export type ProposalCommand = ReturnType<typeof useProposalCommand>

export function useProposalCommand() {
  const [key, setKey] = useState(proposalKey)
  return { ...proposalFor(key), next: () => setKey(proposalKey()) }
}

/**
 * The names for a held edit's current attempt. An attempt is spent once a file
 * with its review key is previewed, or when the person gives it up. Until then
 * the names do not move.
 */
export function useAttemptCommand(spent: ReadonlySet<string>) {
  const [base] = useState(proposalKey)
  let proposal = proposalFor(base)
  for (let attempt = 2; spent.has(proposal.reviewKey); attempt += 1)
    proposal = proposalFor(`${base}-${attempt}`)
  return proposal
}
