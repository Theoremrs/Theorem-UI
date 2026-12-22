// SOURCING: hand-roll — a reader for Theorem's `tool_progress` part and the
// state of the call it reports, read from the message that carries it; no
// library models either.
//
// A `tool_progress` part says how far the model has got with the source of a
// `write_app` or `patch_app` call: one part per call, replaced as it grows.
// Its source is never run: `sourcePreview` is text. "complete" means only that
// the arguments finished streaming, never that the app was accepted, so what
// became of a call is read from what follows it in the message.
import { readArtifact } from './artifact-model'

export type ProgressModule = {
  path: string
  status: 'streaming' | 'ready'
  bytes: number
  lines: number
}

export type ToolProgress = {
  partId: string
  toolName: 'write_app' | 'patch_app'
  status: 'running' | 'complete' | 'incomplete'
  streaming: boolean
  step: number
  callId?: string
  title?: string
  documentId?: string
  backgroundColor?: string
  stageTone?: 'dark' | 'light'
  stack?: string
  bytes: number
  lines: number
  modules: ReadonlyArray<ProgressModule>
  milestones: ReadonlyArray<string>
  sourcePreview?: string
}

/**
 * What became of a call, as far as its message shows.
 * - writing: the source is still arriving.
 * - checking: the source arrived; nothing says yet what came of it.
 * - settled: a result or a new revision followed.
 * - refused: the call failed.
 * - interrupted: it ended before it finished.
 */
export type ProgressState =
  | 'writing'
  | 'checking'
  | 'settled'
  | 'refused'
  | 'interrupted'

export const TOOL_PROGRESS_PART = 'theorem-tool_progress'

const PREVIEW_LINES = 28
const PREVIEW_CHARS = 1800
const MAX_LISTED = 24

type Json = Record<string, unknown>

const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

/** A colour the draft may be painted with: a literal, never a reference or a function that loads. */
const COLOR =
  /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab)\([0-9a-z.,%/\s+-]{1,60}\))$/i

/** The newest part of the source, held to the bounds the event states whatever arrives. */
function preview(value: unknown): string | undefined {
  const source = text(value)
  if (!source) return undefined
  return source
    .slice(-PREVIEW_CHARS)
    .split('\n')
    .slice(-PREVIEW_LINES)
    .join('\n')
}

/**
 * The part as a live run sends it, or as history stores it (under `payload`).
 * Anything that is not about writing or patching an App is not read.
 */
export function readToolProgress(data: unknown): ToolProgress | undefined {
  const outer = object(data)
  const part = text(outer.toolName) ? outer : object(outer.payload)
  const toolName = part.toolName
  if (toolName !== 'write_app' && toolName !== 'patch_app') return undefined
  const status =
    part.status === 'complete' || part.status === 'incomplete'
      ? part.status
      : 'running'
  const color = text(part.backgroundColor)?.trim()
  return {
    partId:
      text(part.partId) ??
      text(outer.partId) ??
      `${toolName}:${count(part.step)}:${count(part.callIndex)}`,
    toolName,
    status,
    streaming: status === 'running' && part.streaming !== false,
    step: count(part.step),
    callId: text(part.callId),
    title: text(part.title)?.trim().slice(0, 120) || undefined,
    documentId: text(part.documentId),
    backgroundColor: color && COLOR.test(color) ? color : undefined,
    stageTone:
      part.stageTone === 'dark' || part.stageTone === 'light'
        ? part.stageTone
        : undefined,
    stack: text(part.stack),
    bytes: count(part.bytesStreamed),
    lines: count(part.linesStreamed),
    modules: (Array.isArray(part.modules) ? part.modules : [])
      .map(object)
      .filter((one) => text(one.path))
      .slice(0, MAX_LISTED)
      .map((one) => ({
        path: one.path as string,
        status: one.status === 'ready' ? 'ready' : 'streaming',
        bytes: count(one.bytes),
        lines: count(one.lines),
      })),
    milestones: [
      ...new Set(
        (Array.isArray(part.milestones) ? part.milestones : []).filter(
          (one): one is string => typeof one === 'string' && one.length > 0,
        ),
      ),
    ].slice(-MAX_LISTED),
    sourcePreview: preview(part.sourcePreview),
  }
}

