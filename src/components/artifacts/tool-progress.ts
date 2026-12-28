// SOURCING: hand-roll — a reader for Theorem's `tool_progress` part and the
// state of the call it reports, read from the message that carries it; no
// library models either.
//
// A `tool_progress` part says how far the model has got with the source of a
// `write_app` or `patch_app` call: one part per call, replaced as it grows.
// Its source is never run: `sourcePreview` is text. "complete" means only that
// the arguments finished streaming, never that the app was accepted, so what
// became of a call is read from what follows it in the message.
//
// Engines send two shapes. The older one has no `status`, call id, line count,
// colour, stack or preview, ends with `streaming: false`, and can reuse a
// `partId` for a later call. Only a draft naming its call can report a
// refusal. For older drafts a matching revision can establish a save, but
// even a lone call may belong to an earlier attempt.
import { useState } from 'react'
import { publicationKinds, readArtifact } from './artifact-model'
import type { TheoremArtifact } from './artifact-model'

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
 * - settled: a new revision followed, or a result in a run still going.
 * - refused: the call failed.
 * - interrupted: it ended before it finished.
 * - unsaved: the source was sent, the reply ended, and no revision came of it.
 *   Nothing says why, so nothing says it was refused.
 * - unmatched: no safe outcome or App name to show.
 * - unknown: the page lost the run before it ended; it may still save.
 *
 * The end of the run decides that a call is over: a part may say it is still
 * streaming long after someone stopped the reply.
 */
export type ProgressState =
  | 'writing'
  | 'checking'
  | 'settled'
  | 'refused'
  | 'interrupted'
  | 'unsaved'
  | 'unmatched'
  | 'unknown'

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

/**
 * A colour the draft may be painted with: a literal, never a reference or a
 * function that loads, and opaque, so that it covers what is under it.
 */
const COLOR =
  /^(#[0-9a-f]{3}|#[0-9a-f]{6}|(rgb|hsl|oklch|oklab)\([0-9a-z.%\s+-]{1,60}\)|(rgb|hsl)\([^,()/]{1,20},[^,()/]{1,20},[^,()/]{1,20}\))$/i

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
 * A missing `status` is "running": whether that means writing is then
 * `streaming` and whether the run is live.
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
      // An older engine lists a removed file; a newer one leaves it out.
      .filter((one) => text(one.path) && one.status !== 'deleted')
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
  /** The model's own id for a call, which is what a progress part names. */
  providerCallId?: string
  toolName?: string
  result?: unknown
  isError?: boolean
}

const callIdentity = (part: ContentPart) =>
  part.providerCallId ?? part.toolCallId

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

/** Calls, by id, that had ended while a part was still being written: not that part's. */
export type StaleCalls = ReadonlyMap<string, ReadonlySet<string>>

const NO_CALLS: StaleCalls = new Map()

const finished = (content: ReadonlyArray<ContentPart>, toolName: string) =>
  content.flatMap((part) =>
    part.type === 'tool-call' &&
    (part.toolName === toolName ||
      part.toolName === 'codemode' ||
      part.toolName === 'run_code') &&
    part.result !== undefined &&
    part.toolCallId
      ? [part.toolCallId]
      : [],
  )

/**
 * A part that names no call can be used again: an engine that reuses one
 * `partId` across steps sends a later call in the place of a finished one.
 * While a part is being written, every call that has ended is an earlier one.
 */
export function recordStale(
  before: StaleCalls,
  content: ReadonlyArray<ContentPart>,
): StaleCalls {
  let next: Map<string, ReadonlySet<string>> | undefined
  for (const { progress } of progressParts(content)) {
    if (!progress.streaming || progress.callId) continue
    const ids = finished(content, progress.toolName)
    const had = before.get(progress.partId)
    if (ids.length === (had?.size ?? 0) && ids.every((id) => had?.has(id)))
      continue
    next ??= new Map(before)
    next.set(progress.partId, new Set(ids))
  }
  return next ?? before
}

/** recordStale, remembered for as long as `scope` is the message on screen. */
export function useStaleCalls(
  scope: string | undefined,
  content: ReadonlyArray<ContentPart> | undefined,
): StaleCalls {
  const [memory, setMemory] = useState({ scope, stale: NO_CALLS })
  const before = memory.scope === scope ? memory.stale : NO_CALLS
  const stale = content ? recordStale(before, content) : before
  if (memory.scope !== scope || memory.stale !== stale)
    setMemory({ scope, stale })
  return stale
}

