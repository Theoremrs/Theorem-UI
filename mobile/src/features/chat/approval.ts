// SOURCING: none. Reads the tool_approval snapshot @theoremharness/sdk keeps on a tool-call part (artifact.theoremApproval), as the web card does (Theorem-UI src/components/chat/theorem-parts.tsx readApproval)
import {
  visibleText,
  visibleTextSegments,
  withoutWrapPoints,
  type VisibleTextPart,
} from '../../../../src/lib/theorem/visible-text'

export type ApprovalOption = { optionId: string; name: string; kind: string }

/** Milliseconds the full request stays drawn on an active screen before Allow unlocks. */
export const ALLOW_SETTLE_MS = 500

/** Inline preview bounds for arguments before asking the person to open the rest. */
export const ARGS_PREVIEW_LINES = 8
export const ARGS_PREVIEW_CHARS = 600

/** Extra safety margin when bounding raw input before spelling out the collapsed preview. */
const RAW_PREVIEW_BUDGET = ARGS_PREVIEW_CHARS + 64

/** Only explicit refusal kinds bypass the expansion and settle gate; unknown future kinds fail closed. */
const REJECT_KINDS = new Set(['reject_once', 'reject_always'])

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

/**
 * The choices to offer: the request's own options, or allow/deny when it names none.
 * `grants` gates every option not known to be a refusal (fail-closed for future kinds),
 * while `primary` keeps primary button styling on explicit allow options only.
 */
export function choicesOf(
  approval: Approval,
): Array<{ id: string; label: string; choice: Choice; grants: boolean; primary: boolean }> {
  if (!approval.options.length)
    return [
      { id: 'allow', label: 'Allow once', choice: { decision: 'allow' }, grants: true, primary: true },
      { id: 'deny', label: 'Deny', choice: { decision: 'deny' }, grants: false, primary: false },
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
      grants: !REJECT_KINDS.has(option.kind),
      primary: option.kind.startsWith('allow'),
    }))
}

export type ArgsPresentation = {
  /** True when the arguments exceed the inline preview and must be opened before allowing. */
  truncated: boolean
  /** Plain preview shown while collapsed (capped at 8 lines and 600 drawn characters). */
  preview: string
  totalLines: number
  shownLines: number
  /** Plain-language summary of what is hidden while collapsed, or undefined when shown in full. */
  hiddenNote: string | undefined
}

const COMBINING_OR_EXTEND_RE = /^[\p{M}\p{Emoji_Modifier}\u200C\uFE0E\uFE0F\u20E3\u{E0020}-\u{E007F}]/u
const REGIONAL_INDICATOR_RE = /^\p{Regional_Indicator}/u
const LETTER_RE = /^\p{L}/u
const EMOJI_NEXT_RE = /^[\p{Extended_Pictographic}\p{Emoji}]/u

function stepCodePoint(text: string, index: number): number {
  const cp = text.codePointAt(index)
  if (cp === undefined) return index
  return index + (cp > 0xffff ? 2 : 1)
}

function prevCodePointStart(text: string, index: number): number {
  if (index <= 0) return -1
  const prev = index - 1
  if (
    prev > 0 &&
    text.charCodeAt(prev) >= 0xdc00 &&
    text.charCodeAt(prev) <= 0xdfff &&
    text.charCodeAt(prev - 1) >= 0xd800 &&
    text.charCodeAt(prev - 1) <= 0xdbff
  ) {
    return prev - 1
  }
  return prev
}

function isCoalescedUnseenCodePoint(cp: number): boolean {
  return visibleText(String.fromCodePoint(cp)).startsWith('⟨')
}

function coalescedMarkLength(cp: number, count: number): number {
  const hexLen = Math.max(4, cp.toString(16).length)
  // ⟨U+XXXX ×N⟩
  return 3 + hexLen + 2 + String(count).length + 1
}

/**
 * Fallback cluster iteration for runtimes without `Intl.Segmenter` (such as Hermes):
 * keeps combining marks, ZWNJ, variation selectors, keycaps, skin-tone modifiers,
 * tag sequences, regional-indicator flag pairs, and ZWJ emoji chains intact so a
 * preview cut never splits an emoji or Arabic joining sequence.
 */
