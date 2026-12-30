// SOURCING: Base UI Popover (virtual anchor at the pointer), ui/button and ui/textarea, NoteExcerpt over react-markdown for the streamed answer, the CRM's RecordChangeProposalView for a change the answer proposes (its approval and stale-revision refusal are the proposal owner's), the CRM's findRecord to read a record's revision again before sending
//
// The right-click panel carried over from Theorem Web: context chips, the
// standard actions or a free-form prompt, the answer streaming in, and the
// result placed on the canvas as a note beside its sources. Opened from a
// page or a collection, the answer stays in its conversation.
import { Popover } from '@base-ui/react/popover'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import {
  referenceKey,
} from '@/components/chat/composer-references'
import type { ComposerReference } from '@/components/chat/composer-references'
import { findRecord } from '@/components/crm/api'
import { decodeProposalPart } from '@/components/crm/proposal'
import type { RecordProposal } from '@/components/crm/proposal'
import { RecordChangeProposalView } from '@/components/crm/record-change-proposal-part'
import { Icon } from '@/components/icons'
import { NoteExcerpt } from '@/components/notes/note-excerpt'
import { useNoteView } from '@/components/notes/note-view'
import { Button } from '@/components/ui/button'
import { useCdfPortalAttributes } from '@/components/ui/cdf-profile-scope'
import { Textarea } from '@/components/ui/textarea'
import { appearancePair } from '@/lib/appearance-policy'
import { askOnCanvas, CANVAS_ACTIONS } from '@/lib/theorem/canvas-agent'
import type {
  CanvasRunUpdate,
  CanvasSource,
  RecordSource,
} from '@/lib/theorem/canvas-agent'
import type { Theorem } from '@/lib/theorem/client'
import { describeError } from '@/lib/theorem/client'
import { importNote, noteKey, primeNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import {
  editSpace,
  spaceIdFor,
  spaceKey,
  userAuthorship,
} from '@/lib/theorem/spaces'
import type { Op } from '@/lib/theorem/spaces'
import { connectOp, placeCardOp } from '@/lib/theorem/canvas-ops'
import { useCanvasView } from './canvas-view'
import { settledSources, useComposer } from './composer-state'
import type { ComposerRequest } from './composer-state'

const RESULT_SIZE = { w: 380, h: 300 }
const RESULT_GAP = 80

type Parts = CanvasRunUpdate['parts']

type Run =
  | { phase: 'idle' }
  | { phase: 'running'; text: string; parts: Parts; threadId?: string }
  | {
      phase: 'placed'
      text: string
      parts: Parts
      threadId: string
      documentId: string
    }
  | { phase: 'answered'; text: string; parts: Parts; threadId: string }
  | {
      phase: 'failed'
      text: string
      parts: Parts
      threadId?: string
      error: string
    }

/** The record changes an answer proposes, each drawn with its own approval. */
function proposalsIn(parts: Parts): RecordProposal[] {
  return parts.flatMap((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-record_change_proposal')
      return []
    const proposal = decodeProposalPart(part.data)
    return proposal ? [proposal] : []
  })
}

/**
 * Why a request may not go as it was opened: a note edited or saved since
 * its text was chosen, or a record changed since it was right-clicked. The
 * person chooses again rather than asking about what is no longer there.
 */
async function staleReason(
  queryClient: ReturnType<typeof useQueryClient>,
  sources: readonly CanvasSource[],
  records: readonly RecordSource[],
) {
  for (const source of sources) {
    const note = queryClient.getQueryData<Note>(noteKey(source.documentId))
    if (note && note.revision.position !== source.revision.position)
      return `${source.title} changed after it was chosen. Choose it again.`
  }
  for (const record of records) {
    if (record.version === undefined && !record.observed) continue
    const now = await findRecord(record.objectTypeId, record.objectId).catch(
      () => undefined,
    )
    if (!now) return `${record.title} is no longer there.`
    const moved =
      record.version !== undefined
        ? now.version !== record.version
        : Object.entries(record.observed!).some(
            ([key, value]) =>
              JSON.stringify(now.values[key] ?? null) !==
              JSON.stringify(value ?? null),
          )
    if (moved)
      return `${record.title} changed after it was chosen. Choose it again.`
  }
  return undefined
}

/** Where the answer goes: right of the placed sources, else at the request point. */
function resultRect(
  space: Theorem.Space | undefined,
  request: ComposerRequest,
): Theorem.SpaceRect {
  const ids = new Set(request.sources.map((s) => s.placementId))
  const rects = (space?.placements ?? [])
    .filter((p) => ids.has(p.id))
    .map((p) => p.rect)
  if (!rects.length) {
    const at = request.at ?? { x: 0, y: 0 }
    return { ...at, ...RESULT_SIZE }
  }
  const right = Math.max(...rects.map((r) => r.x + r.w))
  const top = Math.min(...rects.map((r) => r.y))
  return { x: right + RESULT_GAP, y: top, ...RESULT_SIZE }
}

function resultMarkdown(
  answer: string,
  label: string,
  sources: readonly CanvasSource[],
  threadId: string,
) {
  const heading = /^#{1,6}\s/.test(answer.trimStart())
    ? ''
    : `# ${sources[0] ? `${label}: ${sources[0].title}` : label}\n\n`
  return `${heading}${answer.trim()}\n\n---\n\n[Open the conversation](/c/${threadId})\n`
}

const CHIP =
  'inline-flex max-w-full items-center gap-1 rounded-md bg-frame py-0.5 ps-1.5 pe-0.5 text-xs text-ink-muted'

function Chips({
  sources,
  records,
  references,
}: {
  sources: readonly CanvasSource[]
  records: readonly RecordSource[]
  references: readonly ComposerReference[]
}) {
  const removeSource = useComposer((s) => s.removeSource)
  const removeRecord = useComposer((s) => s.removeRecord)
  const removeReference = useComposer((s) => s.removeReference)
  if (!sources.length && !records.length && !references.length)
    return <p className="text-xs text-ink-faint">No context. Ask anything.</p>
  return (
    <div className="flex flex-wrap gap-1">
      {references.map((ref, index) => (
        <span
          key={referenceKey(ref)}
          className={CHIP}
          data-reference={referenceKey(ref)}
        >
          <Icon.Code className="size-3 shrink-0" />
          <span className="min-w-0 truncate font-mono">
            {ref.label ?? 'Selection'}
          </span>
          <button
            type="button"
            aria-label={`Remove ${ref.label ?? 'selection'}`}
            onClick={() => removeReference(index)}
            className="rounded p-0.5 hover:bg-hover hover:text-ink"
          >
            <Icon.Close className="size-3" />
          </button>
        </span>
      ))}
      {records.map((record, index) => (
        <span
          key={`${record.objectTypeId}/${record.objectId}`}
          className={CHIP}
          data-record={record.objectId}
        >
          <Icon.Table className="size-3 shrink-0" />
          <span className="min-w-0 truncate">{record.title}</span>
          <button
            type="button"
            aria-label={`Remove ${record.title}`}
            onClick={() => removeRecord(index)}
            className="rounded p-0.5 hover:bg-hover hover:text-ink"
          >
            <Icon.Close className="size-3" />
          </button>
        </span>
      ))}
      {sources.map((source, index) => (
        <span
          key={`${source.documentId}:${source.selection?.quote ?? 'all'}`}
          className={CHIP}
        >
          <Icon.Article className="size-3 shrink-0" />
          <span className="min-w-0 truncate">
            {source.selection ? `"${source.selection.quote}"` : source.title}
          </span>
          <button
            type="button"
            aria-label={`Remove ${source.title}`}
            onClick={() => removeSource(index)}
            className="rounded p-0.5 hover:bg-hover hover:text-ink"
          >
            <Icon.Close className="size-3" />
          </button>
        </span>
      ))}
    </div>
  )
}

function ComposerBody({
  request,
  projectId,
}: {
  request: ComposerRequest
  projectId: string
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const close = useComposer((s) => s.close)
  const prompt = useComposer((s) => s.draft)
  const setPrompt = useComposer((s) => s.setDraft)
  const [run, setRun] = useState<Run>({ phase: 'idle' })
  const abort = useRef<AbortController>(undefined)
  // A result lands on the canvas being looked at, nested or not.
  const crumb = useCanvasView((s) => s.trail.at(-1))
  const spaceId = crumb?.spaceId ?? spaceIdFor(projectId)

  // Closing the composer stops a run that is still streaming. The stop waits a
  // microtask, so StrictMode's mount, cleanup, mount in development does not
  // stop the run the menu item just started.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      queueMicrotask(() => {
        if (!mounted.current) abort.current?.abort()
      })
    }
  }, [])

  const records = request.records ?? []
  const references = request.references ?? []
  const place =
    request.place ??
    (request.at !== undefined || request.sources.some((s) => s.placementId))

  const start = async (text: string, label: string) => {
    const controller = new AbortController()
    abort.current = controller
    setRun({ phase: 'running', text: '', parts: [] })
    let threadId: string | undefined
    let answer = ''
    let parts: Parts = []
    try {
      // What was typed a moment ago is handed over first, so the note is asked about as it is now.
      const sources = await settledSources(queryClient, request.sources)
      const stale = await staleReason(queryClient, sources, records)
      if (stale) throw new Error(stale)
      for await (const update of askOnCanvas({
        projectId,
        spaceId,
        prompt: text,
        sources,
        records,
        references,
        signal: controller.signal,
      })) {
        threadId = update.threadId
        answer = update.text
        parts = update.parts
        if (update.failed) throw new Error('The Theorem run did not finish')
        setRun({ phase: 'running', text: answer, parts, threadId })
      }
      if (controller.signal.aborted || !threadId) {
        setRun({ phase: 'idle' })
        return
      }
      if (!place) {
        setRun({ phase: 'answered', text: answer, parts, threadId })
        return
      }
      const note = await importNote(
        resultMarkdown(answer, label, sources, threadId),
      )
      primeNote(queryClient, note)
      const record = queryClient.getQueryData<Theorem.SpaceRecord>(
        spaceKey(spaceId),
      )
      const placementId = `p:${crypto.randomUUID()}`
      const edits: Op[] = [
        placeCardOp({
          target: 'object',
          id: placementId,
          rect: resultRect(record?.space, request),
          authorship: userAuthorship,
          object: { kind: 'document', id: note.documentId },
        }),
        ...[...new Set(sources.map((s) => s.placementId))]
          .filter((id): id is string => !!id)
          .map((from) =>
            connectOp({
              id: `c:${crypto.randomUUID()}`,
              from,
              to: placementId,
              // The result sits right of its sources (resultRect).
              from_side: 'right',
              to_side: 'left',
              to_end: 'arrow',
            }),
          ),
      ]
      for (const edit of edits) editSpace(queryClient, spaceId, edit)
      setRun({
        phase: 'placed',
        text: answer,
        parts,
        threadId,
        documentId: note.documentId,
      })
    } catch (error) {
      if (controller.signal.aborted) return setRun({ phase: 'idle' })
      setRun({
        phase: 'failed',
        text: answer,
        parts,
        threadId,
        error: describeError(error),
      })
    }
  }

  // A menu item names its action; it runs once, as the body opens.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !request.start) return
    started.current = true
    const action = CANVAS_ACTIONS.find((a) => a.id === request.start)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a menu item's action starts the run once, as the body it opened mounts.
    if (action) void start(action.prompt, action.label)
    // `start` reads this request, which keys this body.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.start])

  const running = run.phase === 'running'
  const setBusy = useComposer((s) => s.setBusy)
  useEffect(() => setBusy(running), [running, setBusy])
  const submit = () => {
    const text = prompt.trim()
    if (text && !running) {
      setPrompt('')
      void start(text, 'Answer')
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <Chips
        sources={request.sources}
        records={records}
        references={references}
      />
      {run.phase === 'idle' && (
        <>
          <div className="flex flex-wrap gap-1">
            {CANVAS_ACTIONS.map((action) => (
              <Button
                key={action.id}
                variant="outline"
                size="xs"
                disabled={!request.sources.length && !records.length}
                onClick={() => void start(action.prompt, action.label)}
              >
                {action.label}
              </Button>
            ))}
          </div>
          <div className="flex items-end gap-1.5">
            <Textarea
              autoFocus
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  submit()
                }
              }}
              placeholder="Ask Theorem about this"
              className="max-h-40 min-h-9 bg-background text-sm"
            />
            <Button
              size="icon-sm"
              aria-label="Ask"
              disabled={!prompt.trim()}
              onClick={submit}
            >
              <Icon.Send />
            </Button>
          </div>
        </>
      )}
      {run.phase !== 'idle' && (
        <div className="flex flex-col gap-2">
          <div className="max-h-64 overflow-y-auto rounded-lg bg-background p-2.5">
            {run.text ? (
              <NoteExcerpt markdown={run.text} />
            ) : run.phase === 'running' ? (
              <p className="text-sm text-ink-faint shimmer">Thinking…</p>
            ) : null}
          </div>
          {proposalsIn(run.parts).map((proposal) => (
            <RecordChangeProposalView
              key={proposal.proposalId}
              snapshot={proposal}
            />
          ))}
          <div className="flex items-center gap-1.5">
            {running && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => abort.current?.abort()}
              >
                <Icon.Stop />
                Stop
              </Button>
            )}
            {run.phase === 'placed' && (
              <>
                <span className="me-auto text-xs text-ink-muted">
                  Added to the canvas
                </span>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    useNoteView.getState().open(run.documentId)
                    close()
                  }}
                >
                  Open note
                </Button>
              </>
            )}
            {run.phase === 'failed' && (
              <span className="me-auto text-xs text-error-ink">
                {run.error}
              </span>
            )}
            {run.threadId && run.phase !== 'running' && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  close()
                  void navigate({
                    to: '/c/$threadId',
                    params: { threadId: run.threadId! },
                  })
                }}
              >
                Conversation
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** Mounted once in the shell; opened by right-click on the canvas or a note. */
export function AgentComposer({ projectId }: { projectId: string }) {
  const request = useComposer((s) => s.request)
  const seq = useComposer((s) => s.seq)
  const close = useComposer((s) => s.close)
  const { dataAttributes, scopeStyle } = useCdfPortalAttributes()
  const anchor = request?.anchor
  return (
    <Popover.Root
      open={!!request}
      onOpenChange={(open) => {
        if (!open && !useComposer.getState().busy) close()
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={
            anchor && {
              getBoundingClientRect: () =>
                DOMRect.fromRect({
                  x: anchor.x,
                  y: anchor.y,
                  width: 0,
                  height: 0,
                }),
            }
          }
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50"
        >
          <Popover.Popup
            data-appearance-part="popover"
            data-appearance-recipe="ui.label"
            data-surface-role="popover"
            {...dataAttributes}
            {...appearancePair('primary', 'popover')}
            style={scopeStyle}
            className="w-[min(420px,calc(100vw-24px))] rounded-xl bg-popover p-3 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0"
          >
            <Popover.Title className="sr-only">Ask Theorem</Popover.Title>
            {request && (
              // A new request starts a fresh body, so its run state resets.
              <ComposerBody key={seq} request={request} projectId={projectId} />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
