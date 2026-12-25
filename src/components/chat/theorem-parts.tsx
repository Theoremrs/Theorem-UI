// SOURCING: @assistant-ui/react data renderers (useAssistantDataUI + dataRenderers.setFallbackDataUI), terminal/command-terminal (the agent terminal's Ratzilla view) for a call that runs a command, in the reply where it ran, @tanstack/react-router CatchBoundary per part, coss ui Collapsible (base-ui) for the activity line's details, shadcn Trace (ReUI, Base UI build) for the reply's tool calls folded into one summary row, and the installed ToolFallback / ApprovalCard / ThinkingIndicator / Reasoning elements, ui/button for the artifact card actions, the terminal's openOf/pathOf and Follow's useRevealFile for the file a tool card opens in the IDE, scene-part.tsx for the theorem-scene part, the CRM's context-manifest-part.tsx for the theorem-context_manifest part (the saved records a reply was given) and record-change-proposal-part.tsx for proposed record changes and their outcomes
//
// Theorem message parts that are not text or tool calls arrive as data parts
// named `theorem-<type>` (see @theoremharness/sdk/assistant-ui). This file
// renders them per the theorem-chat-v1 contract, renders Theorem's tool
// approvals (decided through runs.command, since Theorem owns approvals), and
// gives the artifact tools a pending card while they run. Delegated work has
// its own cards in delegation-parts.
import { useAui, useAuiState, useAssistantDataUI } from '@assistant-ui/react'
import { renderGenerativeUI } from '@assistant-ui/generative-ui/react'
import { styledGenerativeUILibrary } from '@/components/assistant-ui/elements/generative-ui'
import {
  a2uiActionMessage,
  openUrlOf,
  presentation,
} from '@/lib/generative/a2ui'
import type { GenerativeUIAction } from '@assistant-ui/generative-ui/react'
import { inVocabulary, PRESENT } from '@/lib/generative/operations'
import { reviseViews } from '@/lib/generative/view-instances'
import { CatchBoundary } from '@tanstack/react-router'
import type {
  AssistantState,
  DataMessagePartComponent,
  ToolCallMessagePartComponent,
} from '@assistant-ui/react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import type { FC, ReactNode } from 'react'
import { ApprovalCard } from '@/components/assistant-ui/elements/approval-card'
import type { ApprovalState } from '@/components/assistant-ui/elements/approval-card'
import { CodeFile } from '@/components/assistant-ui/elements/code-file'
import { ChatCollapsibleMessage } from '@/components/coss/chat/chat-collapsible-message'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@/components/coss/collapsible'
import {
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from '@/components/assistant-ui/elements/reasoning'
import { ThinkingIndicator } from '@/components/assistant-ui/elements/thinking-indicator'
import { ToolFallback } from '@/components/assistant-ui/elements/tool-fallback.aui'
import { thingProps, toolState } from '@/lib/face/things'
import {
  ARTIFACT_PART,
  MIXED_ARTIFACT_PART,
  readArtifact,
  readMixedArtifactPart,
} from '@/components/artifacts/artifact-model'
import { ArtifactMessage } from '@/components/artifacts/artifact-message'
import { ProgramRunPart } from '@/components/chat/program-run-part'
import { LiveMixedArtifact } from '@/components/artifacts/live-mixed-artifact'
import { DELEGATION_RENDERERS } from '@/components/chat/delegation-parts'
import { ContextManifestPart } from '@/components/crm/context-manifest-part'
import { SkillLoadPart } from '@/components/chat/skill-load-part'
import {
  RecordChangeOutcomePart,
  RecordChangeProposalPart,
} from '@/components/crm/record-change-proposal-part'
import { ProgramPart } from '@/components/chat/program-part'
import { projectTurnActivity } from '@theoremharness/sdk'
import type {
  TurnActivityInputPart,
  TurnActivityItem,
  TurnTerminalTranscriptEntry,
} from '@theoremharness/sdk'
import { ModelRequests } from '@/components/chat/model-requests'
import { CompletionFooter, LimitsPanel } from '@/components/chat/run-footer'
import { firstRenderedAt, runFacts } from '@/lib/theorem/run-parts'
import { UserMarkdown } from '@/components/chat/user-markdown'
import { ReviewAnswerCard } from '@/components/review/review-card'
import { PlanToolCall } from '@/components/chat/plan-graph'
import { useRevealFile } from '@/components/ide/follow'
import { openOf, pathOf } from '@/components/terminal/terminal-code'
import { readHostCommand } from '@/components/terminal/command-terminal'
import {
  readHostCommandBinding,
  readToolCommandBinding,
  useWorkspaceOrigin,
} from '@/lib/workbench/command-binding'
import type { CommandWorkBinding } from '@/lib/workbench/command-binding'
import { useShell } from '@/components/shell/shell-state'
import type { Open } from '@/components/terminal/terminal-code'
import { readScene, SCENE_PART } from '@/components/chat/scene-model'
import { SceneInReply } from '@/components/chat/scene-part'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { getToolCategoryIcon } from '@/components/ui/tool-calls-section-utils/tool-icons'
import { describeError, describeRunFailure } from '@/lib/theorem/client'
import {
  approvalChoice,
  approvalOutcome,
  readApproval,
  sendApprovalDecision,
} from '@/lib/theorem/approval'
import type {
  ApprovalChoice,
  ApprovalOutcome,
  TheoremApproval,
} from '@/lib/theorem/approval'
import { withoutWrapPoints } from '@/lib/theorem/visible-text'
import { StoredAttachment } from '@/components/chat/stored-attachment'
import { RESPONSE_BLOCKS_PART } from '@/components/chat/response-blocks'
import { outsideSource, quoteSafeName } from '@/lib/theorem/outside-origin'
import { DRAFT_PLAN } from '@/lib/theorem/plans'
import { cn, humanize } from '@/lib/utils'
import { appearancePair } from '@/lib/appearance-policy'

type Json = Record<string, unknown>

function object(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {}
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/* ------------------------------------------------------------------ artifacts */

const ArtifactPart: DataMessagePartComponent = ({ data }) => {
  const artifact = readArtifact(data)
  return artifact ? (
    <ArtifactMessage
      key={`${artifact.artifactId}:${artifact.rendererId}:${artifact.documentId ?? ''}`}
      artifact={artifact}
    />
  ) : (
    <PartNotice name="theorem-artifact" />
  )
}

const MixedArtifactPart: DataMessagePartComponent = ({ data }) => {
  const parsed = readMixedArtifactPart(data)
  if (parsed?.kind === 'mixed')
    return <ArtifactMessage key={parsed.revision} artifact={parsed} />
  return parsed ? (
    <div className="my-2">
      <LiveMixedArtifact
        key={parsed.artifactId}
        artifactId={parsed.artifactId}
        initialWire={parsed.mixedArtifact}
        title={parsed.title}
      />
    </div>
  ) : (
    <PartNotice name={MIXED_ARTIFACT_PART} />
  )
}

/** Stand-in card while an artifact tool runs; the artifact part replaces it. */
const ArtifactPendingCard: FC<{
  toolName: string
  title?: string
}> = ({ toolName, title }) => (
  <div className="my-3 flex w-full max-w-md items-center gap-3 rounded-artifact border border-separator bg-artifact p-4">
    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-raised text-ink-muted">
      <Icon.Artifact className="size-5 animate-float motion-reduce:animate-none" />
    </span>
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-sm font-medium">
        {title ?? 'Untitled artifact'}
      </span>
      <span className="shimmer text-xs text-ink-faint motion-reduce:animate-none">
        {toolName === 'update_artifact' ? 'Revising' : 'Writing'}
      </span>
    </span>
  </div>
)

const ArtifactToolFailed: FC<{ toolName: string }> = ({ toolName }) => (
  <p className="my-2 text-sm text-error-ink">
    {toolName === 'update_artifact' ? 'Updating' : 'Creating'} the artifact
    failed.
  </p>
)

/** create_artifact / update_artifact as tool-call parts. */
const ArtifactToolCall: ToolCallMessagePartComponent<{
  title?: string
  kind?: string
}> = ({ toolName, args, result, isError, status }) => {
  if (isError) return <ArtifactToolFailed toolName={toolName} />
  if (result !== undefined || status.type !== 'running') return null
  return <ArtifactPendingCard toolName={toolName} title={str(args.title)} />
}

const ARTIFACT_TOOLS = new Set(['create_artifact', 'update_artifact'])

/* -------------------------------------------------------------- tool calls */

/** A host call's state as its row says it: `HostCallState` in theorem-surface-contracts, read against the run. */
export type CallState =
  'running' | 'done' | 'failed' | 'interrupted' | 'awaiting'

/** One row of a reply's tool trace. */
export interface ToolCallEntry {
  tool_name: string
  /** The icon category the row wears. */
  tool_category: string
  /** What the call did, in words that follow its state. */
  message: string
  show_category?: boolean
  /** What the row opens to, when the call has something to show. */
  output?: string
  /** Trace's status: absent once the call is done. */
  status?: 'running' | 'error'
}

const TRACE_STATUS: Record<CallState, ToolCallEntry['status']> = {
  running: 'running',
  awaiting: 'running',
  failed: 'error',
  interrupted: 'error',
  done: undefined,
}

/**
 * `pending` and `awaiting_approval` are live only while the run is: a call
 * still in either once the run has stopped never finished, and is not done.
 */
export function hostCallState(
  state: string | undefined,
  running: boolean,
): CallState {
  if (state === 'resolved') return 'done'
  if (state === 'failed') return 'failed'
  if (!running) return 'interrupted'
  return state === 'awaiting_approval' ? 'awaiting' : 'running'
}

/** A verb while the call runs, once it has, and after "Could not". */
const VERBS = {
  search: ['Searching', 'Searched', 'search'],
  read: ['Reading', 'Read', 'read'],
} as const

/**
 * The agent's own functions in words (the verb, then what it acts on) and
 * the icon category their row wears. The catalog is open (a connector brings
 * its own tools), so a name outside this table keeps its own name and its row
 * says the state beside it.
 */
const CALLS: Record<
  string,
  readonly [keyof typeof VERBS, string, string] | undefined
> = {
  search_memory: ['search', 'memory', 'memory'],
  search_history: ['search', 'conversation history', 'history'],
  search_library: ['search', 'the Library', 'documents'],
  search_web: ['search', 'the web', 'web'],
  read_document: ['read', 'a document', 'documents'],
  read_file: ['read', 'a file', 'documents'],
}

const STATE_NOTE = {
  failed: 'failed',
  interrupted: 'did not finish',
  awaiting: 'waiting for your approval',
} as const

/** Memory's functions that keep their own names in a row and still wear memory's mark. */
const MEMORY_CALLS = new Set(['recall', 'encode'])

/** Kit's own moves. The fox on the stage shows them, so one that misses is a detail and never the run's news. */
const isKitCall = (name: string) => /^kit[._]/.test(name)

/** What a call's row says: "Searching memory…", "Searched memory", "Could not search memory". */
export function callWords(name: string, state: CallState): string {
  const known = CALLS[name]
  if (!known) {
    const own = humanize(name)
    if (state === 'done') return own
    return state === 'running' ? `${own}…` : `${own} · ${STATE_NOTE[state]}`
  }
  const [doing, did, bare] = VERBS[known[0]]
  const what = known[1]
  if (state === 'done') return `${did} ${what}`
  if (state === 'failed') return `Could not ${bare} ${what}`
  if (state === 'running') return `${doing} ${what}…`
  return `${doing} ${what} · ${STATE_NOTE[state]}`
}

/** The icon category a call's row wears. */
function callCategory(name: string): string {
  const known = CALLS[name]
  if (known) return known[2]
  if (isKitCall(name)) return 'kit'
  return MEMORY_CALLS.has(name) ? 'memory' : 'unknown'
}

type DataPartLike = { type: string; name?: string; data?: unknown }

/** The reply's host calls, less the artifact calls and the commands: their card and their terminal are the reply's. */
function hostCalls(
  content: readonly DataPartLike[],
  running: boolean,
): Array<{ name: string; state: CallState }> {
  return content.flatMap((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-host_call') return []
    const call = object(part.data)
    const name = str(call.name) ?? 'host call'
    if (ARTIFACT_TOOLS.has(name) || readHostCommand(call)) return []
    return [{ name, state: hostCallState(str(call.state), running) }]
  })
}

/**
 * A reply's routine work as the tool-calls section lists it: each host call
 * in words that follow its state, and each check of an App with the problems
 * it found as the row's output.
 */
export function toolCallEntries(
  content: readonly DataPartLike[],
  running: boolean,
): ToolCallEntry[] {
  return content.flatMap((part): ToolCallEntry[] => {
    if (part.type !== 'data') return []
    if (part.name === 'theorem-host_call')
      return hostCalls([part], running).map(({ name, state }) => ({
        tool_name: name,
        tool_category: callCategory(name),
        message: callWords(name, state),
        show_category: false,
        ...(TRACE_STATUS[state] && { status: TRACE_STATUS[state] }),
      }))
    if (part.name !== 'theorem-client_operation') return []
    const check = appCheckSummary(part.data, running)
    if (!check) return []
    // Why the check fell short, then what it found.
    const output = [
      appCheckEvidence(part.data),
      check.reason,
      appCheckProblems(part.data),
    ]
      .filter(Boolean)
      .join('\n')
    return [
      {
        tool_name: 'app.check',
        tool_category: 'development',
        message: check.words,
        show_category: false,
        ...(output && { output }),
      },
    ]
  })
}

/**
 * A host function called by the native agent's program. Artifact calls draw
 * their pending/failure cards in the reply; commands and all other routine host
 * calls fold into the unified collapsible Activity transcript and timeline.
 */
const HostCallPart: DataMessagePartComponent = ({ data }) => {
  const call = object(data)
  const name = str(call.name) ?? 'host call'
  const running = useAuiState((s) => s.message.status?.type === 'running')
  // The agent retries a failed artifact call; once one lands, the miss is noise.
  const produced = useAuiState((s) =>
    s.message.content.some(
      (part) => part.type === 'data' && part.name === ARTIFACT_PART,
    ),
  )
  const state = hostCallState(str(call.state), running)
  if (!ARTIFACT_TOOLS.has(name)) return null
  if (state === 'running') return <ArtifactPendingCard toolName={name} />
  if (state === 'failed' && !produced)
    return <ArtifactToolFailed toolName={name} />
  return null
}

/**
 * A declaration read and an inspection share app.check's transport, but they
 * carry different evidence. Missing inspection fields never mean a clean run.
 */
export function appCheckSummary(
  data: unknown,
  running: boolean,
): { words: string; pending: boolean; wrong: boolean; reason?: string } | null {
  const call = object(data)
  if (str(call.operation) !== 'app.check') return null
  const receipt = object(call.receipt)
  const result = object(receipt.result)
  const pending = (str(call.state) ?? 'pending') === 'pending' && running
  const applied = call.state === 'answered' && receipt.outcome === 'applied'
  const library = str(result.library) ?? str(object(call.args).library)
  if (library) {
    return {
      words: pending
        ? `Reading ${library} declarations`
        : applied && str(result.library) && typeof result.text === 'string'
          ? `Read ${library} declarations`
          : `Could not read ${library} declarations`,
      pending,
      wrong:
        !pending &&
        !(applied && str(result.library) && typeof result.text === 'string'),
      reason: str(receipt.reason),
    }
  }
  const answer = (words: string, wrong: boolean, reason?: string) => ({
    words,
    pending,
    wrong,
    reason,
  })
  if (pending) return answer('Checking the App', false)
  if (!applied)
    return answer('The App was not checked', true, str(receipt.reason))
  if (typeof result.built !== 'boolean')
    return answer('The App check returned no inspection result', true)
  if (!result.built) return answer('The App does not build', true)
  const problems = Array.isArray(result.problems) ? result.problems.length : 0
  const found =
    problems + (typeof result.omitted === 'number' ? result.omitted : 0)
  if (found > 0)
    return answer(
      `Checked the App: ${found === 1 ? '1 problem' : `${found} problems`}`,
      true,
    )
  const reason = str(result.typeCheckError)
  if (reason !== undefined)
    return answer(
      'Checked the App: its types could not be checked',
      true,
      reason,
    )
  if (result.started === false)
    return answer('Built the App; it was not run', false)
  if (result.started !== true)
    return answer('Built the App; its run was not reported', false)
  const cells = object(result.cells)
  const failed = Array.isArray(cells.failed) ? cells.failed.length : 0
  if (failed)
    return answer(
      `Built and ran the App: ${failed} ${failed === 1 ? 'cell' : 'cells'} failed`,
      true,
    )
  const remaining = Array.isArray(cells.pending) ? cells.pending.length : 0
  if (remaining)
    return answer(
      `Built and ran the App: ${remaining} ${remaining === 1 ? 'cell' : 'cells'} still pending`,
      false,
    )
  return answer(
    Array.isArray(result.problems)
      ? 'Built and ran the App: no reported problems'
      : 'Built and ran the App; diagnostics were not reported',
    false,
  )
}

/** Facts from the receipt, without promoting a build or a capture into verification. */
export function appCheckEvidence(data: unknown): string | undefined {
  const call = object(data)
  const receipt = object(call.receipt)
  const result = object(receipt.result)
  if (receipt.outcome !== 'applied') return undefined
  const library = str(result.library)
  if (library)
    return (
      [
        str(result.file) && `File: ${str(result.file)}`,
        str(result.digest) && `API digest: ${str(result.digest)}`,
      ]
        .filter(Boolean)
        .join('\n') || undefined
    )
  if (typeof result.built !== 'boolean') return undefined
  const facts = [
    `Build: ${result.built ? 'completed' : 'failed'}`,
    `Types: ${result.typesChecked === true ? 'checked' : result.typesChecked === false ? 'not checked' : 'not reported'}`,
    `Run: ${result.started === true ? 'started' : result.started === false ? 'not run' : 'not reported'}`,
  ]
  if (typeof result.ranMs === 'number')
    facts.push(`Observed for: ${result.ranMs} ms`)
  const cells = object(result.cells)
  for (const [key, label] of [
    ['ready', 'Ready cells'],
    ['failed', 'Failed cells'],
    ['pending', 'Pending cells'],
  ] as const) {
    const ids = cells[key]
    if (Array.isArray(ids))
      facts.push(
        `${label}: ${ids.filter((id) => typeof id === 'string').join(', ') || 'none'}`,
      )
  }
  if (str(result.revision))
    facts.push(`Saved revision: ${str(result.revision)}`)
  if (result.picture) facts.push('Picture: reconstructed check-frame capture')
  const rendered = object(result.rendered)
  if (typeof rendered.elements === 'number')
    facts.push(`Elements reported: ${rendered.elements}`)
  if (typeof rendered.text === 'string')
    facts.push(`Rendered text:\n${rendered.text || '(empty)'}`)
  if (typeof rendered.outline === 'string')
    facts.push(`Element outline:\n${rendered.outline || '(empty)'}`)
  return facts.join('\n')
}

/** The problems an App check listed, one to a line, each after where it is when the check says. */
export function appCheckProblems(data: unknown): string | undefined {
  const { problems } = object(object(object(data).receipt).result)
  if (!Array.isArray(problems)) return undefined
  const lines = problems.flatMap((entry) => {
    const problem = object(entry)
    const message = str(problem.message)
    if (!message) return []
    const file = str(problem.file)
    const line = typeof problem.line === 'number' ? `:${problem.line}` : ''
    return [file ? `${file}${line}  ${message}` : message]
  })
  return lines.length > 0 ? lines.join('\n') : undefined
}

/**
 * Something the agent asked this page to do. Nothing draws here: a check of
 * an App is a row of the tool-calls section, and the fox on the stage shows
 * what Kit's operations did. A `ui.present` call is the exception: the tree
 * or A2UI surfaces it carries are the reply's interface, drawn from the
 * styled vocabulary, with any component it does not name drawn from its
 * properties. A View the reply presents again under the same `id` is drawn
 * once, where it first appeared, as its latest definition (reviseViews).
 */
const ClientOperationPart: DataMessagePartComponent = ({ data }) => {
  const call = object(data)
  const aui = useAui()
  const parts = useAuiState((s) => s.message.parts)
  const args = useMemo(() => {
    const presented = parts.flatMap((part) =>
      part.type === 'data' &&
      part.name === 'theorem-client_operation' &&
      str(object(part.data).operation) === PRESENT
        ? [object(part.data)]
        : [],
    )
    const index = presented.findIndex(
      (other) => other === call || other.requestRef === call.requestRef,
    )
    return index < 0
      ? object(call.args)
      : (reviseViews(presented.map((other) => object(other.args)))[index] ?? {})
  }, [parts, call])
  const trees = useMemo(() => presentation(args, inVocabulary).trees, [args])
  if (str(call.operation) !== PRESENT || !trees.length) return null
  // An A2UI surface's actions go to the agent that wrote it; `openUrl` opens
  // a web address.
  const dispatch = (action: GenerativeUIAction) => {
    const url = openUrlOf(action)
    if (url) return void window.open(url, '_blank', 'noopener,noreferrer')
    const message = a2uiActionMessage(action)
    if (message && !aui.thread.getState().isRunning) aui.thread.append(message)
  }
  return (
    <div
      data-slot="theorem-present"
      className="aui-p-present my-2 flex flex-col gap-3"
    >
      {trees.map(({ key, tree }) => (
        <Fragment key={key}>
          {/* The part arrives once Theorem has admitted the call, so its tree is
              whole while the call waits on its receipt, and a View must mount
              to answer it. */}
          {renderGenerativeUI(tree, styledGenerativeUILibrary, {
            status: 'done',
            dispatch,
          })}
        </Fragment>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ approvals */

// The reading of an approval lives in lib/theorem/approval; these are re-exported for the files that import it from here.
export { approvalChoice, approvalOutcome, readApproval, sendApprovalDecision }
export type { ApprovalOutcome, TheoremApproval }

/** The tool, and its risk when Theorem marks it above low. */
function approvalSubtitle({ toolName, risk }: TheoremApproval) {
  const elevated = risk === 'medium' || risk === 'high'
  return elevated ? `${humanize(toolName)} · ${risk} risk` : humanize(toolName)
}

/** Only actively awaiting approvals, artifacts, and plans stand outside the collapsible Activity area. */
export function isStandaloneToolCall(part: {
  type: string
  toolName?: string
  artifact?: unknown
  args?: unknown
  result?: unknown
}) {
  if (part.type !== 'tool-call') return false
  if (
    part.toolName &&
    (ARTIFACT_TOOLS.has(part.toolName) || part.toolName === DRAFT_PLAN)
  )
    return true
  const approval = readApproval(part)
  return (
    approval !== undefined &&
    approvalOutcome(approval) === 'awaiting' &&
    part.result === undefined
  )
}

const TheoremApprovalCard: FC<{
  approval: TheoremApproval
  argsText: string
}> = ({ approval, argsText }) => {
  const runId = useAuiState((s) => {
    const custom = object(s.message.metadata.custom)
    return str(custom.theoremRunId)
  })
  const outcome = approvalOutcome(approval)
  const [pending, setPending] = useState<{
    approvalId: string
    action: 'allow' | 'deny'
  } | null>(null)
  const [errorState, setErrorState] = useState<{
    approvalId: string
    message: string
  } | null>(null)

  const pendingAction =
    outcome === 'awaiting' && pending?.approvalId === approval.approvalId
      ? pending.action
      : null
  const error =
    outcome === 'awaiting' && errorState?.approvalId === approval.approvalId
      ? errorState.message
      : undefined

  const unanswered = outcome === 'unanswered' || outcome === 'failed'
  const cardState: ApprovalState =
    outcome === 'approved'
      ? 'done'
      : outcome === 'declined' || unanswered
        ? 'denied'
        : pendingAction === 'allow'
          ? 'running'
          : pendingAction === 'deny'
            ? 'denied'
            : 'request'

  const decide = async (choice: ApprovalChoice, granted: boolean) => {
    if (!runId) {
      setErrorState({
        approvalId: approval.approvalId,
        message: 'This approval belongs to a run that is no longer live.',
      })
      return
    }
    setErrorState(null)
    setPending({
      approvalId: approval.approvalId,
      action: granted ? 'allow' : 'deny',
    })
    try {
      await sendApprovalDecision(runId, approval, choice)
    } catch (failure) {
      setPending(null)
      setErrorState({
        approvalId: approval.approvalId,
        message: describeError(failure),
      })
    }
  }

  const byKind = (kind: string) => approval.options.find((o) => o.kind === kind)
  const allowOnce = byKind('allow_once')
  const allowAlways = byKind('allow_always')
  const reject = byKind('reject_once') ?? byKind('reject_always')
  const allow = approvalChoice(approval.options, true)
  const deny = approvalChoice(approval.options, false)

  return (
    <div className="my-3 flex flex-col gap-2">
      <ApprovalCard
        state={cardState}
        statusLabel={
          unanswered
            ? (approval.reason ??
              (outcome === 'failed' ? 'The request failed' : 'Not answered'))
            : undefined
        }
        title={withoutWrapPoints(approval.summary)}
        subtitle={approvalSubtitle(approval)}
        command={argsText || undefined}
        variant={approval.risk === 'high' ? 'destructive' : 'default'}
        icon={<Icon.Approval aria-hidden />}
        className="max-w-md"
        onAllowOnce={allow && (() => decide(allow, true))}
        allowOnceLabel={allowOnce?.name ?? 'Allow once'}
        onAlwaysAllow={
          allowAlways
            ? () => decide({ optionId: allowAlways.optionId }, true)
            : undefined
        }
        alwaysAllowLabel={allowAlways?.name ?? 'Always allow'}
        onDeny={deny && (() => decide(deny, false))}
        denyLabel={reject?.name ?? 'Deny'}
      />
      {error && (
        <p role="alert" className="text-sm text-error-ink">
          {error}
        </p>
      )}
    </div>
  )
}

/** A small bordered tag in the conversation: a source, a file. */
const CHIP =
  'inline-flex max-w-64 items-center gap-1.5 rounded-md border border-separator bg-raised px-2 py-1 text-xs text-ink-muted'

/**
 * The file a tool worked on, which opens in the IDE as its own tab with the
 * lines it touched selected; from chat it takes the person to the IDE.
 */
function OpenInIde({ open }: { open: Open }) {
  const reveal = useRevealFile()
  const name = open.path.split('/').pop() || open.path
  const lines =
    open.start === undefined
      ? ''
      : open.end !== undefined && open.end !== open.start
        ? `:${open.start}–${open.end}`
        : `:${open.start}`
  return (
    <button
      type="button"
      title={`Open ${open.path} in the IDE`}
      onClick={() => reveal(open.path, open.start, open.end)}
      className={cn(CHIP, 'min-w-0 py-0.5 hover:bg-hover hover:text-ink')}
    >
      <Icon.File className="size-3 shrink-0" />
      <span className="truncate font-mono">
        {name}
        {lines}
      </span>
    </button>
  )
}

/** A tool call's state in the chat's words, as the tool card reads it. */
const CALL_STATES = {
  running: 'running',
  waiting: 'awaiting',
  cancelled: 'interrupted',
  failed: 'failed',
  done: 'done',
} as const satisfies Record<
  NonNullable<ReturnType<typeof toolState>>,
  CallState
>

export const toolCallState = (
  status: Parameters<typeof toolState>[0],
  isError?: boolean,
): CallState => CALL_STATES[toolState(status, isError) ?? 'running']

/** ToolFallback slot: artifact tools, plans, actively awaiting Theorem approvals, then the generic tool card. */
export const TheoremToolCall: ToolCallMessagePartComponent = (props) => {
  const terminal = useAuiState(
    (s) =>
      s.message.status?.type === 'complete' ||
      s.message.status?.type === 'incomplete',
  )
  if (ARTIFACT_TOOLS.has(props.toolName)) return <ArtifactToolCall {...props} />
  if (props.toolName === DRAFT_PLAN) return <PlanToolCall {...props} />
  const approval = readApproval(props)
  if (
    approval &&
    approvalOutcome(approval) === 'awaiting' &&
    props.result === undefined &&
    !terminal
  )
    return (
      <TheoremApprovalCard
        key={approval.approvalId}
        approval={approval}
        argsText={props.argsText}
      />
    )
  const open = openOf(pathOf(props.args), props.args, props.result)
  return <ToolFallback {...props} aside={open && <OpenInIde open={open} />} />
}

/* ---------------------------------------------------------------- activity */

/** What a call returned, as the reply's own code block: its header, copy and palette. */
const ToolOutput: FC<{ text: string }> = ({ text }) => (
  <CodeFile
    code={text}
    title="output"
    lineNumbers={false}
    className="my-0"
    viewportClassName="max-h-60 overflow-y-auto"
  />
)

const LIVE_STATUSES = new Set([
  'running',
  'active',
  'pending',
  'started',
  'in_progress',
])

const DONE_STATUSES = new Set([
  'complete',
  'completed',
  'done',
  'succeeded',
  'success',
])

function progressLabels(
  content: readonly { type: string; name?: string; data?: unknown }[],
) {
  return content.flatMap((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-progress') return []
    const label = str(object(part.data).label)
    return label ? [label] : []
  })
}

/** How long the person waited for this reply: from their message to its arrival. */
const waitedSeconds = (s: AssistantState) => {
  const { messages } = s.thread
  const at = messages.findIndex((message) => message.id === s.message.id)
  const asked = messages
    .slice(0, Math.max(at, 0))
    .findLast((message) => message.role === 'user')
  const replied = messages[at]
  if (!asked || !replied) return undefined
  // A live reply is stamped when its run begins; its timing says when it settled.
  const timing =
    replied.role === 'assistant' ? replied.metadata.timing : undefined
  const settled =
    timing?.totalStreamTime === undefined
      ? replied.createdAt.getTime()
      : timing.streamStartTime + timing.totalStreamTime
  return Math.round((settled - asked.createdAt.getTime()) / 1000)
}

const spokenSeconds = (seconds: number) =>
  seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`

const formatDurationMs = (ms: number) => {
  if (ms <= 0) return '0s'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return spokenSeconds(Math.round(ms / 1000))
}

const ACTIVITY_CONTROL =
  '-mx-3 inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-sm px-3 py-1 outline-offset-2 outline-focus transition-colors duration-(--duration-snap) ease-snap hover:bg-hover hover:text-ink focus-visible:outline-2 data-panel-open:bg-hover data-panel-open:text-ink sm:min-h-7'

function transcriptEntryToBinding(
  entry: TurnTerminalTranscriptEntry,
  context: { runId?: string; threadId?: string; projectId?: string },
): CommandWorkBinding | undefined {
  const state: CallState =
    entry.status === 'running'
      ? 'running'
      : entry.status === 'failed' || entry.status === 'refused'
        ? 'failed'
        : 'done'
  const raw = entry.binding
  if (raw?.terminal) {
    return readHostCommandBinding(
      {
        partId: raw.hostCallId ?? entry.id,
        workspaceId: raw.workspaceId,
        sessionId: raw.sessionId,
        terminalSessionId: raw.terminalSessionId,
        agentSessionId: raw.agentSessionId,
        runId: raw.runId,
        terminal: raw.terminal,
      },
      {
        command: entry.command,
        stdout: entry.stdout,
        stderr: entry.stderr,
        exitCode: entry.exitCode,
        state,
        runId: raw.runId ?? context.runId,
        threadId: raw.threadId ?? context.threadId,
        projectId: raw.projectId ?? context.projectId,
      },
    )
  }
  return readToolCommandBinding({
    toolCallId: raw?.toolCallId ?? entry.id,
    args: raw?.args ?? {
      command: entry.command,
      ...(raw?.workspaceId ? { workspaceId: raw.workspaceId } : {}),
      ...(raw?.sessionId ? { sessionId: raw.sessionId } : {}),
    },
    result: raw?.result ?? {
      stdout: entry.stdout,
      stderr: entry.stderr,
      ...(entry.exitCode !== undefined ? { exitCode: entry.exitCode } : {}),
      ...(raw?.sessionId ? { sessionId: raw.sessionId } : {}),
      ...(raw?.workspaceId ? { workspaceId: raw.workspaceId } : {}),
    },
    command: entry.command,
    stdout: entry.stdout,
    stderr: entry.stderr,
    exitCode: entry.exitCode,
    state,
    runId: raw?.runId ?? context.runId,
    threadId: raw?.threadId ?? context.threadId,
    projectId: raw?.projectId ?? context.projectId,
  })
}

const ContinuousTerminalTranscript: FC<{
  entries: readonly TurnTerminalTranscriptEntry[]
  runId?: string
  threadId?: string
  projectId?: string
}> = ({ entries, runId, threadId, projectId }) => {
  if (entries.length === 0) return null
  const context = { runId, threadId, projectId }
  const bindings = entries.map((entry) =>
    transcriptEntryToBinding(entry, context),
  )
  const latestBinding = [...bindings].reverse().find(Boolean)
  const distinctSessions = new Set(
    bindings.map((b) => b?.terminalSessionId).filter(Boolean),
  )
  const multipleSessions = distinctSessions.size > 1
  const openBinding = (
    binding: CommandWorkBinding | undefined,
    origin: HTMLElement | null,
  ) => {
    if (!binding) return
    void useWorkspaceOrigin.getState().openFromInline(binding, { origin })
  }
  return (
    <div
      data-slot="activity-terminal-transcript"
      className="overflow-hidden rounded-lg border border-separator bg-surface-neutral/70"
    >
      <div className="flex items-start justify-between gap-2 border-b border-separator px-3 py-1.5 text-xs text-ink-muted">
        <span className="inline-flex items-start gap-1.5 font-medium text-ink">
          <Icon.Terminal
            className="my-px size-3.5 shrink-0 text-ink-muted"
            aria-hidden
          />
          <span>
            Terminal · {entries.length}{' '}
            {entries.length === 1 ? 'command' : 'commands'}
          </span>
        </span>
        {latestBinding && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-6 px-2 text-xs text-ink-muted hover:text-ink"
            onClick={(event) => openBinding(latestBinding, event.currentTarget)}
          >
            <Icon.Expand className="size-3" aria-hidden />
            Open in workbench
          </Button>
        )}
      </div>
      <ol className="max-h-72 divide-y divide-separator/60 overflow-y-auto font-mono text-xs">
        {entries.map((entry, index) => {
          const binding = bindings[index]
          const prevCwd = index > 0 ? entries[index - 1]?.cwd : undefined
          const showCwd = Boolean(entry.cwd && entry.cwd !== prevCwd)
          const failed =
            entry.status === 'failed' ||
            entry.status === 'refused' ||
            (entry.exitCode !== undefined && entry.exitCode !== 0)
          return (
            <li key={entry.id} className="px-3 py-2">
              {showCwd && (
                <div className="mb-0.5 text-xs text-ink-faint">{entry.cwd}</div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 break-all text-ink">
                  <span aria-hidden className="select-none text-ink-faint">
                    ${' '}
                  </span>
                  {entry.command}
                </span>
                {entry.isRetry && (
                  <span className="rounded bg-raised px-1.5 py-0.5 font-sans text-xs text-ink-muted">
                    Retry #{entry.attempt}
                  </span>
                )}
                {entry.status === 'running' && (
                  <span className="inline-flex items-center gap-1 font-sans text-xs text-ink-muted">
                    <Icon.ToolRunning className="size-3" aria-hidden />
                    Running
                  </span>
                )}
                {failed && (
                  <span className="inline-flex items-center gap-1 rounded bg-error-container px-1.5 py-0.5 font-sans text-xs font-medium text-error-ink">
                    <Icon.Reject className="size-3" aria-hidden />
                    {entry.exitCode !== undefined
                      ? `Exit ${entry.exitCode}`
                      : entry.status === 'refused'
                        ? 'Refused'
                        : 'Failed'}
                  </span>
                )}
                {multipleSessions && binding && (
                  <button
                    type="button"
                    onClick={(event) =>
                      openBinding(binding, event.currentTarget)
                    }
                    className="rounded px-1.5 py-0.5 font-sans text-xs text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    Open in workbench
                  </button>
                )}
              </div>
              {entry.output && (
                <pre className="mt-1.5 max-h-48 overflow-x-auto whitespace-pre-wrap break-words text-ink-muted">
                  {entry.output}
                </pre>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function operationCategory(item: TurnActivityItem): string {
  if (item.kind === 'web') return 'web'
  if (item.kind === 'file' || item.kind === 'resource') return 'documents'
  if (item.kind === 'code' || item.kind === 'app_check') return 'development'
  return callCategory(item.toolName)
}

function operationIcon(item: TurnActivityItem): ReactNode {
  if (item.kind === 'approval') {
    if (item.approval?.outcome === 'approved')
      return <Icon.Approved className="size-3.5 text-ink-muted" aria-hidden />
    if (item.approval?.outcome === 'declined')
      return <Icon.Reject className="size-3.5 text-error-ink" aria-hidden />
    return <Icon.Approval className="size-3.5 text-ink-muted" aria-hidden />
  }
  if (item.status === 'running')
    return <Icon.ToolRunning className="size-3.5 text-ink-muted" aria-hidden />
  return (
    getToolCategoryIcon(operationCategory(item), {
      showBackground: false,
      size: 14,
      width: 14,
      height: 14,
    }) ?? <Icon.ToolDone className="size-3.5 text-ink-muted" aria-hidden />
  )
}

const ActivityOperationRow: FC<{
  item: TurnActivityItem
  label: string
  output?: string
}> = ({ item, label, output }) => {
  const detailText = output ?? item.output ?? item.error
  const failed = item.status === 'failed' || item.status === 'refused'
  const header = (
    <span className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2 gap-y-0.5 text-xs">
      <span className="my-px shrink-0">{operationIcon(item)}</span>
      <span className="min-w-0 break-words font-medium text-ink">{label}</span>
      {item.subtitle && item.subtitle !== label && (
        <span className="min-w-0 truncate text-ink-faint">{item.subtitle}</span>
      )}
      {item.isRetry && (
        <span className="rounded bg-raised px-1.5 py-0.5 text-xs text-ink-muted">
          Retry #{item.attempt}
        </span>
      )}
      {item.status === 'running' && (
        <span className="text-xs text-ink-muted">Running</span>
      )}
      {failed && (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-error-ink">
          <Icon.Reject className="size-3" aria-hidden />
          {item.status === 'refused' ? 'Declined' : 'Failed'}
        </span>
      )}
    </span>
  )
  if (!detailText) {
    return (
      <li
        data-slot="activity-operation-row"
        className="flex items-start gap-2 py-1"
      >
        {header}
      </li>
    )
  }
  return (
    <li data-slot="activity-operation-row" className="py-1">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-start gap-2 rounded-sm outline-none hover:bg-hover/60 focus-visible:outline-2 focus-visible:outline-focus">
          {header}
          <Icon.ChevronDown
            className="my-0.5 size-3 shrink-0 text-ink-faint transition-transform duration-150 group-open:rotate-180"
            aria-hidden
          />
        </summary>
        <div className="mt-1.5 ps-5">
          <ToolOutput text={detailText} />
        </div>
      </details>
    </li>
  )
}

/**
 * Unified collapsible Activity area for one assistant turn:
 * - Collapsed: concise human headline, active execution duration (excluding
 *   permission wait), `Show activity` / `Hide activity` toggle, and factual
 *   1-sentence summary.
 * - Expanded: one continuous terminal transcript with "Open in workbench",
 *   chronological structured operations (including settled approval receipts
 *   and App checks), reasoning summaries, and a `Details` instrumentation
 *   section showing execution accounting metrics, limits, and lazy model
 *   request captures.
 */
export const Activity: FC<{
  /** Whose line this is. A specialist's run in a delegation panel has no name to sit by. */
  speaker?: string | undefined
  /** Whether the message grouped any reasoning or tool work. */
  work?: ReactNode
}> = ({ speaker, work }) => {
  const running = useAuiState((s) => s.message.status?.type === 'running')
  const reconnecting = useAuiState(
    (s) =>
      (
        s.message.metadata.custom as
          { theoremReconnecting?: unknown } | undefined
      )?.theoremReconnecting === true,
  )
  const runId = useAuiState((s) => {
    const id = (
      s.message.metadata.custom as { theoremRunId?: unknown } | undefined
    )?.theoremRunId
    return typeof id === 'string' ? id : undefined
  })
  const projectId = useShell((s) => s.projectId)
  const threadId = useShell((s) => s.chatThreadId)
  const content = useAuiState((s) => s.message.content)
  const calls = useMemo(() => hostCalls(content, running), [content, running])
  const projection = useMemo(
    () =>
      projectTurnActivity({
        parts: content as readonly TurnActivityInputPart[],
        running,
        runId,
        threadId,
        projectId,
      }),
    [content, running, runId, threadId, projectId],
  )
  const facts = useMemo(() => runFacts(content), [content])
  const appChecksById = useMemo(() => {
    const map = new Map<string, { label: string; output?: string }>()
    for (const part of content) {
      if (part.type !== 'data' || part.name !== 'theorem-client_operation')
        continue
      const check = appCheckSummary(part.data, running)
      if (!check) continue
      const call = object(part.data)
      const id =
        str((part as { id?: unknown }).id) ?? str(call.requestRef) ?? ''
      const output = [
        appCheckEvidence(part.data),
        check.reason,
        appCheckProblems(part.data),
      ]
        .filter(Boolean)
        .join('\n')
      if (id) map.set(id, { label: check.words, output: output || undefined })
    }
    return map
  }, [content, running])

  const awaiting =
    projection.pendingApprovals.length > 0 ||
    calls.some(({ state }) => state === 'awaiting')
  const calling = calls.findLast(
    ({ name, state }) => state === 'running' && !isKitCall(name),
  )
  const labels = useMemo(() => progressLabels(content), [content])
  const progress = useMemo(() => {
    const last = content.findLast(
      (part) => part.type === 'data' && part.name === 'theorem-progress',
    )
    return last?.type === 'data' ? object(last.data) : {}
  }, [content])
  const status = str(progress.status)
  const outcome = useAuiState((s) =>
    s.message.status?.type === 'complete'
      ? 'Done'
      : s.message.status?.type === 'incomplete'
        ? s.message.status.reason === 'cancelled'
          ? 'Stopped'
          : 'Did not finish'
        : undefined,
  )
  const seconds = useAuiState(waitedSeconds)
  const [open, setOpen] = useState(false)

  // Non-command structured items (excluding program wrappers that already group child operations).
  const structuredItems = useMemo(
    () =>
      projection.items.filter(
        (item) =>
          item.kind !== 'command' &&
          !(item.kind === 'program' && (item.childIds?.length ?? 0) > 0),
      ),
    [projection.items],
  )
  const hasStructuredContent =
    projection.transcript.length > 0 ||
    structuredItems.length > 0 ||
    projection.reasoningSummaries.length > 0 ||
    labels.length > 1
  const [detailsOpen, setDetailsOpen] = useState(false)
  const effectiveDetailsOpen =
    detailsOpen || (!hasStructuredContent && Boolean(runId))

  // Keep Theo's folded-tool markers for tool calls and host calls while collapsed.
  const folded = useAuiState((s) =>
    s.message.parts
      .flatMap((part, index) => {
        if (part.type === 'tool-call' && !isStandaloneToolCall(part)) {
          return [
            [
              part.toolCallId,
              part.toolName,
              toolState(part.status, part.isError) ?? '',
            ].join('\t'),
          ]
        }
        if (part.type === 'data' && part.name === 'theorem-host_call') {
          const call = object(part.data)
          const name = str(call.name)
          if (!name || ARTIFACT_TOOLS.has(name)) return []
          const id =
            str(call.partId) ??
            str(call.hostCallId) ??
            str((part as { id?: unknown }).id) ??
            `${name}-${index}`
          return [[id, name, str(call.state) ?? ''].join('\t')]
        }
        return []
      })
      .join('\n'),
  )

  const steps = labels.length > 1
  const hasTurnWork =
    projection.items.length > 0 ||
    projection.settledApprovals.length > 0 ||
    projection.reasoningSummaries.length > 0
  const openable = hasTurnWork || steps || Boolean(work) || Boolean(runId)
  const displaySeconds =
    projection.activeDurationSeconds > 0
      ? projection.activeDurationSeconds
      : seconds

  const notes: ReactNode[] = []
  if (running) {
    const liveLabel = reconnecting
      ? 'Connection interrupted; reconnecting'
      : awaiting
        ? 'Waiting for your approval'
        : ((LIVE_STATUSES.has(status ?? '')
            ? str(progress.label)
            : undefined) ??
          (calling ? callWords(calling.name, 'running') : undefined) ??
          (hasTurnWork ? projection.headline : 'Thinking'))
    const doing = (
      <ThinkingIndicator
        label={liveLabel}
        orb={reconnecting || awaiting ? 'breathing' : 'working'}
      />
    )
    notes.push(
      openable ? (
        <CollapsibleTrigger
          nativeButton={false}
          render={doing}
          className={ACTIVITY_CONTROL}
        />
      ) : (
        doing
      ),
    )
    if (projection.activeDurationSeconds > 0) {
      notes.push(
        <span className="tabular-nums">
          {spokenSeconds(projection.activeDurationSeconds)}
        </span>,
      )
    }
  } else if (labels.length > 0 || hasTurnWork || work || runId) {
    const result =
      outcome ??
      (DONE_STATUSES.has(status ?? 'complete') ? 'Done' : 'Did not finish')
    if (result !== 'Done') {
      notes.push(result)
    } else if (hasTurnWork && projection.headline !== 'Done') {
      notes.push(
        <span className="font-medium text-ink">{projection.headline}</span>,
      )
    }
    if (displaySeconds) {
      notes.push(
        <span className="tabular-nums">{spokenSeconds(displaySeconds)}</span>,
      )
    }
    if (openable) {
      notes.push(
        <CollapsibleTrigger className={ACTIVITY_CONTROL}>
          <span>{open ? 'Hide activity' : 'Show activity'}</span>
          <Icon.ChevronDown
            className={cn(
              'size-3.5 transition-transform duration-150',
              open && 'rotate-180',
            )}
            aria-hidden
          />
        </CollapsibleTrigger>,
      )
    }
  }

  if (!speaker && notes.length === 0) return null

  const showSummaryLine =
    !running &&
    (projection.items.length > 0 || projection.settledApprovals.length > 0)

  const metrics = projection.metrics
  const operationsNote =
    metrics.discoveryOperations > 0
      ? ` (${metrics.discoveryOperations} ${metrics.discoveryOperations === 1 ? 'lookup' : 'lookups'})`
      : ''

  return (
    <Collapsible
      data-slot="activity"
      // Theo points here for a tool call or command that is folded away inside.
      data-face-holder=""
      className="mb-1.5"
      open={open}
      onOpenChange={setOpen}
    >
      {!open && folded !== '' && (
        // Closed, the calls are not drawn: these stand for them by name.
        <span hidden>
          {folded.split('\n').map((call) => {
            const [id = '', name = '', state] = call.split('\t')
            return (
              <span
                key={id}
                {...thingProps('tool', id, { label: humanize(name), state })}
              />
            )
          })}
        </span>
      )}
      <div className="flex min-h-6 flex-wrap items-center gap-x-2">
        {speaker && (
          <span
            data-appearance-recipe="ui.section"
            {...appearancePair('primary', 'assistant-reading')}
            className="text-ink"
          >
            {speaker}
          </span>
        )}
        {notes.length > 0 && (
          <span
            data-slot="activity-line"
            data-appearance-recipe="metadata"
            {...appearancePair('secondary', 'assistant-reading')}
            className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-ink-muted"
          >
            {notes.map((note, index) => (
              <Fragment key={index}>
                {(speaker || index > 0) && (
                  <span aria-hidden className="text-ink-faint">
                    ·
                  </span>
                )}
                {note}
              </Fragment>
            ))}
          </span>
        )}
      </div>
      {showSummaryLine && (
        <p
          data-slot="activity-summary"
          className="mt-0.5 text-xs text-ink-muted"
        >
          {projection.summary}
        </p>
      )}
      {openable && (
        <CollapsiblePanel>
          {/* Room for the sheet's shadow inside the panel's clip. */}
          <div className="px-2 pt-2 pb-3">
            <div
              data-slot="activity-details"
              className="surface-paper-subtle flex flex-col gap-3 rounded-xl px-3 py-2.5 text-sm"
            >
              {projection.transcript.length > 0 && (
                <ContinuousTerminalTranscript
                  entries={projection.transcript}
                  runId={runId}
                  threadId={threadId}
                  projectId={projectId}
                />
              )}
              {structuredItems.length > 0 && (
                <ol
                  data-slot="activity-operations"
                  className="divide-y divide-separator/60"
                >
                  {structuredItems.map((item) => {
                    const appCheck = appChecksById.get(item.id)
                    const label =
                      appCheck?.label ??
                      (CALLS[item.toolName]
                        ? callWords(
                            item.toolName,
                            item.status === 'running'
                              ? 'running'
                              : item.status === 'failed' ||
                                  item.status === 'refused'
                                ? 'failed'
                                : 'done',
                          )
                        : item.title)
                    return (
                      <ActivityOperationRow
                        key={item.id}
                        item={item}
                        label={label}
                        output={appCheck?.output}
                      />
                    )
                  })}
                </ol>
              )}
              {projection.reasoningSummaries.length > 0 && (
                <div className="flex flex-col gap-1">
                  {projection.reasoningSummaries.map((text, index) => (
                    <ReasoningRoot
                      key={index}
                      defaultOpen={false}
                      variant="ghost"
                      className="mb-0"
                    >
                      <ReasoningTrigger active={running} />
                      <ReasoningContent>
                        <ReasoningText>
                          <p className="whitespace-pre-wrap">{text}</p>
                        </ReasoningText>
                      </ReasoningContent>
                    </ReasoningRoot>
                  ))}
                </div>
              )}
              {steps && (
                <ol className="ms-5 list-decimal py-1 leading-6 text-ink-muted">
                  {labels.map((label, index) => (
                    <li key={index}>{label}</li>
                  ))}
                </ol>
              )}
              {(hasTurnWork || Boolean(facts.limits) || Boolean(runId)) && (
                <details
                  data-slot="activity-instrumentation"
                  open={effectiveDetailsOpen}
                  onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
                  className="group/details border-t border-separator pt-2"
                >
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-sm py-2 text-xs font-medium text-ink-muted outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-focus sm:min-h-7 sm:py-1">
                    <Icon.ChevronDown
                      className="size-3 shrink-0 -rotate-90 text-ink-faint transition-transform duration-150 group-open/details:rotate-0"
                      aria-hidden
                    />
                    Details
                  </summary>
                  <div className="mt-2 flex flex-col gap-3">
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
                      <div>
                        <dt className="text-ink-faint">Model requests</dt>
                        <dd className="font-medium text-ink tabular-nums">
                          {metrics.modelRequests > 0
                            ? metrics.modelRequests
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-faint">Logical actions</dt>
                        <dd className="font-medium text-ink tabular-nums">
                          {metrics.logicalActions}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-faint">Operations</dt>
                        <dd className="font-medium text-ink tabular-nums">
                          {metrics.underlyingOperations}
                          {operationsNote}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-faint">Retries</dt>
                        <dd className="font-medium text-ink tabular-nums">
                          {metrics.retries}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-faint">Execution time</dt>
                        <dd className="font-medium text-ink tabular-nums">
                          {formatDurationMs(metrics.executionMs)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-faint">Awaiting permission</dt>
                        <dd
                          className={cn(
                            'font-medium tabular-nums',
                            metrics.permissionWaitMs > 0
                              ? 'text-ink'
                              : 'text-ink-muted',
                          )}
                        >
                          {formatDurationMs(metrics.permissionWaitMs)}
                        </dd>
                      </div>
                    </dl>
                    {facts.limits && (
                      <LimitsPanel
                        limits={facts.limits}
                        timing={facts.timing}
                        firstRenderAtMs={firstRenderedAt(runId)}
                      />
                    )}
                    {open && effectiveDetailsOpen && runId && (
                      <ModelRequests runId={runId} />
                    )}
                  </div>
                </details>
              )}
            </div>
          </div>
        </CollapsiblePanel>
      )}
    </Collapsible>
  )
}

/* ------------------------------------------------------------- other parts */

const ReasoningSummaryPart: DataMessagePartComponent = ({ data }) => {
  const text = str(object(data).text)
  const running = useAuiState((s) => s.message.status?.type === 'running')
  if (!text) return null
  return (
    <ReasoningRoot streaming={running} variant="ghost" className="mb-1">
      <ReasoningTrigger active={running} />
      <ReasoningContent>
        <ReasoningText>
          <p className="whitespace-pre-wrap">{text}</p>
        </ReasoningText>
      </ReasoningContent>
    </ReasoningRoot>
  )
}

/**
 * Citations draw nothing in the part flow: the message's sources are drawn
 * once after its parts (CitationSources in the thread) — full link previews
 * where metadata resolved, one Sources hyperlink row with a dropdown for
 * the rest. The part renderer stays registered so the data part is claimed.
 */
const CitationPart: DataMessagePartComponent = () => null

const ErrorPart: DataMessagePartComponent = ({ data }) => {
  const part = object(data)
  return (
    <div
      role="alert"
      className="my-3 max-w-md rounded-lg bg-error-container px-4 py-3 text-sm text-error-ink"
    >
      <p className="font-medium">{describeRunFailure(part)}</p>
    </div>
  )
}

/** Upload states worth a word; a ready attachment needs none. */
const ATTACHMENT_STATES: Partial<Record<string, string>> = {
  pending: 'uploading',
  uploading: 'uploading',
  failed: 'failed',
  refused: 'refused',
}

const AttachmentPart: DataMessagePartComponent = ({ data }) => {
  const part = object(data)
  const uploadId = str(part.uploadId)
  if (uploadId && !ATTACHMENT_STATES[str(part.state) ?? 'ready'])
    return (
      <StoredAttachment
        uploadId={uploadId}
        name={str(part.name) ?? 'Attachment'}
        mediaType={str(part.mediaType)}
      />
    )
  return (
    <span className="me-1.5 mt-2 inline-flex items-center gap-1.5 rounded-md border border-separator bg-raised px-2 py-1 text-xs text-ink-muted">
      <Icon.Attachment className="size-3" />
      {str(part.name) ?? 'Attachment'}
      {ATTACHMENT_STATES[str(part.state) ?? 'ready'] &&
        ` · ${ATTACHMENT_STATES[str(part.state) ?? 'ready']}`}
    </span>
  )
}

/** Where a run did not take what the person sent while it worked. */
const INPUT_REFUSALS: Record<string, string> = {
  run_ended: 'the run ended first',
  run_cancelled: 'the run was stopped',
  run_input_unsupported: 'this run takes no input',
  answer_final: 'its answer was already final',
  report_captured: 'its answer was already final',
}

/**
 * Words that reached the run from someone other than the person, such as a
 * GitHub comment. The box names the writer and shows their words as plain
 * text, so nothing in them can pass for the app or for the person.
 */
const OutsideInput: FC<{
  origin: unknown
  text: string
  status: string | undefined
  note: string | undefined
}> = ({ origin, text, status, note }) => {
  const { from, github, item, url } = outsideSource(origin)
  return (
    <div
      data-slot="theorem-outside-input"
      data-status={status}
      className="my-2 overflow-hidden rounded-md border border-separator px-3 py-2 text-sm"
    >
      <p className="mb-1 break-words text-xs text-ink-muted">
        {github ? 'GitHub comment' : 'Message from outside'}
        {from && (
          <>
            {github ? ' by “' : ', signed “'}
            <bdi className="font-medium text-ink">{quoteSafeName(from)}</bdi>
            {'”'}
          </>
        )}
        {item && (
          <>
            {' on '}
            {url ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-xs underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                <bdi>{item}</bdi>
              </a>
            ) : (
              <bdi>{item}</bdi>
            )}
          </>
        )}
      </p>
      <ChatCollapsibleMessage
        text={text}
        side="incoming"
        showMoreLabel="Show more"
        showLessLabel="Show less"
        renderText={(shown) => (
          <p
            dir="auto"
            className={`overflow-hidden whitespace-pre-wrap break-words ${status === 'delivered' ? 'text-ink' : 'text-ink-muted'}`}
          >
            {shown}
          </p>
        )}
      />
      {note && <p className="mt-1 text-xs text-ink-faint">{note}</p>}
    </div>
  )
}

/**
 * What was sent while the run worked, drawn where the run took it in; dim with
 * its state until it did. Only a part without an origin is the person's own.
 */
const UserInputPart: DataMessagePartComponent = ({ data }) => {
  const part = object(data)
  const text = str(part.text)
  if (!text) return null
  const status = str(part.status)
  const reason = str(part.reason)
  const note =
    status === 'delivered'
      ? undefined
      : status === 'not_delivered'
        ? `not delivered${reason && INPUT_REFUSALS[reason] ? `: ${INPUT_REFUSALS[reason]}` : ''}`
        : 'queued for its next step'
  if (part.origin !== undefined && part.origin !== null)
    return (
      <OutsideInput
        origin={part.origin}
        text={text}
        status={status}
        note={note}
      />
    )
  return (
    <div
      data-slot="theorem-user-input"
      data-status={status}
      className={`my-2 border-s-2 border-separator ps-3 text-sm ${status === 'delivered' ? 'text-ink' : 'text-ink-muted'}`}
    >
      <UserMarkdown text={text} />
      {note && <span className="ms-2 text-xs text-ink-faint">· {note}</span>}
    </div>
  )
}

/* --------------------------------------------------------------------- scenes */

/** A reply's interactive scene (scene-part.tsx), drawn above its text. */
const ScenePart: DataMessagePartComponent = ({ data }) => {
  const scene = readScene(data)
  if (!scene) return <PartNotice name={SCENE_PART} />
  return <SceneInReply scene={scene} />
}

/** Inspector-only or figure-only parts: retained inert, never drawn in the transcript. */
const Inert: DataMessagePartComponent = () => null

/** Placeholder for a part this client cannot draw; the part's name stays in the DOM for debugging. */
const PartNotice: FC<{ name: string }> = ({ name }) => (
  <p
    data-part={name}
    className="my-2 inline-flex items-center gap-1.5 rounded-md border border-dashed border-separator px-2 py-1 text-xs text-ink-faint"
  >
    This content can't be shown here.
  </p>
)

// New runtime metadata is not a failed piece of user content. Keep its name
// inspectable without adding a bubble to every streaming reply. Known content
// renderers still use PartNotice for malformed payloads and render failures.
const FallbackPart: DataMessagePartComponent = ({ name }) => (
  <span hidden data-part={name} />
)

/** Keeps a part that throws inside its own slot instead of unmounting the chat. */
function guarded(
  name: string,
  Render: DataMessagePartComponent,
): DataMessagePartComponent {
  const errorComponent = () => <PartNotice name={name} />
  return (props) => (
    <CatchBoundary
      getResetKey={() => props.data}
      errorComponent={errorComponent}
    >
      <Render {...props} />
    </CatchBoundary>
  )
}

/** The answer's message carries which review it answered, so its card can reopen it. */
const ReviewAnswerPart: DataMessagePartComponent = ({ data }) => {
  const reviewId = str(object(data).reviewId)
  return reviewId ? <ReviewAnswerCard reviewId={reviewId} /> : null
}

const RENDERERS = (
  [
    [ARTIFACT_PART, ArtifactPart],
    [MIXED_ARTIFACT_PART, MixedArtifactPart],
    ['theorem-program_run', ProgramRunPart],
    [SCENE_PART, ScenePart],
    ['theorem-review_answer', ReviewAnswerPart],
    ['theorem-reasoning_summary', ReasoningSummaryPart],
    ['theorem-citation', CitationPart],
    ['theorem-error', ErrorPart],
    ['theorem-attachment', AttachmentPart],
    ['theorem-host_call', HostCallPart],
    ['theorem-user_input', UserInputPart],
    // A run's completion: why it stopped, and the way back up when a limit stopped it.
    ['theorem-completion', CompletionFooter],
    // The saved records a reply was given, each at its saved revision, and what was held back.
    ['theorem-context_manifest', ContextManifestPart],
    ['theorem-tool_progress', ToolProgressPart],
    ['theorem-skill_load', SkillLoadPart],
    // A change the assistant proposes to a saved record: nothing is saved until the person approves.
    ['theorem-record_change_proposal', RecordChangeProposalPart],
    ['theorem-record_change_outcome', RecordChangeOutcomePart],
    ...DELEGATION_RENDERERS,
  ] satisfies Array<[string, DataMessagePartComponent]>
)
  .map(([name, render]): [string, DataMessagePartComponent] => [
    name,
    guarded(name, render),
  ])
  .concat([
    // The run's steps are drawn once per message by Activity.
    ['theorem-progress', Inert],
    ['theorem-usage', Inert],
    ['theorem-expression', Inert],
    ['theorem-expression_refused', Inert],
    // The page's client operations: a check of an App shows as a chip.
    // A ui.present tree is model-supplied; a render failure stays in its slot.
    [
      'theorem-client_operation',
      guarded('theorem-client_operation', ClientOperationPart),
    ],
    // A TypeScript program the agent wrote is shown as one, closed, with its
    // source inside. What it did shows up as its calls and their artifacts.
    ['theorem-program', ProgramPart],
    // Response style, frameworks, and suggestions are available in the
    // reply's More menu rather than the transcript.
    ['theorem-response_style', Inert],
    // A message's settled blocks are drawn in place of its text parts.
    [RESPONSE_BLOCKS_PART, Inert],
  ])

function DataRenderer({
  name,
  render,
}: {
  name: string
  render: DataMessagePartComponent
}) {
  useAssistantDataUI({ name, render })
  return null
}

const progressRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

function ToolProgressPart({ data }: { data: unknown }) {
  const payload = progressRecord(data)
  const streaming = payload.streaming === true
  const toolName = str(payload.toolName) ?? 'write_app'
  const title = str(payload.title)
  const bytes =
    typeof payload.bytesStreamed === 'number' ? payload.bytesStreamed : 0
  const modules: Array<Record<string, unknown>> = Array.isArray(payload.modules)
    ? payload.modules
        .map((entry: unknown) => progressRecord(entry))
        .filter((entry) => typeof entry.path === 'string')
    : []
  const verb = toolName === 'patch_app' ? 'Updating' : 'Building'
  const label = title ? `${verb} ${title}` : `${verb} interactive artifact`
  const readyCount = modules.filter((m) => m.status === 'ready').length
  if (!streaming && modules.length === 0) return null
  return (
    <div
      data-part="theorem-tool-progress"
      data-streaming={streaming ? 'true' : 'false'}
      className="my-1 flex flex-wrap items-center gap-2 rounded-md border border-separator/70 bg-surface-muted/40 px-2.5 py-1.5 text-xs text-ink-muted"
    >
      {streaming && (
        <progress
          aria-label={label}
          className="h-1.5 w-16 overflow-hidden rounded-full accent-current motion-reduce:animate-none"
        />
      )}
      <span className="font-medium text-ink">
        {streaming ? `${label}…` : `${title ?? 'Artifact'} source received`}
      </span>
      {modules.length > 0 && (
        <span className="tabular-nums text-ink-muted">
          {readyCount}/{modules.length} modules
          {modules.length <= 4
            ? ` (${modules.map((m) => String(m.path)).join(', ')})`
            : ''}
        </span>
      )}
      {bytes > 0 && (
        <span className="tabular-nums text-ink-muted">
          {(bytes / 1024).toFixed(1)} KB
        </span>
      )}
    </div>
  )
}

/** Mount once inside the runtime provider. */
export function TheoremPartRenderers() {
  const aui = useAui()
  useEffect(() => aui.dataRenderers.setFallbackDataUI(FallbackPart), [aui])
  return (
    <>
      {RENDERERS.map(([name, render]) => (
        <DataRenderer key={name} name={name} render={render} />
      ))}
    </>
  )
}