function* eachSafeCluster(text: string): IterableIterator<string> {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const entry of segmenter.segment(text)) {
      yield entry.segment
    }
    return
  }

  let i = 0
  while (i < text.length) {
    const start = i
    let end = stepCodePoint(text, i)

    // Regional indicator flag pairs (e.g. 🇺🇸).
    if (REGIONAL_INDICATOR_RE.test(text.slice(start, end)) && end < text.length) {
      const nextEnd = stepCodePoint(text, end)
      if (REGIONAL_INDICATOR_RE.test(text.slice(end, nextEnd))) {
        end = nextEnd
      }
    }

    // Consume trailing combining marks, ZWNJ, variation selectors, modifiers, keycap, tags, and ZWJ joins.
    while (end < text.length) {
      const nextEnd = stepCodePoint(text, end)
      const ch = text.slice(end, nextEnd)
      if (COMBINING_OR_EXTEND_RE.test(ch)) {
        end = nextEnd
        continue
      }
      if (ch === '\u200D' && nextEnd < text.length) {
        end = stepCodePoint(text, nextEnd)
        continue
      }
      break
    }

    yield text.slice(start, end)
    i = end
  }
}

/**
 * Finds a raw prefix of `headRaw` guaranteed to cover `ARGS_PREVIEW_CHARS` drawn
 * characters (plus a safety margin) without scanning a whole megabyte of
 * alternating characters, while only coalescing runs of characters that
 * `visibleText` actually spells out and coalesces so ordinary repeated non-ASCII
 * text is never falsely truncated.
 */
function boundedHeadSlice(headRaw: string): { text: string; sliced: boolean } {
  let i = 0
  let units = 0
  while (i < headRaw.length && units < RAW_PREVIEW_BUDGET) {
    const cp = headRaw.codePointAt(i)!
    const step = cp > 0xffff ? 2 : 1
    // Coalesce consecutive identical unseen characters using their real rendered
    // mark length; ordinary visible non-ASCII characters count their exact length.
    if (
      (cp < 0x20 || cp >= 0x7f) &&
      i + step < headRaw.length &&
      headRaw.codePointAt(i + step) === cp &&
      isCoalescedUnseenCodePoint(cp)
    ) {
      let runEnd = i + step
      let count = 1
      while (runEnd < headRaw.length && headRaw.codePointAt(runEnd) === cp) {
        runEnd += step
        count += 1
      }
      i = runEnd
      units += coalescedMarkLength(cp, count)
      continue
    }
    i += step
    units += step
  }

  if (i >= headRaw.length) return { text: headRaw, sliced: false }

  // If the budget ended directly after a joiner (ZWJ/ZWNJ), include the joined
  // character so visibleTextSegments never invents a dangling joiner mark.
  const prevStart = prevCodePointStart(headRaw, i)
  if (prevStart >= 0) {
    const prevCp = headRaw.codePointAt(prevStart)
    if ((prevCp === 0x200d || prevCp === 0x200c) && i < headRaw.length) {
      i = stepCodePoint(headRaw, i)
    }
  }

  // If the budget ended inside a regional-indicator flag pair, include its mate.
  if (i < headRaw.length) {
    let riCount = 0
    let back = i
    while (back > 0) {
      const start = prevCodePointStart(headRaw, back)
      if (start < 0 || !REGIONAL_INDICATOR_RE.test(headRaw.slice(start, back))) break
      riCount += 1
      back = start
    }
    if (riCount % 2 === 1) {
      const nextEnd = stepCodePoint(headRaw, i)
      if (REGIONAL_INDICATOR_RE.test(headRaw.slice(i, nextEnd))) {
        i = nextEnd
      }
    }
  }

  // Do not cut inside a combining/modifier/ZWNJ/ZWJ sequence at the slice boundary.
  // Only extend ZWNJ across letters and ZWJ across emoji so alternating hidden
  // characters (e.g. U+200B/U+200C) stop right at the bounded prefix.
  while (i < headRaw.length) {
    const nextEnd = stepCodePoint(headRaw, i)
    const ch = headRaw.slice(i, nextEnd)
    if (ch === '\u200C') {
      const beforeStart = prevCodePointStart(headRaw, i)
      const afterEnd = stepCodePoint(headRaw, nextEnd)
      if (
        beforeStart >= 0 &&
        nextEnd < headRaw.length &&
        LETTER_RE.test(headRaw.slice(beforeStart, i)) &&
        LETTER_RE.test(headRaw.slice(nextEnd, afterEnd))
      ) {
        i = afterEnd
        continue
      }
      break
    }
    if (COMBINING_OR_EXTEND_RE.test(ch)) {
      i = nextEnd
      continue
    }
    if (ch === '\u200D' && nextEnd < headRaw.length) {
      const afterEnd = stepCodePoint(headRaw, nextEnd)
      if (EMOJI_NEXT_RE.test(headRaw.slice(nextEnd, afterEnd))) {
        i = afterEnd
        continue
      }
      break
    }
    break
  }

  return { text: headRaw.slice(0, i), sliced: i < headRaw.length }
}