/** A provider id can be reused once the next step starts. A draft
 * produced by a script must not claim a later direct call with that id. */
function directCalls(content: ReadonlyArray<ContentPart>) {
  const owners = new Map<number, number>()
  const pending = new Map<string, number[]>()
  let step = 0
  for (const [at, part] of content.entries()) {
    const draft = progressOf(part)
    if (draft) {
      if (draft.step > step) {
        pending.clear()
        step = draft.step
      }
      if (!draft.callId || draft.step < step) continue
      const key = draft.toolName + ':' + draft.callId
      const queue = pending.get(key) ?? []
      queue.push(at)
      pending.set(key, queue)
    } else if (part.type === 'tool-call') {
      const id = callIdentity(part)
      if (!id) continue
      if (part.toolName !== 'write_app' && part.toolName !== 'patch_app') {
        // A script can produce several drafts under its own id. Its result
        // says nothing about which Apps were saved. Only revisions can.
        pending.delete('write_app:' + id)
        pending.delete('patch_app:' + id)
        continue
      }
      const owner = pending.get(part.toolName + ':' + id)?.shift()
      if (owner !== undefined) owners.set(at, owner)
    }
  }
  return owners
}

function callOf(owners: ReturnType<typeof directCalls>, index: number) {
  for (const [at, owner] of owners) if (owner === index) return at
  return undefined
}

const appKinds = new Set<string>(
  Object.values(publicationKinds).map(([kind]) => kind),
)

// Older stored App parts may omit the kind. A known different artifact
// (for example, a graph) is not evidence of an App save.
function appRevision(part: ContentPart) {
  if (part.type !== 'data' || part.name !== 'theorem-artifact') return
  const artifact = readArtifact(part.data)
  return artifact &&
    (appKinds.has(artifact.kind) || artifact.kind === 'unknown')
    ? artifact
    : undefined
}

/** Whether the message holds a revision of the App in `documentId`. */
const named = (
  content: ReadonlyArray<ContentPart>,
  documentId: string | undefined,
) =>
  documentId !== undefined &&
  content.some((part) => appRevision(part)?.documentId === documentId)

/** Several scripts can patch one document. Match its script before its title.
 * A single script can also write several Apps, distinguished by title. */
function revisionOwner(
  candidates: ReturnType<typeof progressParts>,
  artifact: TheoremArtifact,
  call: ContentPart | undefined,
) {
  const docs = candidates.filter(
    ({ progress: p }) => p.documentId && p.documentId === artifact.documentId,
  )
  if (docs.length === 1) return docs[0]?.index
  const id =
    call && call.toolName !== 'write_app' && call.toolName !== 'patch_app'
      ? callIdentity(call)
      : undefined
  // Separate scripts may patch the same document without changing its title.
  if (id && docs.length > 1) {
    const own = docs.filter(({ progress }) => progress.callId === id)
    if (own.length === 1) return own[0]?.index
  }
  const eligible = docs.length ? docs : candidates
  const titles = eligible.filter(
    ({ progress: p }) => p.title === artifact.title,
  )
  if (titles.length === 1) return titles[0]?.index
  if (!call && eligible.length === 1 && eligible[0]?.progress.callId)
    return eligible[0].index
  if (!id) return
  const matching = (titles.length ? titles : eligible).filter(
    ({ progress: p }) =>
      p.callId === id || (!p.callId && p.status !== 'incomplete'),
  )
  if (
    matching.length === 1 &&
    (matching[0]?.progress.callId || eligible.some((d) => d.progress.callId))
  )
    return matching[0]?.index
}

/** A possible save is enough to withhold an unsaved notice. Only a
 * revision with an identifiable owner can establish a save. */
