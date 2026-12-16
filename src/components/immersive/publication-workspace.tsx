// SOURCING: the signed-in shell's own owners, reused as they are: the assistant
// runtime (lib/theorem/runtime TheoremRuntimeProvider), the shipped Thread and
// its composer (assistant-ui elements/thread.aui), the Xanadu workspace
// (chat/xanadu-workspace XanaduThreadWorkspaceView, whose side rail and
// "Expand here" target render into the publication's own region), the
// conversation recipient and the artifact runtime host; useProjects and
// /api/guest/v1/session for session admission; host-events.ts for scene events.
// React createPortal into one element made once, as thread.aui's ComposerSlot
// does, so the live conversation never remounts when its slot moves or hides.
//
// The live surfaces of one immersive publication (SPEC-THEOREM-LANDING-1.1
// §3 items 1–6, §4.2, §4.4, §5.1–5.4). Everyone gets a usable composer:
// - A passive anonymous visitor sees the composer, editable suggestions, and
//   truthful disclosure without allocating a guest workspace until they submit.
// - First deliberate submit starts an isolated budgeted guest workspace and
//   dispatches their prompt into the real Theorem runtime.
// - Signing up via "Keep what you started" transfers the canonical graph into
//   their authenticated account and reopens the exact conversation and branches.
import { admitGuest } from './study-session'
import { useAui, useAuiState } from '@assistant-ui/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { FC, FormEvent, KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Composer, Thread } from '@/components/assistant-ui/elements/thread.aui'
import { ArtifactRuntimeHost } from '@/components/artifacts/artifact-runtime-host'
import { extractAllBlocks } from '@/components/chat/response-blocks'
import { XanaduThreadWorkspaceView } from '@/components/chat/xanadu-workspace'
import { useActiveProject } from '@/components/shell/projects'
import {
  useDraftOffers,
  usePublicationDraft,
} from '@/components/immersive/publication-draft'
import type { HostEventAdapter } from '@/lib/immersive/host-events'
import type { ImmersiveEventLog } from '@/lib/immersive/event-log'
import {
  bootstrap,
  describeError,
  isSignedOut,
  setGuestSessionActive,
} from '@/lib/theorem/client'
import { ConversationRecipientProvider } from '@/lib/theorem/conversation-recipient'
import { TheoremRuntimeProvider } from '@/lib/theorem/runtime'
import {
  listPendingExpansions,
  resumeExpansion,
  type ExpansionOutcome,
} from '@/lib/theorem/xanadu-expansion'

/**
 * Starting points: each fills the draft with a prompt that starts real work,
 * and only the person sends it (D8). The accent is the kind of work it is, in
 * the landing's colour grammar: blue for computation and editable geometry,
 * gold for discoveries, iris for creative work.
 */
export const ENTRY_POINTS = [
  {
    title: 'Design something',
    kind: 'Parametric CAD',
    accent: '#3379b3',
    prompt:
      'Help me design a flange for a 50 mm pipe at 10 bar: choose the bolt circle, the number of bolts and the thickness, and tell me what each choice trades off.',
  },
  {
    title: 'Investigate data',
    kind: 'Creative intelligence',
    accent: '#ad873c',
    prompt:
      'Do neighborhoods with more trees have cooler summers? Plan how you would find out: what data would convince you, and what could fool us.',
  },
  {
    title: 'Create a world',
    kind: 'Procedural artifacts',
    accent: '#74658b',
    prompt:
      'Invent a small desert town that grows from a few simple rules. Give me the rules, then draw a first map of it in text.',
  },
] as const

/** The same starting points' prompts, for callers that only need the text. */
export const PROMPT_SUGGESTIONS = ENTRY_POINTS.map((entry) => entry.prompt)

const THREAD_KEY = 'theorem:publication-thread:'
const GUEST_SESSION_KEY = ['theorem', 'guest-session'] as const

type GuestBudget = {
  limitMicros: number
  spentMicros: number
  heldMicros: number
  remainingMicros: number
}

type GuestWorkspaceView = {
  state: 'active' | 'claiming'
  expiresAt: string
  budget: GuestBudget
}

type ClaimedWorkspaceView = {
  targetProjectId: string
  primaryThreadId?: string
  mapping: Record<string, string>
  claimedAt?: number
}