/**
 * Trims already spelled-out `VisibleTextPart[]` to at most `maxChars` drawn
 * characters: never splits a `⟨U+XXXX⟩` mark and never cuts inside an emoji or
 * combining cluster.
 */
function trimSpelledParts(
  parts: readonly VisibleTextPart[],
  maxChars: number,
): { text: string; cut: boolean } {
  let out = ''
  let drawn = 0

  for (const part of parts) {
    if (part.kind === 'code') {
      if (drawn > 0 && drawn + part.text.length > maxChars) {
        return { text: out, cut: true }
      }
      out += part.text
      drawn += part.text.length
      continue
    }

    if (drawn + part.text.length <= maxChars) {
      out += part.text
      drawn += part.text.length
      continue
    }

    for (const cluster of eachSafeCluster(part.text)) {
      if (drawn > 0 && drawn + cluster.length > maxChars) {
        return { text: out, cut: true }
      }
      if (drawn === 0 && cluster.length > maxChars) {
        return { text: out, cut: true }
      }
      out += cluster
      drawn += cluster.length
    }
  }

  return { text: out, cut: false }
}

function countLinesAndHeadEnd(text: string, maxLines: number): { totalLines: number; headEnd: number } {
  let totalLines = 1
  let headEnd = text.length
  let pos = 0
  while (true) {
    const nl = text.indexOf('\n', pos)
    if (nl === -1) break
    if (totalLines === maxLines) headEnd = nl
    totalLines += 1
    pos = nl + 1
  }
  return { totalLines, headEnd }
}

/**
 * Prepares tool arguments for the phone approval card: spells out hidden and
 * direction-changing characters, keeps short arguments inline in full, and
 * marks longer ones with an explicit count so nothing is silently cut off.
 * Full `visibleTextBlocks` are computed lazily by the card only when opened.
 */
export function argsPresentation(argsText: string): ArgsPresentation {
  if (!argsText) {
    return { truncated: false, preview: '', totalLines: 0, shownLines: 0, hiddenNote: undefined }
  }
  const { totalLines, headEnd } = countLinesAndHeadEnd(argsText, ARGS_PREVIEW_LINES)
  const headRaw = headEnd < argsText.length ? argsText.slice(0, headEnd) : argsText
  const bounded = boundedHeadSlice(headRaw)
  const spelledParts = visibleTextSegments(bounded.text)
  const trimmed = trimSpelledParts(spelledParts, ARGS_PREVIEW_CHARS)
  const truncated = totalLines > ARGS_PREVIEW_LINES || bounded.sliced || trimmed.cut

  if (!truncated) {
    return {
      truncated: false,
      preview: trimmed.text,
      totalLines,
      shownLines: totalLines,
      hiddenNote: undefined,
    }
  }

  let shownLines = 1
  for (let i = 0; i < trimmed.text.length; i += 1) {
    if (trimmed.text.charCodeAt(i) === 10) shownLines += 1
  }
  const hiddenLines = Math.max(0, totalLines - shownLines)
  const hiddenNote =
    hiddenLines > 0
      ? `Showing ${shownLines} of ${totalLines} lines (${hiddenLines} more hidden). Show all before allowing.`
      : 'Showing only the start of long arguments. Show all before allowing.'
  return {
    truncated: true,
    preview: `${trimmed.text}…`,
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

/** Plain-language VoiceOver/TalkBack hint explaining why a granting button is disabled. */
export function disabledGrantHint({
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
}): string | undefined {
  if (!waiting || sending) return undefined
  if (truncated && !expanded) return 'Show the full arguments first to enable this choice.'
  if (!settled) return 'Wait a moment before allowing so the request can settle.'
  return undefined
}
