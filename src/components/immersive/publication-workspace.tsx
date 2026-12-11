// SOURCING: the signed-in shell's own owners, reused as they are: the assistant
// runtime (lib/theorem/runtime TheoremRuntimeProvider), the shipped Thread and
// its composer (assistant-ui elements/thread.aui), the Xanadu workspace
// (chat/xanadu-workspace XanaduThreadWorkspaceView, whose side rail and
// "Expand here" target render into the publication's own region), the
// conversation recipient and the artifact runtime host; useActiveProject and
// isSignedOut for the session; host-events.ts for scene events. React
// createPortal into one element made once, as thread.aui's ComposerSlot does,
// so the live conversation never remounts when its slot moves or hides.
//
// The live surfaces of one immersive publication (SPEC-THEOREM-LANDING-1.1
// §3 items 1–3, §5.1). The App declares where; this mounts the real thread,
// composer and Xanadu branch there for the person signed in to this host. A
// visitor who is not signed in gets an honest invitation to sign in: guest
// workspaces need the Rust guest principal and are not mounted here.
import { useAui, useAuiState } from '@assistant-ui/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FC, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { ArtifactRuntimeHost } from '@/components/artifacts/artifact-runtime-host'
import { extractAllBlocks } from '@/components/chat/response-blocks'
import { XanaduThreadWorkspaceView } from '@/components/chat/xanadu-workspace'
import { useActiveProject } from '@/components/shell/projects'
import type { HostEventAdapter } from '@/lib/immersive/host-events'
import type { ImmersiveEventLog } from '@/lib/immersive/event-log'
import { describeError, isSignedOut } from '@/lib/theorem/client'
import { ConversationRecipientProvider } from '@/lib/theorem/conversation-recipient'
import { TheoremRuntimeProvider } from '@/lib/theorem/runtime'
import type { ExpansionOutcome } from '@/lib/theorem/xanadu-expansion'

/** Editable invitations: choosing one fills the draft, and only the person sends. */
export const PROMPT_SUGGESTIONS = [
  'I want to design a small garden that attracts fireflies.',
  'How could I make an interactive map of a neighborhood?',
  'What would a different way of organizing my research look like?',
] as const

const THREAD_KEY = 'theorem:publication-thread:'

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
  const change = (id: string | undefined) => {
    setThreadId(id)
    try {
      if (id) localStorage.setItem(key, id)
      else localStorage.removeItem(key)
    } catch {
      // Without storage the conversation lasts this page load.
    }
  }
  return [threadId, change] as const
}

/**
 * One element made once, kept in whichever slot element is current: the React
 * tree rendered into it stays mounted as the slot moves, hides or comes back.
 */
function useKeptLayer(target: HTMLElement | null) {
  const [layer] = useState(() => {
    const element = document.createElement('div')
    element.className = 'flex h-full min-h-0 w-full flex-col'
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
  /** The host's region for the `thread` slot (with its composer), when mounted. */
  threadElement: HTMLElement | null
  /** The host's region for the `xanadu-branch` slot ("Expand here"), when mounted. */
  branchElement: HTMLElement | null
  adapter: HostEventAdapter
  log: ImmersiveEventLog
  /** Where the host's sign-in returns to. */
  returnTo: string
}

export default function PublicationWorkspace(props: PublicationWorkspaceProps) {
  const { project, error, isPending } = useActiveProject()
  const layer = useKeptLayer(props.threadElement)
  let content: ReactNode
  if (isSignedOut(error))
    content = <SignedOutInvitation returnTo={props.returnTo} />
  else if (error)
    content = (
      <p role="alert" className="p-4 text-sm">
        Theorem is unreachable from this page: {describeError(error)}
      </p>
    )
  else if (isPending || !project)
    content = (
      <p role="status" className="p-4 text-sm text-ink-muted">
        Opening your workspace…
      </p>
    )
  else content = <SignedInWorkspace {...props} projectId={project.projectId} />
  return createPortal(content, layer)
}

/** What a visitor without a session is offered: the host's sign-in, and the truth about guests. */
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
        Guest workspaces are not enabled on this deployment yet, so nothing is
        sent until you sign in.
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

function SignedInWorkspace({
  slug,
  projectId,
  branchElement,
  adapter,
  log,
}: PublicationWorkspaceProps & { projectId: string }) {
  const [threadId, setThreadId] = usePublicationThread(slug)
  return (
    <TheoremRuntimeProvider
      projectId={projectId}
      threadId={threadId}
      onThreadIdChange={setThreadId}
    >
      <ConversationRecipientProvider>
        <LiveConversation
          threadId={threadId}
          projectId={projectId}
          branchElement={branchElement}
          adapter={adapter}
          log={log}
        />
        <ArtifactRuntimeHost />
      </ConversationRecipientProvider>
    </TheoremRuntimeProvider>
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
        // A person's message counts once its turn is saved: it is followed by
        // the reply its run started, or the thread is at rest.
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
  branchElement: HTMLElement | null
  adapter: HostEventAdapter
  log: ImmersiveEventLog
}> = ({ threadId, projectId, branchElement, adapter, log }) => {
  const messages = useAuiState((s) => s.thread.messages)
  const running = useAuiState((s) => s.thread.isRunning)
  const settledBlocks = useMemo(
    () => messages.flatMap((message) => extractAllBlocks(message.content)),
    [messages],
  )
  useConversationEvents(
    messages,
    running,
    adapter,
    log,
  )
  const outside = useMemo(
    () => ({ rail: branchElement, expandTarget: branchElement }),
    [branchElement],
  )
  const onExpansion = useMemo(
    () => (outcome: ExpansionOutcome) => log.append(adapter.expansion(outcome)),
    [adapter, log],
  )
  return (
    <XanaduThreadWorkspaceView
      threadId={threadId}
      projectId={projectId}
      settledBlocks={settledBlocks}
      outside={outside}
      onExpansion={onExpansion}
      onNavigateThread={(id) => window.open(`/c/${id}`, '_blank', 'noopener')}
    >
      <div className="flex h-full min-h-0 flex-col">
        {messages.length === 0 && <Suggestions />}
        <div className="min-h-0 flex-1">
          <Thread autoFocus={false} composerDocked />
        </div>
      </div>
    </XanaduThreadWorkspaceView>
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
