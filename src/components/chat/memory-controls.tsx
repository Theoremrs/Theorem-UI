// SOURCING: SPEC §9.1, §9.2, §10 Incognito toggle with external-action boundary disclosure, Active MemoryFork pill, and deterministic models-disabled indicator for Composer & ThreadHeader
import { useAui, useAuiState } from '@assistant-ui/react'
import { QueryClientContext } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { Cpu, EyeOff, GitBranch, ShieldAlert, X } from 'lucide-react'
import { useContext, useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Switch } from '@/components/coss/switch'
import { describeIsolationMode } from '@/components/crm/belief-model'
import { describeError, holdRefusedText } from '@/lib/theorem/client'
import {
  chosenAgentId,
  useChosenAgent,
} from '@/lib/theorem/organization-agents'
import {
  activeForkFor,
  endIncognito,
  isPrivateThread,
  markIncognitoSessionLive,
  useActiveMemoryFork,
  useIncognitoMode,
} from '@/lib/theorem/memory-session'
import { useMemorySettings } from '@/lib/theorem/memory-settings'

/** What Incognito does and where it stops, in one line (SPEC §9.2). */
export const INCOGNITO_BOUNDARY_DISCLOSURE =
  'Starts empty and remembers nothing. Files cannot be uploaded here. What you copy or export, and what outside services receive, can outlive it.'

function IncognitoDisclosure() {
  return (
    <p
      role="note"
      data-incognito-disclosure=""
      className="flex items-start gap-1.5 text-[11px] leading-4 text-ink-muted"
    >
      <ShieldAlert
        aria-hidden
        className="mt-0.5 size-3.5 shrink-0 text-ochre-ink"
      />
      <span>{INCOGNITO_BOUNDARY_DISCLOSURE}</span>
    </p>
  )
}

export function IncognitoToggle({ threadKey }: { threadKey: string }) {
  const active = useIncognitoMode((s) => s.byThread[threadKey] === true)
  const setIncognito = useIncognitoMode((s) => s.set)
  const fork = useActiveMemoryFork((s) => activeForkFor(s, threadKey))
  const blocked = !active && Boolean(fork)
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
      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-ink-muted">
        <Switch
          data-incognito={active ? 'on' : 'off'}
          checked={active}
          disabled={blocked}
          onCheckedChange={toggle}
          className="[--thumb-size:--spacing(3.5)] sm:[--thumb-size:--spacing(3)]"
        />
        <EyeOff aria-hidden className="size-3.5 shrink-0" />
        Incognito
      </label>
      {endError !== null && (
        <p role="alert" className="text-[11px] text-error-ink">
          Incognito is still on: {describeError(endError)}
        </p>
      )}
      {blocked && (
        <p className="text-[11px] text-ink-muted">
          Leave “{fork!.label}” to use Incognito.
        </p>
      )}
      {active && <IncognitoDisclosure />}
    </div>
  )
}

/** The server still holds this thread's Incognito session after the page lost it. */
export function IncognitoConflictNotice({ threadKey }: { threadKey: string }) {
  const conflict = useIncognitoMode((s) => s.conflicts[threadKey] === true)
  const [endError, setEndError] = useState<unknown>(null)
  const fork = useActiveMemoryFork((s) => activeForkFor(s, threadKey))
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
      {fork && <span>Leave “{fork.label}” to continue Incognito.</span>}
      <button
        disabled={Boolean(fork)}
        type="button"
        className="font-medium underline underline-offset-2"
        onClick={() => {
          markIncognitoSessionLive(threadKey)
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
          markIncognitoSessionLive(threadKey)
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
  const setNextNewThreadFork = useActiveMemoryFork(
    (s) => s.setNextNewThreadFork,
  )
  if (!fork) return null
  const clearFork = () => {
    setFork(threadKey, null)
    if (
      useActiveMemoryFork.getState().nextNewThreadFork?.forkId === fork.forkId
    ) {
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
        {describeIsolationMode(fork.isolationMode).label}
      </Badge>
      <button
        type="button"
        aria-label={`Leave comparison ${fork.label}`}
        onClick={clearFork}
        className="flex size-4 items-center justify-center rounded-full text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  )
}

/** Drawn only where there is a query client to read the setting with. */
export function ModelsDisabledPill({ onLeave }: { onLeave?: () => void }) {
  return useContext(QueryClientContext) ? <ModelsOff onLeave={onLeave} /> : null
}

/** Links to the setting; `onLeave` sets aside what the composer holds first. */
function ModelsOff({ onLeave }: { onLeave?: () => void }) {
  const disabled = useMemorySettings().data?.generativeModelsDisabled
  const router = useRouter({ warn: false })
  if (!disabled) return null
  return (
    <a
      href="/settings/import"
      aria-label="Models off. Open the setting"
      className="rounded-sm focus-visible:outline-2 focus-visible:outline-focus"
      onClick={(event) => {
        if (!router) return
        event.preventDefault()
        onLeave?.()
        void router.navigate({ to: '/settings/import' })
      }}
    >
      <Badge variant="warning" size="sm">
        <Cpu aria-hidden className="size-3" />
        Models off · Settings
      </Badge>
    </a>
  )
}

/** Mounted inside ComposerContext so a conflict and the active fork stay visible before sending. */
export function ComposerMemoryControls() {
  const threadKey = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  )
  const aui = useAui()
  // The settings page takes the chat's place, and its composer with it.
  const setAside = () => {
    const { remoteId } = aui.threadListItem.getState()
    const { text } = aui.composer.getState()
    if (!remoteId || !text.trim() || isPrivateThread(remoteId)) return
    const chosen = chosenAgentId(useChosenAgent.getState(), remoteId)
    holdRefusedText(remoteId, text, chosen ?? undefined)
    aui.composer.setText('')
  }
  return (
    <div className="flex flex-wrap items-start gap-2 px-1 pb-1 empty:hidden">
      <IncognitoConflictNotice threadKey={threadKey} />
      <ActiveForkPill threadKey={threadKey} />
      <ModelsDisabledPill onLeave={setAside} />
    </div>
  )
}

/** Compact Incognito toggle button placed in the composer tools bar. */
export function ComposerIncognitoButton() {
  const threadKey = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  )
  return useContext(QueryClientContext) ? (
    <ServerIncognitoToggle threadKey={threadKey} />
  ) : null
}

function ServerIncognitoToggle({ threadKey }: { threadKey: string }) {
  const settings = useMemorySettings()
  const active = useIncognitoMode((s) => s.byThread[threadKey] === true)
  // A newer web client can reach an older node. Keep the exit available
  // even if a later settings refresh fails during a private session.
  if (!active && (!settings.isSuccess || typeof settings.data?.generativeModelsDisabled !== 'boolean')) {
    return null
  }
  return <IncognitoToggle threadKey={threadKey} />
}

/** Mounted with the thread header: ends the Incognito session of a thread that is left. */
export function ThreadHeaderMemoryControls({
  threadKey,
}: {
  threadKey: string
}) {
  // Leaving a thread ends its Incognito session; the one arrived at starts clean.
  const left = useRef(threadKey)
  useEffect(() => {
    if (left.current === threadKey) return
    if (useIncognitoMode.getState().movedTo[left.current] !== threadKey) {
      void endIncognito(left.current).catch(() => undefined)
    }
    left.current = threadKey
  }, [threadKey])
  // What is active is said once, beside the send control.
  return null
}