type GuestSessionSnapshot =
  | {
      available: true
      guest: GuestWorkspaceView | null
      ended?: boolean
      signedIn?: boolean
      claimed?: ClaimedWorkspaceView
    }
  | {
      available: false
      code: string
    }

async function fetchGuestSession(): Promise<GuestSessionSnapshot> {
  try {
    const response = await fetch('/api/guest/v1/session', {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    })
    const body = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >
    if (!response.ok) {
      return {
        available: false,
        code: typeof body.code === 'string' ? body.code : 'guest_unavailable',
      }
    }
    return {
      available: true,
      guest: (body.guest as GuestWorkspaceView | null | undefined) ?? null,
      ended: body.ended === true,
      signedIn: body.signedIn === true,
      claimed: body.claimed as ClaimedWorkspaceView | undefined,
    }
  } catch {
    return { available: false, code: 'guest_unavailable' }
  }
}

function formatMicrosUsd(micros: number): string {
  const dollars = Math.max(0, micros) / 1_000_000
  return `$${dollars.toFixed(2)}`
}

function formatExpiry(iso: string): string {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return iso
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(parsed))
}

/** The conversation this browser keeps for one publication, so a reload reopens it. */
export function usePublicationThread(slug: string) {
  const key = `${THREAD_KEY}${slug}`
  const [threadId, setThreadId] = useState<string | undefined>(() => {
    try {
      return localStorage.getItem(key) ?? undefined
    } catch {
      return undefined
    }
  })
  const change = useCallback(
    (id: string | undefined) => {
      setThreadId(id)
      try {
        if (id) localStorage.setItem(key, id)
        else localStorage.removeItem(key)
      } catch {
        // Without storage the conversation lasts this page load.
      }
    },
    [key],
  )
  return [threadId, change] as const
}

/**
 * One element made once, kept in whichever slot element is current: the React
 * tree rendered into it stays mounted as the slot moves, hides or comes back.
 */
function useKeptLayer(target: HTMLElement | null) {
  const [layer] = useState(() => {
    const element = document.createElement('div')
    element.className =
      'flex h-full min-h-0 w-full flex-col overflow-y-auto overscroll-contain'
    return element
  })
  useLayoutEffect(() => {
    if (target) target.append(layer)
    else layer.remove()
  }, [target, layer])
  useEffect(() => () => layer.remove(), [layer])
  return layer
}

export type PublicationWorkspaceProps = {
  slug: string
  /** The host's region for the `thread` slot (with its composer, unless the App placed one), when mounted. */
  threadElement: HTMLElement | null
  /**
   * The host's region for a `composer` slot, when the App placed one: the
   * composer floats there on its own, and the thread slot holds the transcript.
   */
  composerElement?: HTMLElement | null
  /** The host's region for the `xanadu-branch` slot ("Expand here"), when mounted. */
  branchElement: HTMLElement | null
  adapter: HostEventAdapter
  log: ImmersiveEventLog
  /** Where the host's sign-in returns to. */
  returnTo: string
}

