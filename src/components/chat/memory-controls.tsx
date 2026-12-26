// SOURCING: SPEC §9.1, §9.2, §10 Incognito toggle with external-action boundary disclosure, Active MemoryFork pill, and deterministic models-disabled indicator for Composer & ThreadHeader
import { useAuiState } from '@assistant-ui/react'
import { Cpu, EyeOff, GitBranch, ShieldAlert, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { describeError } from '@/lib/theorem/client'
import {
  activeForkFor,
  endIncognito,
  pendingProcessorAnalyses,
  useActiveMemoryFork,
  useGenerativeModelsMode,
  useIncognitoMode,
} from '@/lib/theorem/memory-session'
import { cn } from '@/lib/utils'

/** Explicit boundary disclosure shown in Incognito mode before external actions (SPEC §9.2). */
export const INCOGNITO_BOUNDARY_DISCLOSURE =
  'Incognito starts with empty personal context and writes no durable memory or local draft recovery. Explicitly saved files, external service requests, independent provider retention, or future third-party exports can outlive this session.'

export function IncognitoToggle({
  threadKey,
  compact = false,
}: {
  threadKey: string
  compact?: boolean
}) {
  const active = useIncognitoMode((s) => s.byThread[threadKey] === true)
  const setIncognito = useIncognitoMode((s) => s.set)
  const [endError, setEndError] = useState<unknown>(null)

  const toggle = () => {
    if (!active) {
      setIncognito(threadKey, true)
      return
    }
    setEndError(null)
    endIncognito(threadKey).catch(setEndError)
  }

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        aria-pressed={active}
        data-incognito={active ? 'on' : 'off'}
        onClick={toggle}
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-focus',
          active
            ? 'border-focus bg-raised text-ink'
            : 'border-separator bg-background text-ink-muted hover:bg-hover hover:text-ink',
        )}
      >
        <EyeOff aria-hidden className="size-3.5 shrink-0" />
        <span>{active ? 'Incognito on' : 'Incognito'}</span>
      </button>
      {endError !== null && (
        <p role="alert" className="text-[11px] text-error-ink">
          Incognito is still on: {describeError(endError)}
        </p>
      )}
      {active && !compact && (
        <p
          role="note"
          data-incognito-disclosure=""
          className="flex items-start gap-1.5 rounded-md border border-separator bg-raised px-2.5 py-1.5 text-[11px] leading-4 text-ink-muted"
        >
          <ShieldAlert
            aria-hidden
            className="mt-0.5 size-3.5 shrink-0 text-ochre-ink"
          />
          <span>{INCOGNITO_BOUNDARY_DISCLOSURE}</span>
        </p>
      )}
    </div>
  )
}

/** The server still holds this thread's Incognito session after the page lost it. */
export function IncognitoConflictNotice({ threadKey }: { threadKey: string }) {
  const conflict = useIncognitoMode((s) => s.conflicts[threadKey] === true)
  const [endError, setEndError] = useState<unknown>(null)
  if (!conflict) return null
  const resolve = () =>
    useIncognitoMode.setState(({ conflicts }) => {
      const { [threadKey]: _resolved, ...rest } = conflicts
      return { conflicts: rest }
    })
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 rounded-md border border-separator bg-raised px-2.5 py-1.5 text-xs text-ink"
    >
      <span>This conversation is still in Incognito.</span>
      <button
        type="button"
        className="font-medium underline underline-offset-2"
        onClick={() => {
          useIncognitoMode.setState(({ live }) => ({ live: { ...live, [threadKey]: true } }))
          useIncognitoMode.getState().set(threadKey, true)
          resolve()
        }}
      >
        Continue Incognito
      </button>
      <button
        type="button"
        className="font-medium underline underline-offset-2"
        onClick={() => {
          setEndError(null)
          useIncognitoMode.setState(({ live }) => ({ live: { ...live, [threadKey]: true } }))
          endIncognito(threadKey).then(resolve, setEndError)
        }}
      >
        End Incognito
      </button>
      {endError !== null && (
        <span className="text-error-ink">{describeError(endError)}</span>
      )}
    </div>
  )
}

export function ActiveForkPill({ threadKey }: { threadKey: string }) {
  const fork = useActiveMemoryFork((s) => activeForkFor(s, threadKey))
  const setFork = useActiveMemoryFork((s) => s.set)
  const setNextNewThreadFork = useActiveMemoryFork((s) => s.setNextNewThreadFork)
  if (!fork) return null
  const clearFork = () => {
    setFork(threadKey, null)
    if (useActiveMemoryFork.getState().nextNewThreadFork?.forkId === fork.forkId) {
      setNextNewThreadFork(null)
    }
  }
  return (
    <span
      data-active-fork={fork.forkId}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-separator bg-raised ps-2.5 pe-1.5 text-xs text-ink"
    >
      <GitBranch aria-hidden className="size-3.5 shrink-0 text-ink-muted" />
      <span className="max-w-44 truncate font-medium">{fork.label}</span>
      <Badge
        variant={fork.isolationMode === 'strict' ? 'success' : 'warning'}
        size="sm"
      >
        {fork.isolationMode}
      </Badge>
      <button
        type="button"
        aria-label={`Exit fork ${fork.label}`}
        onClick={clearFork}
        className="flex size-4 items-center justify-center rounded-full text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  )
}

export function ModelsDisabledPill() {
  const disabled = useGenerativeModelsMode((s) => s.disabled)
  if (!disabled) return null
  const pending = pendingProcessorAnalyses(true)
  return (
    <Badge
      variant="warning"
      size="sm"
      title={`Awaiting processor: ${pending.join(', ')}`}
    >
      <Cpu aria-hidden className="size-3" />
      Models disabled
    </Badge>
  )
}

/** Mounted inside ComposerContext so Incognito boundary disclosure & active Fork pill stay visible before sending. */
export function ComposerMemoryControls() {
  const threadKey = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  )
  const incognito = useIncognitoMode((s) => s.byThread[threadKey] === true)
  const conflict = useIncognitoMode((s) => s.conflicts[threadKey] === true)
  const fork = useActiveMemoryFork((s) => activeForkFor(s, threadKey))
  const modelsDisabled = useGenerativeModelsMode((s) => s.disabled)
  if (!incognito && !conflict && !fork && !modelsDisabled) return null
  return (
    <div className="flex flex-wrap items-start gap-2 px-1 pb-1">
      <IncognitoConflictNotice threadKey={threadKey} />
      {incognito && <IncognitoToggle threadKey={threadKey} />}
      <ActiveForkPill threadKey={threadKey} />
      <ModelsDisabledPill />
    </div>
  )
}

/** Compact Incognito toggle button placed in the composer tools bar. */
export function ComposerIncognitoButton() {
  const threadKey = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  )
  return <IncognitoToggle threadKey={threadKey} compact />
}

/** Mounted inside ThreadHeader so active Incognito & Fork states stay visible at the top of the conversation. */
export function ThreadHeaderMemoryControls({
  threadKey,
}: {
  threadKey: string
}) {
  // Leaving a thread ends its Incognito session; the one arrived at starts clean.
  const left = useRef(threadKey)
  useEffect(() => {
    if (left.current === threadKey) return
    void endIncognito(left.current).catch(() => undefined)
    left.current = threadKey
  }, [threadKey])
  return (
    <div className="flex items-center gap-1.5 ps-2">
      <IncognitoToggle threadKey={threadKey} compact />
      <ActiveForkPill threadKey={threadKey} />
      <ModelsDisabledPill />
    </div>
  )
}
