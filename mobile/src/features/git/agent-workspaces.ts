// SOURCING: @theoremharness/sdk tools.call (POST /api/environment/v1/tools/agent_workspace/call, the native
// product route, not MCP), requireNativeSuccess / nativeEnvelopeOf; the owner is Theorem
// crates/api/src/agent_workspace_tools.rs over theorem-agent-workspace. Spec §5 permits a typed mobile
// adapter over this seam. Worktree screens follow pingdotgg/t3code @ f07f6bc7 (MIT) in purpose only.
//
// Exposed here: list, inspect, changes (reads) and provision (idempotent by label: asking again
// reaches the same checkout). Not exposed: capture, handoff, release. The owner reads `actor`
// from the arguments and its schema forbids passing one, so holder checks do not bind to the
// signed-in person; releasing or handing off from the phone waits for that owner fix.
import { nativeEnvelopeOf, nativePayload, requireNativeSuccess } from '@theoremharness/sdk'

export type AgentWorkspaceRecord = {
  workspaceId: string
  repoRoot: string
  path: string
  purpose: 'work' | 'review'
  label: string
  startRevision: string
  startCommit: string
  branch: string | null
  holder: string
  planId: string | null
  taskId: string | null
  status: string
  updatedAt: string
}

export type WorkspaceAnswer<T> = { kind: 'ok'; value: T } | { kind: 'refused'; code: string; message: string }

export type NativeCaller = (name: string, body: Record<string, unknown>) => Promise<unknown>

const str = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback)
const strOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

export function parseWorkspace(value: unknown): AgentWorkspaceRecord | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  if (typeof record.workspace_id !== 'string' || typeof record.path !== 'string') return undefined
  return {
    workspaceId: record.workspace_id,
    repoRoot: str(record.repo_root),
    path: record.path,
    purpose: record.purpose === 'review' ? 'review' : 'work',
    label: str(record.label),
    startRevision: str(record.start_revision),
    startCommit: str(record.start_commit),
    branch: strOrNull(record.branch),
    holder: str(record.holder),
    planId: strOrNull(record.plan_id),
    taskId: strOrNull(record.task_id),
    status: str(record.status),
    updatedAt: str(record.updated_at),
  }
}

/** One owner answer: success, a refusal in the envelope, or a refusal carried in band. */
export function readAnswer<T>(envelope: unknown, parse: (result: Record<string, unknown>) => T | undefined): WorkspaceAnswer<T> {
  let result: unknown
  try {
    result = requireNativeSuccess(envelope as Parameters<typeof requireNativeSuccess>[0])
  } catch {
    // The envelope's refusal, or one the owner carried in band ({error, message} with ok: true).
    const refusal = (envelope as { refusal?: { code?: unknown; message?: unknown } } | null)?.refusal
    const payload = nativePayload(envelope as Parameters<typeof nativePayload>[0]) as { error?: unknown; code?: unknown; message?: unknown } | null
    return {
      kind: 'refused',
      code: str(refusal?.code, str(payload?.error, str(payload?.code, 'refused'))),
      message: str(refusal?.message, str(payload?.message, 'The host refused this.')),
    }
  }
  const parsed = result !== null && typeof result === 'object' ? parse(result as Record<string, unknown>) : undefined
  if (parsed === undefined) return { kind: 'refused', code: 'unreadable', message: 'The host answered in a shape this version of Theorem cannot read.' }
  return { kind: 'ok', value: parsed }
}

async function call<T>(caller: NativeCaller, body: Record<string, unknown>, parse: (result: Record<string, unknown>) => T | undefined): Promise<WorkspaceAnswer<T>> {
  try {
    return readAnswer(await caller('agent_workspace', body), parse)
  } catch (error) {
    // A refusal arrives as its class's HTTP status; recover the envelope to read it.
    const envelope = nativeEnvelopeOf(error)
    if (envelope) return readAnswer(envelope, parse)
    throw error
  }
}

export function agentWorkspaces(caller: NativeCaller) {
  return {
    list: (planId?: string) =>
      call(caller, { action: 'list', ...(planId ? { plan_id: planId } : {}) }, (result) =>
        Array.isArray(result.workspaces) ? result.workspaces.flatMap((entry) => parseWorkspace(entry) ?? []) : undefined,
      ),
    inspect: (workspaceId: string) => call(caller, { action: 'inspect', workspace_id: workspaceId }, (result) => parseWorkspace(result.workspace)),
    changes: (workspaceId: string) => call(caller, { action: 'changes', workspace_id: workspaceId }, (result) => result),
    /** Idempotent by label within the repository: the same label returns the same checkout. */
    provision: (input: { repoRoot: string; label: string; startRevision?: string; branch?: string; purpose: 'work' | 'review' }) =>
      call(
        caller,
        {
          action: 'provision',
          repo_root: input.repoRoot,
          label: input.label,
          purpose: input.purpose,
          ...(input.startRevision ? { start_revision: input.startRevision } : {}),
          ...(input.branch ? { branch: input.branch } : {}),
        },
        (result) => parseWorkspace(result.workspace ?? result),
      ),
  }
}

/** Plain words for the owner's refusals. */
export function describeWorkspaceRefusal(answer: { code: string; message: string }): string {
  if (answer.code === 'mcp_read_only') return 'This Theorem node is read-only, so it cannot make or change checkouts.'
  if (/repo_root|not_admitted|outside/i.test(answer.code))
    return 'This Theorem node does not allow checkouts of that repository. Its operator admits repositories with THEOREM_WORKSPACE_REPO_ROOTS.'
  return answer.message
}