export default function PublicationWorkspace(props: PublicationWorkspaceProps) {
  const session = usePublicationDraft()?.study
  const queryClient = useQueryClient()
  const threadLayer = useKeptLayer(props.threadElement)
  const composerLayer = useKeptLayer(props.composerElement ?? null)
  const separate = Boolean(props.composerElement)
  const layer = separate ? composerLayer : threadLayer
  const [pendingFirstPrompt, setPendingFirstPrompt] = useState<
    string | undefined
  >(undefined)

  const guestQuery = useQuery({
    queryKey: GUEST_SESSION_KEY,
    queryFn: fetchGuestSession,
    staleTime: 15_000,
    // A run's reservation is released after the reply settles on screen, so
    // while one is held the allowance is read again until it is spent or freed.
    refetchInterval: (query) => {
      const data = query.state.data
      return data?.available && (data.guest?.budget.heldMicros ?? 0) > 0
        ? 2_000
        : false
    },
  })

  const snapshot = guestQuery.data
  // Only query projects once we know either a person is signed in, an active
  // guest cookie exists, or guests are unconfigured (e.g. local token mode).
  const shouldLoadProjects =
    snapshot !== undefined &&
    (!snapshot.available ||
      snapshot.signedIn === true ||
      snapshot.guest !== null)

  if (snapshot !== undefined) {
    setGuestSessionActive(
      snapshot.available && !snapshot.signedIn && snapshot.guest !== null,
    )
  }

  let content: ReactNode
  if (guestQuery.isPending || !snapshot) {
    content = (
      <p role="status" className="p-4 text-sm text-ink-muted">
        Opening workspace…
      </p>
    )
  } else if (
    snapshot.available &&
    !snapshot.signedIn &&
    snapshot.guest === null
  ) {
    content = (
      <PassiveGuestComposer
        returnTo={props.returnTo}
        floating={separate}
        ended={snapshot.ended === true}
        onAdmitted={async (firstPrompt, guest) => {
          try {
            localStorage.removeItem(`${THREAD_KEY}${props.slug}`)
          } catch {
            // Storage is optional.
          }
          setGuestSessionActive(true)
          await session?.admitted()
          setPendingFirstPrompt(firstPrompt)
          const nextSnapshot: GuestSessionSnapshot = {
            available: true,
            guest,
          }
          queryClient.setQueryData(GUEST_SESSION_KEY, nextSnapshot)
          await bootstrap(true).catch(() => undefined)
          await queryClient.invalidateQueries({
            queryKey: ['theorem', 'projects'],
          })
        }}
      />
    )
  } else if (shouldLoadProjects) {
    content = (
      <ActivePublicationWorkspace
        {...props}
        threadLayer={separate ? threadLayer : null}
        guest={snapshot.available ? snapshot.guest : null}
        claimed={snapshot.available ? snapshot.claimed : undefined}
        guestsAvailable={snapshot.available}
        pendingFirstPrompt={pendingFirstPrompt}
        onFirstPromptDispatched={() => setPendingFirstPrompt(undefined)}
        onRefreshGuest={() => {
          void queryClient.invalidateQueries({ queryKey: GUEST_SESSION_KEY })
        }}
      />
    )
  } else {
    content = <SignedOutInvitation returnTo={props.returnTo} />
  }

  return createPortal(content, layer)
}

function ActivePublicationWorkspace({
  guest,
  claimed,
  guestsAvailable,
  pendingFirstPrompt,
  onFirstPromptDispatched,
  onRefreshGuest,
  ...props
}: PublicationWorkspaceProps & {
  threadLayer: HTMLElement | null
  guest: GuestWorkspaceView | null
  claimed?: ClaimedWorkspaceView
  guestsAvailable: boolean
  pendingFirstPrompt?: string
  onFirstPromptDispatched: () => void
  onRefreshGuest: () => void
}) {
  const restored = usePublicationDraft()?.study?.restored
  if (!claimed && restored?.projectId)
    claimed = {
      targetProjectId: restored.projectId,
      primaryThreadId: restored.threadId,
      mapping: {},
    }
  const { project, projects, error, isPending } = useActiveProject()
  if (isSignedOut(error)) {
    if (guestsAvailable) {
      // Guest cookie expired between reads; refresh guest session state.
      onRefreshGuest()
      return (
        <p role="status" className="p-4 text-sm text-ink-muted">
          Refreshing guest workspace…
        </p>
      )
    }
    return <SignedOutInvitation returnTo={props.returnTo} />
  }
  if (error) {
    return (
      <p role="alert" className="p-4 text-sm">
        Theorem is unreachable from this page: {describeError(error)}
      </p>
    )
  }
  if (isPending || !project) {
    return (
      <p role="status" className="p-4 text-sm text-ink-muted">
        Opening your workspace…
      </p>
    )
  }
  const claimedProject = claimed
    ? projects.find((p) => p.projectId === claimed.targetProjectId)
    : undefined
  const activeProjectId = claimedProject?.projectId ?? project.projectId
  return (
    <LiveWorkspace
      {...props}
      projectId={activeProjectId}
      guest={guest}
      claimed={claimed}
      pendingFirstPrompt={pendingFirstPrompt}
      onFirstPromptDispatched={onFirstPromptDispatched}
      onRefreshGuest={onRefreshGuest}
    />
  )
}

