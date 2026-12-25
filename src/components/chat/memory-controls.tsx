// SOURCING: SPEC §9.1, §9.2, §10 Incognito toggle with external-action boundary disclosure, Active MemoryFork pill, and deterministic models-disabled indicator for Composer & ThreadHeader
import { useAuiState } from '@assistant-ui/react'
import { Cpu, EyeOff, GitBranch, ShieldAlert, X } from 'lucide-react'
import { useEffect } from 'react'
import { Badge } from '@/components/coss/badge'
import {
  activeForkFor,
  clearIncognitoSession,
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

  // Clear transient incognito state on page unload/close cleanly.
  useEffect(() => {
    if (!active || typeof window === 'undefined') return
    const onUnload = () => clearIncognitoSession(threadKey)
    window.addEventListener('pagehide', onUnload)
    return () => {
      window.removeEventListener('pagehide', onUnload)
    }
  }, [active, threadKey])

  const toggle = () => {
    if (active) clearIncognitoSession(threadKey)
    else setIncognito(threadKey, true)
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

export function ActiveForkPill({ threadKey }: { threadKey: string }) {
  const fork = useActiveMemoryFork((s) => activeForkFor(s, threadKey))
  const setFork = useActiveMemoryFork((s) => s.set)
  const setDefaultFork = useActiveMemoryFork((s) => s.setDefaultFork)
  if (!fork) return null
  const clearFork = () => {
    setFork(threadKey, null)
    if (useActiveMemoryFork.getState().defaultFork?.forkId === fork.forkId) {
      setDefaultFork(null)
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
  const fork = useActiveMemoryFork((s) => activeForkFor(s, threadKey))
  const modelsDisabled = useGenerativeModelsMode((s) => s.disabled)
  if (!incognito && !fork && !modelsDisabled) return null
  return (
    <div className="flex flex-wrap items-start gap-2 px-1 pb-1">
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
  return (
    <div className="flex items-center gap-1.5 ps-2">
      <IncognitoToggle threadKey={threadKey} compact />
      <ActiveForkPill threadKey={threadKey} />
      <ModelsDisabledPill />
    </div>
  )
}