function revisionEvidence(
  content: ReadonlyArray<ContentPart>,
  index: number,
  owners: ReturnType<typeof directCalls>,
  own: number | undefined,
) {
  const drafts = progressParts(content)
  const answered = new Set<number>()
  for (const [at, draft] of owners) {
    if (content[at]?.result !== undefined || content[at]?.isError)
      answered.add(draft)
  }
  let possible = false
  let lastCall: number | undefined
  for (const [at, part] of content.entries()) {
    if (part.type === 'tool-call') lastCall = at
    if (at <= (own ?? index)) continue
    const artifact = appRevision(part)
    if (!artifact) continue
    const owner = lastCall === undefined ? undefined : owners.get(lastCall)
    if (owner !== undefined) {
      if (owner === index) return 'saved'
      continue
    }
    const call = lastCall === undefined ? undefined : content[lastCall]
    const direct =
      call?.toolName === 'write_app' || call?.toolName === 'patch_app'
    const before = drafts.filter((d) => d.index < at)
    const step = Math.max(0, ...before.map((d) => d.progress.step))
    const single = before.filter((d) => !d.progress.callId).length === 1
    const candidates = before.filter(({ progress: p, index: i }) => {
      if (answered.has(i) || (p.callId && p.step !== step)) return false
      if (
        p.documentId &&
        artifact.documentId &&
        p.documentId !== artifact.documentId
      )
        return false
      if (!direct) return true
      return (
        i < lastCall! &&
        p.toolName === call.toolName &&
        p.status !== 'incomplete' &&
        (!p.streaming || single)
      )
    })
    if (!candidates.some((d) => d.index === index)) continue
    const match = revisionOwner(candidates, artifact, call)
    if (match === index) return 'saved'
    if (match === undefined) possible = true
  }
  return possible ? 'possible' : 'none'
}

/** An older engine's part can report a second call: its calls outnumber it. */
const reused = (
  content: ReadonlyArray<ContentPart>,
  progress: ToolProgress,
  earlier: ReadonlySet<string> | undefined,
) =>
  !progress.callId &&
  (Boolean(earlier?.size) ||
    content.filter(
      (part) =>
        part.type === 'tool-call' && part.toolName === progress.toolName,
    ).length >
      progressParts(content).filter(
        (one) => one.progress.toolName === progress.toolName,
      ).length)

const saidSaved = (result: unknown): unknown =>
  typeof result === 'object' && result !== null
    ? (result as { saved?: unknown }).saved
    : undefined

const saved = (result: unknown) => saidSaved(result) === true

export const appCallFailed = (call: { isError?: boolean; result?: unknown }) =>
  call.isError === true || saidSaved(call.result) === false

/**
 * `live` is whether the message's run is still going. `lost` is whether the
 * page stopped hearing from it before it said how it ended.
 */
export function progressState(
  content: ReadonlyArray<ContentPart>,
  progress: ToolProgress,
  index: number,
  live: boolean,
  stale: StaleCalls = NO_CALLS,
  lost = false,
): ProgressState {
  const earlier = progress.callId ? undefined : stale.get(progress.partId)
  const owners = directCalls(content)
  const own = callOf(owners, index)
  const call = own === undefined ? undefined : content[own]
  // A patch that did not pass keeps the last good revision, and says so.
  if (call && appCallFailed(call)) return 'refused'
  const evidence = revisionEvidence(content, index, owners, own)
  const produced = evidence === 'saved'
  // The run is over: an App that followed the call was saved, whatever the part
  // still says, since its last snapshot can be lost.
  if (
    !live &&
    produced &&
    (progress.callId || progress.status !== 'incomplete') &&
    !reused(content, progress, earlier)
  )
    return 'settled'
  if (progress.status === 'incomplete') return 'interrupted'
  // A revision already in the message when this part was still being written
  // belongs to an earlier call.
  if (!progress.streaming && (call || !earlier?.size) && produced)
    return 'settled'
  if (call?.result !== undefined && live) return 'settled'
  if (live) return progress.streaming ? 'writing' : 'checking'
  // A repeat of a call already saved is answered without showing its App again,
  // so the call's own word, with that App in the reply, is what says so.
  if (saved(call?.result) && named(content, progress.documentId))
    return 'settled'
  if (lost) return 'unknown'
  if (evidence === 'possible' && !progress.streaming) return 'unmatched'
  if (
    !progress.callId &&
    !call &&
    !progress.streaming &&
    content.some(appRevision)
  )
    return 'unmatched'
  if (call?.result !== undefined) return 'unsaved'
  return progress.streaming ? 'interrupted' : 'unsaved'
}