/**
 * The floating composer's frame: the question, the composer itself, the
 * starting points before anything is sent, and one quiet line of truth about
 * the workspace. Both composers stand in it: the passive one before admission
 * and the shipped one after, so the place does not change when a visitor sends.
 */
function FloatingComposerFrame({
  heading,
  children,
  entries,
  footer,
}: {
  heading: boolean
  children: ReactNode
  entries?: ReactNode
  footer: ReactNode
}) {
  return (
    <div className="flex w-full flex-col gap-3 text-ink">
      {heading && (
        <p className="text-center font-heading text-[clamp(22px,2.1vw,30px)] leading-tight font-medium tracking-[-0.01em] text-balance">
          What are you curious about?
        </p>
      )}
      {children}
      {entries}
      <div className="px-1 text-center text-[11px] leading-4 text-ink-muted">
        {footer}
      </div>
    </div>
  )
}

/** The starting points: each fills the draft; nothing is sent until the person sends it. */
function EntryPoints({ onChoose }: { onChoose: (prompt: string) => void }) {
  const drafts = usePublicationDraft()
  const entries = drafts?.study
    ? [
        {
          ...ENTRY_POINTS[0],
          prompt: 'Which flange dimensions affect its mass the most?',
        },
        {
          ...ENTRY_POINTS[1],
          kind: 'Square in shade',
          prompt:
            'How would I compare the shaded fraction of this square across different sun angles?',
        },
        {
          ...ENTRY_POINTS[2],
          kind: 'Procedural town',
          prompt:
            'How could I grow a different five-by-five town while keeping the central streets open?',
        },
      ]
    : ENTRY_POINTS
  return (
    <div className="flex flex-col gap-2">
      <p className="text-center text-xs text-ink-muted">
        Or start somewhere interesting
      </p>
      <ul
        aria-label="Starting points"
        className="grid grid-cols-3 gap-2 max-sm:gap-1.5"
      >
        {entries.map((entry) => (
          <li key={entry.title}>
            <button
              type="button"
              onClick={() => {
                drafts?.focus(
                  entry.kind === 'Parametric CAD'
                    ? 'cad'
                    : entry.kind === 'Square in shade'
                      ? 'data'
                      : 'town',
                )
                onChoose(entry.prompt)
              }}
              className="group flex h-full w-full flex-col items-start gap-0.5 rounded-xl border border-border bg-[var(--surface-composer)]/80 px-3 py-2.5 text-left max-sm:px-2 max-sm:py-2 backdrop-blur-sm motion-safe:transition-[border-color,background-color] hover:border-[color-mix(in_oklab,var(--ink)_28%,transparent)] hover:bg-[var(--surface-composer)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="flex items-center gap-1.5 text-sm font-medium text-ink max-sm:text-xs max-sm:[&>span]:hidden">
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full"
                  style={{ background: entry.accent }}
                />
                {entry.title}
              </span>
              <span className="pl-3 text-xs text-ink-muted max-sm:sr-only">
                {entry.kind}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

const DISCLOSURE =
  'Messages run on a live model in a temporary guest workspace with a $10 allowance. Unclaimed work is deleted 72 hours after you start; create an account to keep it. Please don’t share anything sensitive.'

/**
 * Passive anonymous composer: allocates zero server state until the visitor
 * deliberately submits their first prompt.
 */
function PassiveGuestComposer({
  returnTo,
  ended,
  floating,
  onAdmitted,
}: {
  returnTo: string
  ended: boolean
  /** In the App's own composer slot: the composer floats, with no thread around it. */
  floating: boolean
  onAdmitted: (firstPrompt: string, guest: GuestWorkspaceView) => Promise<void>
}) {
  const inputId = useId()
  const hintId = useId()
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const dispatching = useRef(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const signInHref = `/login?${new URLSearchParams({ returnTo })}`

  const fill = useCallback((text: string) => {
    const current = inputRef.current?.value.trim()
    if (
      current &&
      current !== text &&
      !window.confirm('Replace your current draft?')
    )
      return
    setDraft(text)
    setErrorMessage(null)
    // The person edits it from the end, as they would have typed it.
    requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input) return
      input.focus({ preventScroll: true })
      input.setSelectionRange(text.length, text.length)
    })
  }, [])
  useDraftOffers((offer) => fill(offer.text))

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const prompt = draft.trim()
    if (!prompt || dispatching.current) return
    dispatching.current = true
    setSubmitting(true)
    setErrorMessage(null)
    try {
      const response = await admitGuest()
      const payload = (await response.json().catch(() => ({}))) as {
        guest?: GuestWorkspaceView
        code?: string
      }
      if (!response.ok || !payload.guest) {
        const code = payload.code ?? 'guest_unavailable'
        const message =
          code === 'guest_workspace_rate_limited'
            ? 'Daily guest demo starts have reached their limit. Sign in or create an account to continue right away.'
            : code === 'guest_global_budget_exhausted'
              ? 'Today’s shared guest demo budget is exhausted. Sign in or create an account to continue.'
              : 'Guest demo workspaces are temporarily unavailable. Sign in to start a workspace.'
        setErrorMessage(message)
        dispatching.current = false
        setSubmitting(false)
        return
      }
      await onAdmitted(prompt, payload.guest)
    } catch {
      setErrorMessage(
        'Could not connect to start your guest workspace. Check your connection or sign in.',
      )
      dispatching.current = false
      setSubmitting(false)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      // IME-safe Enter-to-submit (including Safari WebKit composition ordering fallback).
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return
      }
      formRef.current?.requestSubmit()
    }
  }

  const form = (
    <form
      ref={formRef}
      method="POST"
      action="/api/guest/v1/session"
      onSubmit={handleSubmit}
      className="flex shrink-0 flex-col gap-2"
    >
      {ended && (
        <p
          role="status"
          className="rounded-lg border border-border bg-[var(--surface-composer)]/80 px-3 py-2 text-xs text-ink-muted"
        >
          Your earlier guest workspace has ended. Send a message to start a
          fresh one, or sign in to your account.
        </p>
      )}
      {errorMessage && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color-mix(in_oklab,var(--error-ink)_35%,transparent)] bg-[var(--surface-composer)] px-3 py-2 text-xs text-ink"
        >
          <span>{errorMessage}</span>
          <a
            href={signInHref}
            className="rounded-md border border-border px-2.5 py-1 font-medium hover:bg-muted"
          >
            Sign in to continue
          </a>
        </div>
      )}
      <div className="flex items-end gap-2 rounded-[20px] border border-border bg-[var(--surface-composer)] py-2.5 pr-2.5 pl-4 shadow-[0_18px_50px_-28px_rgb(47_44_39/0.55),0_1px_0_rgb(255_255_255/0.8)_inset] focus-within:border-[color-mix(in_oklab,var(--ink)_30%,transparent)]">
        <label htmlFor={inputId} className="sr-only">
          Message Theorem
        </label>
        <textarea
          ref={inputRef}
          id={inputId}
          name="prompt"
          rows={floating ? 2 : 3}
          value={draft}
          disabled={submitting}
          aria-describedby={hintId}
          placeholder="Ask Theorem anything…"
          onChange={(event) => {
            setDraft(event.target.value)
            if (errorMessage) setErrorMessage(null)
          }}
          onKeyDown={handleKeyDown}
          className="field-sizing-content max-h-40 min-h-12 w-full resize-none bg-transparent py-1 text-base leading-6 text-ink placeholder:text-ink-muted focus:outline-none"
        />
        <button
          type="submit"
          disabled={submitting || draft.trim().length === 0}
          aria-label={submitting ? 'Starting your workspace' : 'Send'}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-ink text-[var(--surface-composer)] motion-safe:transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {submitting ? (
            <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" />
          ) : (
            <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
              <path
                d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </button>
      </div>
    </form>
  )

  return (
    <div
      className={
        floating
          ? 'w-full'
          : 'flex h-full min-h-0 flex-col justify-end gap-3 p-4 text-sm'
      }
    >
      <FloatingComposerFrame
        heading
        entries={!draft.trim() && <EntryPoints onChoose={fill} />}
        footer={
          <>
            <span id={hintId}>{DISCLOSURE}</span>{' '}
            <a
              href={signInHref}
              className="font-medium text-ink underline-offset-4 hover:underline"
            >
              Sign in
            </a>
          </>
        }
      >
        {form}
      </FloatingComposerFrame>
    </div>
  )
}

/** Fallback only when guest workspaces are explicitly switched off on a deployment. */
function SignedOutInvitation({ returnTo }: { returnTo: string }) {
  const href = `/login?${new URLSearchParams({ returnTo })}`
  return (
    <div className="flex h-full flex-col justify-end gap-3 p-5 text-sm">
      <p className="font-heading text-lg font-medium text-ink">Try an idea.</p>
      <p className="leading-6 text-ink-muted">
        This is a live Theorem workspace. Sign in to send a message here: the
        conversation, its branches and anything you change stay in your account.
      </p>
      <p className="text-xs leading-5 text-ink-muted">
        Guest workspaces are not enabled on this deployment, so nothing is sent
        until you sign in.
      </p>
      <a
        href={href}
        className="self-start rounded-md border border-border bg-background px-3 py-1.5 font-medium shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Sign in to try it
      </a>
    </div>
  )
}

function LiveWorkspace({
  slug,
  projectId,
  threadLayer,
  branchElement,
  adapter,
  log,
  returnTo,
  guest,
  claimed,
  pendingFirstPrompt,
  onFirstPromptDispatched,
  onRefreshGuest,
}: PublicationWorkspaceProps & {
  projectId: string
  threadLayer: HTMLElement | null
  guest: GuestWorkspaceView | null
  claimed?: ClaimedWorkspaceView
  pendingFirstPrompt?: string
  onFirstPromptDispatched: () => void
  onRefreshGuest: () => void
}) {
  const scoped = usePublicationDraft()?.study
  const [threadId, setThreadId] = usePublicationThread(
    scoped ? slug + ':' + projectId : slug,
  )

  // Synchronously resolve any claimed guest thread id on the very first render
  // after returning from "Keep what you started" sign-up so we never probe the
  // old guest thread id under the newly signed-in account tenant.
  const resolvedThreadId = useMemo(() => {
    if (!claimed) return threadId
    return (
      (threadId ? claimed.mapping[threadId] : undefined) ??
      claimed.primaryThreadId ??
      threadId
    )
  }, [claimed, threadId])

  useEffect(() => {
    if (resolvedThreadId && resolvedThreadId !== threadId) {
      setThreadId(resolvedThreadId)
    }
  }, [resolvedThreadId, threadId, setThreadId])

  return (
    <TheoremRuntimeProvider
      projectId={projectId}
      threadId={resolvedThreadId}
      onThreadIdChange={setThreadId}
      figures={false}
    >
      <ConversationRecipientProvider>
        {pendingFirstPrompt && (
          <InitialPromptDispatcher
            prompt={pendingFirstPrompt}
            onDispatched={onFirstPromptDispatched}
          />
        )}
        <LiveConversation
          threadId={resolvedThreadId}
          projectId={projectId}
          threadLayer={threadLayer}
          branchElement={branchElement}
          adapter={adapter}
          log={log}
          guest={guest}
          returnTo={returnTo}
          onRefreshGuest={onRefreshGuest}
        />
        <ArtifactRuntimeHost />
      </ConversationRecipientProvider>
    </TheoremRuntimeProvider>
  )
}

const InitialPromptDispatcher: FC<{
  prompt: string
  onDispatched: () => void
}> = ({ prompt, onDispatched }) => {
  const aui = useAui()
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    aui.composer.setText(prompt)
    // Defer one microtask so assistant-ui commits composer draft text before send().
    queueMicrotask(() => {
      aui.composer.send()
      onDispatched()
    })
  }, [aui, prompt, onDispatched])
  return null
}

