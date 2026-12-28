// SOURCING: none. Reads the tool_approval snapshot @theoremharness/sdk keeps on a tool-call part (artifact.theoremApproval), as the web card does (Theorem-UI src/components/chat/theorem-parts.tsx readApproval)
import {
  eachGraphemeCluster,
  visibleText,
  visibleTextBlocks,
  withoutWrapPoints,
  type VisibleTextBlock,
} from '../../../../src/lib/theorem/visible-text'

export type ApprovalOption = { optionId: string; name: string; kind: string }

/** Milliseconds the full request stays drawn on an active screen before Allow unlocks. */
export const ALLOW_SETTLE_MS = 500

/** Inline preview bounds for arguments before asking the person to open the rest. */
export const ARGS_PREVIEW_LINES = 8
export const ARGS_PREVIEW_CHARS = 600

export type Approval = {
  approvalId: string
  toolCallId: string
  toolName: string
  summary: string
  risk: string
  /** The server's status for this request. */
  status: string
  approved: boolean | undefined
  /** The server's words for a request that failed, expired or was replaced. */
  reason: string | undefined
  options: ApprovalOption[]
}

type Json = Record<string, unknown>
const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

/** Statuses Theorem reads as still waiting on a person (assistant-ui.ts). */
const AWAITING = new Set(['requires_action', 'pending', 'open'])

export function readApproval(artifact: unknown): Approval | undefined {
  const part = object(object(artifact).theoremApproval)
  const approvalId = str(part.approvalId)
  const toolCallId = str(part.toolCallId)
  if (!approvalId || !toolCallId) return undefined
  const options = Array.isArray(part.options)
    ? part.options.map(object).flatMap((option) =>
        str(option.optionId) && str(option.kind)
          ? [
              {
                optionId: option.optionId as string,
                name: str(option.name) ?? (option.kind as string),
                kind: option.kind as string,
              },
            ]
          : [],
      )
    : []
  return {
    approvalId,
    toolCallId,
    toolName: str(part.toolName) ?? 'tool',
    summary: str(part.summary) ?? `Allow ${str(part.toolName) ?? 'this tool'} to run?`,
    risk: str(part.risk) ?? 'unknown',
    status: str(part.status) ?? 'pending',
    approved: typeof part.approved === 'boolean' ? part.approved : undefined,
    reason: str(part.reason),
    options,
  }
}

export const awaitsDecision = (approval: Approval) =>
  approval.approved === undefined && AWAITING.has(approval.status)

/** Summary text as shown on screen: drops only the server's own wrap points, then spells out hidden characters. */
export const displaySummary = (summary: string): string => visibleText(withoutWrapPoints(summary))

/** Any untrusted field with hidden and direction-changing characters spelled out. */
export const displayField = (text: string): string => visibleText(text)

/** The decision the run reported, in words. */
export function outcomeOf(approval: Approval): string {
  if (approval.approved === false) return 'Denied'
  // Before `approved`: an allowed action that was then refused did not succeed.
  if (approval.status === 'failed') return approval.reason ? visibleText(approval.reason) : 'Failed'
  if (approval.approved === true) return 'Allowed'
  return approval.reason ? visibleText(approval.reason) : 'Not answered'
}

/** How [`outcomeOf`] is coloured: only an approval that stood reads as success. */
export function toneOf(approval: Approval): 'neutral' | 'error' | 'success' {
  if (approval.approved === false) return 'neutral'
  if (approval.status === 'failed') return 'error'
  return approval.approved === true ? 'success' : 'neutral'
}

export type Choice = { optionId: string } | { decision: 'allow' | 'deny' }