/** Whether this page stopped hearing from a run that never said how it ended. */
export function lostContact(message: {
  status?: { type: string }
  metadata?: { custom?: unknown }
}): boolean {
  const custom = message.metadata?.custom as
    { theoremReconnecting?: unknown } | undefined
  return (
    message.status?.type === 'incomplete' &&
    custom?.theoremReconnecting === true
  )
}

/**
 * Where in a message a later step than a failed call's begins. Steps are
 * numbered from 1 and each step's source arrives after the calls of the one
 * before it have run. An older engine numbers none: then only a draft that
 * began after the failed call is known to be a later attempt, since the drafts
 * of one step all arrive before any of its calls run.
 */
function retriedFrom(
  content: ReadonlyArray<ContentPart>,
  progress: ToolProgress,
  index: number,
): number | undefined {
  const parts = progressParts(content)
  if (progress.step > 0)
    return parts.find(
      (later) => later.index > index && later.progress.step > progress.step,
    )?.index
  const ran = callOf(directCalls(content), index)
  if (ran === undefined) return undefined
  return parts.find((later) => later.index > ran)?.index
}

/**
 * Whether a later step made good on a failed call: an App of the same document,
 * or for a write that names none, of the same title, came of it. Another call
 * of the same step is not a second attempt at this one.
 */
export function superseded(
  content: ReadonlyArray<ContentPart>,
  failed: { progress: ToolProgress; index: number },
): boolean {
  const { progress, index } = failed
  const from = retriedFrom(content, progress, index)
  if (from === undefined) return false
  return content.slice(from + 1).some((part) => {
    const artifact = appRevision(part)
    if (!artifact) return false
    if (progress.documentId) return artifact.documentId === progress.documentId
    return (
      progress.toolName === 'write_app' && artifact.title === progress.title
    )
  })
}

/**
 * Whether another revision of its App arrived after the call a part reports:
 * then its failing does not mean the App is as that call found it.
 */
export function revisedAfter(
  content: ReadonlyArray<ContentPart>,
  progress: ToolProgress,
): boolean {
  const at = progressParts(content).findLast(
    (one) => one.progress.partId === progress.partId,
  )?.index
  return at !== undefined && named(content.slice(at + 1), progress.documentId)
}

const open = (state: ProgressState) =>
  state === 'writing' || state === 'checking'

export type Draft = { progress: ToolProgress; state: ProgressState }

/** The newest of `parts` still open, else the newest. */
function newest(
  content: ReadonlyArray<ContentPart>,
  parts: ReadonlyArray<{ progress: ToolProgress; index: number }>,
  live: boolean,
  stale: StaleCalls | undefined,
  lost: boolean,
): Draft | undefined {
  const drafts = parts.map(({ progress, index }) => ({
    progress,
    state: progressState(content, progress, index, live, stale, lost),
  }))
  return drafts.findLast((one) => open(one.state)) ?? drafts.at(-1)
}

/**
 * The one call whose draft may be shown: of the latest step that writes an App,
 * the newest still open, else the newest. One at a time, whatever a step holds.
 */
export function currentWrite(
  content: ReadonlyArray<ContentPart>,
  live: boolean,
  stale?: StaleCalls,
  lost = false,
): Draft | undefined {
  const writes = progressParts(content).filter(
    (one) => one.progress.toolName === 'write_app',
  )
  if (writes.length === 0) return undefined
  // An older engine names no step: all of its writes are in step 0.
  const step = Math.max(...writes.map((one) => one.progress.step))
  return newest(
    content,
    writes.filter((one) => one.progress.step === step),
    live,
    stale,
    lost,
  )
}

/**
 * The call that changes the App in `documentId`: a patch (which may not name its
 * document), or a write that names that document.
 */
export function currentUpdate(
  content: ReadonlyArray<ContentPart>,
  documentId: string,
  live: boolean,
  stale?: StaleCalls,
  lost = false,
): Draft | undefined {
  return newest(
    content,
    progressParts(content).filter(({ progress }) =>
      progress.documentId
        ? progress.documentId === documentId
        : progress.toolName === 'patch_app',
    ),
    live,
    stale,
    lost,
  )
}

export const byteCount = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`