function GuestWorkspaceBanner({
  guest,
  returnTo,
}: {
  guest: GuestWorkspaceView
  returnTo: string
}) {
  const claimHref = `/login?${new URLSearchParams({ returnTo })}`
  const remaining = formatMicrosUsd(guest.budget.remainingMicros)
  const limit = formatMicrosUsd(guest.budget.limitMicros)
  const exhausted = guest.budget.remainingMicros <= 0
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-background/80 px-3.5 py-2 text-xs backdrop-blur-sm"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ink-muted">
        <span className="font-medium text-ink">Guest workspace</span>
        <span aria-hidden="true">·</span>
        <span>
          {exhausted
            ? 'Demo budget used'
            : `${remaining} of ${limit} demo allowance left`}
        </span>
        <span aria-hidden="true">·</span>
        <span>Expires {formatExpiry(guest.expiresAt)}</span>
      </div>
      <a
        href={claimHref}
        className="rounded-md border border-border bg-foreground px-2.5 py-1 text-xs font-medium text-background shadow-xs hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Keep what you started — Create account
      </a>
    </div>
  )
}

type MessageLike = {
  id: string
  role: string
  status?: { type: string }
  metadata?: { custom?: Record<string, unknown> }
}

/**
 * Feeds the page's adapter what the thread's owners already report: a person's
 * stored message, and an assistant reply that finished in a run. Each is fed
 * once; the adapter dedupes again and seals the envelopes.
 */