/** The choices to offer: the request's own options, or allow/deny when it names none. */
export function choicesOf(
  approval: Approval,
): Array<{ id: string; label: string; choice: Choice; grants: boolean }> {
  if (!approval.options.length)
    return [
      { id: 'allow', label: 'Allow once', choice: { decision: 'allow' }, grants: true },
      { id: 'deny', label: 'Deny', choice: { decision: 'deny' }, grants: false },
    ]
  const order = ['allow_once', 'allow_always', 'reject_once', 'reject_always']
  // Kinds Theorem adds later keep their order after the known ones.
  const rank = (kind: string) => (order.includes(kind) ? order.indexOf(kind) : order.length)
  return [...approval.options]
    .sort((a, b) => rank(a.kind) - rank(b.kind))
    .map((option) => ({
      id: option.optionId,
      label: visibleText(option.name),
      choice: { optionId: option.optionId },
      grants: option.kind.startsWith('allow'),
    }))
}

export type ArgsPresentation = {
  /** True when the arguments exceed the inline preview and must be opened before allowing. */
  truncated: boolean
  /** Plain preview shown while collapsed (capped at 8 lines and 600 drawn characters). */
  preview: string
  /** Full visible-text blocks (split only at safe boundaries when > 16 KB). */
  blocks: VisibleTextBlock[]
  totalLines: number
  shownLines: number
  /** Plain-language summary of what is hidden while collapsed, or undefined when shown in full. */
  hiddenNote: string | undefined
}

function capDrawn(text: string, maxChars: number): { text: string; cut: boolean } {
  let out = ''
  let drawn = 0
  for (const cluster of eachGraphemeCluster(text)) {
    const step = visibleText(cluster).length
    if (drawn > 0 && drawn + step > maxChars) return { text: out, cut: true }
    if (step > maxChars) {
      let part = ''
      let partDrawn = 0
      for (const cp of cluster) {
        const next = part + cp
        const nextDrawn = visibleText(next).length
        if (partDrawn > 0 && nextDrawn > maxChars) break
        part = next
        partDrawn = nextDrawn
      }
      return { text: part, cut: true }
    }
    out += cluster
    drawn += step
  }
  return { text: out, cut: false }
}

/**
 * Prepares tool arguments for the phone approval card: spells out hidden and
 * direction-changing characters, keeps short arguments inline in full, and
 * marks longer ones with an explicit count so nothing is silently cut off.
 */
export function argsPresentation(argsText: string): ArgsPresentation {
  const blocks = visibleTextBlocks(argsText)
  if (!argsText) {
    return { truncated: false, preview: '', blocks, totalLines: 0, shownLines: 0, hiddenNote: undefined }
  }
  const lines = argsText.split('\n')
  const totalLines = lines.length
  const headRaw = lines.slice(0, ARGS_PREVIEW_LINES).join('\n')
  const capped = capDrawn(headRaw, ARGS_PREVIEW_CHARS)
  const truncated = totalLines > ARGS_PREVIEW_LINES || capped.cut
  if (!truncated) {
    return {
      truncated: false,
      preview: visibleText(argsText),
      blocks,
      totalLines,
      shownLines: totalLines,
      hiddenNote: undefined,
    }
  }
  const shownLines = capped.text.split('\n').length
  const hiddenLines = Math.max(0, totalLines - shownLines)
  const hiddenNote =
    hiddenLines > 0
      ? `Showing ${shownLines} of ${totalLines} lines (${hiddenLines} more hidden). Show all before allowing.`
      : 'Showing only the start of long arguments. Show all before allowing.'
  return {
    truncated: true,
    preview: `${visibleText(capped.text)}…`,
    blocks,
    totalLines,
    shownLines,
    hiddenNote,
  }
}

/** Changes whenever what the person is asked to approve changes. */
export function approvalFingerprint(approval: Approval, argsText: string): string {
  return JSON.stringify([
    approval.approvalId,
    approval.toolCallId,
    approval.summary,
    approval.toolName,
    approval.risk,
    argsText,
    approval.options.map((option) => [option.optionId, option.name, option.kind]),
  ])
}

/**
 * An Allow button stays off until the full text has been reachable on screen
 * and settled. Refusing always works immediately while waiting.
 */
export function canGrantChoice({
  waiting,
  truncated,
  expanded,
  settled,
  sending,
}: {
  waiting: boolean
  truncated: boolean
  expanded: boolean
  settled: boolean
  sending: boolean
}): boolean {
  return waiting && !sending && (!truncated || expanded) && settled
}