/** What this module reads of a message part. */
export type ContentPart = {
  type: string
  name?: string
  data?: unknown
  toolCallId?: string
  toolName?: string
  result?: unknown
  isError?: boolean
}

const progressOf = (part: ContentPart): ToolProgress | undefined =>
  part.type === 'data' && part.name === TOOL_PROGRESS_PART
    ? readToolProgress(part.data)
    : undefined

/** Every progress part of a message, with where it stands in it. */
export function progressParts(
  content: ReadonlyArray<ContentPart>,
): Array<{ progress: ToolProgress; index: number }> {
  return content.flatMap((part, index) => {
    const progress = progressOf(part)
    return progress ? [{ progress, index }] : []
  })
}

/**
 * The tool call a progress part reports: by id when it names one, else the
 * first call of its tool after it and before that tool's next progress part.
 */
function callOf(
  content: ReadonlyArray<ContentPart>,
  progress: ToolProgress,
  index: number,
): ContentPart | undefined {
  if (progress.callId)
    return content.find(
      (part) =>
        part.type === 'tool-call' && part.toolCallId === progress.callId,
    )
  for (const part of content.slice(index + 1)) {
    if (part.type === 'tool-call' && part.toolName === progress.toolName)
      return part
    if (progressOf(part)?.toolName === progress.toolName) return undefined
  }
  return undefined
}

/** Whether a revision of the App this part writes follows it. */
function revised(
  content: ReadonlyArray<ContentPart>,
  progress: ToolProgress,
  index: number,
): boolean {
  return content.slice(index + 1).some((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-artifact') return false
    const artifact = readArtifact(part.data)
    return Boolean(
      artifact &&
      (!progress.documentId || artifact.documentId === progress.documentId),
    )
  })
}

/** `live` is whether the message's run is still going. */
export function progressState(
  content: ReadonlyArray<ContentPart>,
  progress: ToolProgress,
  index: number,
  live: boolean,
): ProgressState {
  const call = callOf(content, progress, index)
  if (call?.isError) return 'refused'
  if (progress.status === 'incomplete') return 'interrupted'
  if (revised(content, progress, index)) return 'settled'
  if (call?.result !== undefined) return 'settled'
  if (!live) return 'interrupted'
  return progress.streaming ? 'writing' : 'checking'
}

const open = (state: ProgressState) =>
  state === 'writing' || state === 'checking'

export type Draft = { progress: ToolProgress; state: ProgressState }

/**
 * The one call whose draft may be shown: of the latest step that writes an App,
 * the newest still open, else the newest. One at a time, whatever a step holds.
 */
export function currentWrite(
  content: ReadonlyArray<ContentPart>,
  live: boolean,
): Draft | undefined {
  const writes = progressParts(content).filter(
    (one) => one.progress.toolName === 'write_app',
  )
  if (writes.length === 0) return undefined
  const step = Math.max(...writes.map((one) => one.progress.step))
  const latest = writes
    .filter((one) => one.progress.step === step)
    .map((one) => ({
      progress: one.progress,
      state: progressState(content, one.progress, one.index, live),
    }))
  return latest.findLast((one) => open(one.state)) ?? latest.at(-1)
}

/**
 * The newest call that changes the App in `documentId`: a patch (which may not
 * name its document), or a write that names that document.
 */
export function currentUpdate(
  content: ReadonlyArray<ContentPart>,
  documentId: string,
  live: boolean,
): Draft | undefined {
  const found = progressParts(content).findLast(({ progress }) =>
    progress.documentId
      ? progress.documentId === documentId
      : progress.toolName === 'patch_app',
  )
  return (
    found && {
      progress: found.progress,
      state: progressState(content, found.progress, found.index, live),
    }
  )
}

export const byteCount = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`