function useConversationEvents(
  messages: ReadonlyArray<MessageLike>,
  running: boolean,
  adapter: HostEventAdapter,
  log: ImmersiveEventLog,
) {
  const fed = useRef(new Set<string>())
  useEffect(() => {
    for (const [index, message] of messages.entries()) {
      const custom = message.metadata?.custom ?? {}
      if (message.role === 'user') {
        const next = messages[index + 1]
        const saved =
          (next !== undefined &&
            typeof next.metadata?.custom?.theoremRunId === 'string') ||
          !running
        if (!saved || fed.current.has(`user:${message.id}`)) continue
        fed.current.add(`user:${message.id}`)
        log.append(
          adapter.replay({
            messages: [{ messageId: message.id, role: 'user', settled: false }],
          }),
        )
        continue
      }
      if (message.role !== 'assistant') continue
      const runId =
        typeof custom.theoremRunId === 'string'
          ? custom.theoremRunId
          : undefined
      const messageId =
        typeof custom.theoremMessageId === 'string'
          ? custom.theoremMessageId
          : message.id
      const finished = message.status?.type === 'complete'
      if (runId && !finished && !fed.current.has(`run:${runId}`)) {
        fed.current.add(`run:${runId}`)
        log.append(adapter.replay({ runs: [{ runId, status: 'running' }] }))
      }
      if (finished && !fed.current.has(`settled:${messageId}`)) {
        fed.current.add(`settled:${messageId}`)
        if (runId)
          log.append(adapter.replay({ runs: [{ runId, status: 'completed' }] }))
        log.append(adapter.settled({ messageId, ...(runId && { runId }) }))
      }
    }
  }, [messages, running, adapter, log])
}

const LiveConversation: FC<{
  threadId: string | undefined
  projectId: string
  /** The App's thread slot, when the composer floats in its own: the transcript goes there. */
  threadLayer: HTMLElement | null
  branchElement: HTMLElement | null
  adapter: HostEventAdapter
  log: ImmersiveEventLog
  guest: GuestWorkspaceView | null
  returnTo: string
  onRefreshGuest: () => void
}> = ({
  threadId,
  projectId,
  threadLayer,
  branchElement,
  adapter,
  log,
  guest,
  returnTo,
  onRefreshGuest,
}) => {
  const queryClient = useQueryClient()
  const messages = useAuiState((s) => s.thread.messages)
  const running = useAuiState((s) => s.thread.isRunning)
  const wasRunning = useRef(running)
  const settledBlocks = useMemo(
    () => messages.flatMap((message) => extractAllBlocks(message.content)),
    [messages],
  )
  useConversationEvents(messages, running, adapter, log)

  // Refresh guest budget view and auto-dispatch any single-concurrency queued
  // expansion when an active turn settles (`GUEST_MAX_CONCURRENT_RUNS=1`).
  useEffect(() => {
    const justSettled = wasRunning.current && !running
    wasRunning.current = running
    if (!justSettled) return
    if (guest) onRefreshGuest()
    if (!threadId) return
    void (async () => {
      const pending = await listPendingExpansions(threadId).catch(() => [])
      const next = pending[0]
      if (!next) return
      try {
        const outcome = await resumeExpansion(next.operationId)
        log.append(adapter.expansion(outcome))
        await queryClient.invalidateQueries({ queryKey: ['xanadu'] })
      } catch {
        // Refusal or still-pending state remains surfaced in XanaduExpansionStatus.
      }
    })()
  }, [running, guest, onRefreshGuest, threadId, adapter, log, queryClient])

  const outside = useMemo(
    () => ({ rail: branchElement, expandTarget: branchElement }),
    [branchElement],
  )
  const onExpansion = useMemo(
    () => (outcome: ExpansionOutcome) => {
      log.append(adapter.expansion(outcome))
      if (guest) onRefreshGuest()
    },
    [adapter, log, guest, onRefreshGuest],
  )
  const restored = usePublicationDraft()?.study?.restored
  const workspace = (transcript: ReactNode) => (
    <XanaduThreadWorkspaceView
      threadId={threadId}
      projectId={projectId}
      settledBlocks={settledBlocks}
      outside={outside}
      savedDiscussions={
        restored?.threadId === threadId && restored?.projectId === projectId
          ? restored.discussions
          : undefined
      }
      onExpansion={onExpansion}
      onNavigateThread={(id) => window.open(`/c/${id}`, '_blank', 'noopener')}
    >
      {transcript}
    </XanaduThreadWorkspaceView>
  )
  if (threadLayer)
    return (
      <>
        {createPortal(
          workspace(
            <div className="flex h-full min-h-0 flex-col">
              <Thread autoFocus={false} composerDocked withoutComposer />
            </div>,
          ),
          threadLayer,
        )}
        <FloatingLiveComposer
          guest={guest}
          returnTo={returnTo}
          started={messages.length > 0}
        />
      </>
    )
  return workspace(
    <div className="flex h-full min-h-0 flex-col">
      {guest && <GuestWorkspaceBanner guest={guest} returnTo={returnTo} />}
      {messages.length === 0 && <Suggestions />}
      <div className="min-h-0 flex-1">
        <Thread autoFocus={false} composerDocked />
      </div>
    </div>,
  )
}

/**
 * The shipped composer, floating in the App's composer slot, under the same
 * runtime as the transcript in the thread slot: one draft, one send path.
 */
const FloatingLiveComposer: FC<{
  guest: GuestWorkspaceView | null
  returnTo: string
  started: boolean
}> = ({ guest, returnTo, started }) => {
  const aui = useAui()
  const fill = (text: string) => {
    const current = aui.composer.getState().text.trim()
    if (
      !current ||
      current === text ||
      window.confirm('Replace your current draft?')
    )
      aui.composer.setText(text)
  }
  useDraftOffers((offer) => fill(offer.text))
  const claimHref = `/login?${new URLSearchParams({ returnTo })}`
  return (
    <FloatingComposerFrame
      heading={!started}
      entries={started ? undefined : <EntryPoints onChoose={fill} />}
      footer={
        guest ? (
          <span role="status" aria-live="polite">
            Guest workspace ·{' '}
            {guest.budget.remainingMicros <= 0
              ? 'demo allowance used'
              : `${formatMicrosUsd(guest.budget.remainingMicros)} of ${formatMicrosUsd(guest.budget.limitMicros)} left`}{' '}
            · kept until {formatExpiry(guest.expiresAt)} ·{' '}
            <a
              href={claimHref}
              className="font-medium text-ink underline-offset-4 hover:underline"
            >
              Keep what you started
            </a>
          </span>
        ) : (
          <span>Your Theorem workspace.</span>
        )
      }
    >
      <div className="publication-floating-composer">
        <Composer autoFocus={false} placeholder="Ask Theorem anything…" />
      </div>
    </FloatingComposerFrame>
  )
}

/** The invitations, before the first message: each fills the draft for editing. */
const Suggestions: FC = () => {
  const aui = useAui()
  return (
    <div className="flex shrink-0 flex-col gap-2 px-4 pt-4">
      <p className="font-heading text-lg font-medium text-ink">Try an idea.</p>
      <ul className="flex flex-wrap gap-2" aria-label="Suggestions">
        {PROMPT_SUGGESTIONS.map((text) => (
          <li key={text}>
            <button
              type="button"
              className="rounded-full border border-border bg-background/70 px-3 py-1 text-left text-xs text-ink hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={() => aui.composer.setText(text)}
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-ink-muted">
        A suggestion only fills the draft. Edit it, then send it yourself.
      </p>
    </div>
  )
}
