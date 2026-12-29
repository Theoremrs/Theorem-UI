// SOURCING: React createPortal into the shell's workspace surface (the column a
// focused artifact takes), a native <progress> without a value and <details>
// for the source so far, ui/button; hand-roll — what of a message's progress
// parts holds the workspace, which no library models.
//
// The draft of an App the model is still writing, and what a running App's
// workspace says while a change to it is written. Both are derived from the
// newest message of the conversation on screen, so there is one draft at most,
// none outlives its run, and switching conversations or reloading leaves none
// behind. Nothing of the source runs: it is shown as text.
import { useAuiState } from '@assistant-ui/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useFollow } from '@/components/ide/follow'
import { Icon } from '@/components/icons'
import { useWorkspaceSurface } from '@/components/shell/workspace-surface'
import { Button } from '@/components/ui/button'
import { cn, humanize } from '@/lib/utils'
import { useArtifactRuntimes } from './artifact-runtime'
import { useArtifactView } from './artifact-view'
import { stageClearance } from './stage-clearance'
import {
  byteCount,
  currentUpdate,
  revisedAfter,
  currentWrite,
  lostContact,
  progressParts,
  useStaleCalls,
} from './tool-progress'
import type {
  ContentPart,
  Draft,
  StaleCalls,
  ToolProgress,
} from './tool-progress'

/** How long a settled draft waits for its runtime to take the workspace. */
export const HANDOVER_MS = 1200

const STACKS: Readonly<Record<string, string>> = {
  'procedural-3d': '3D scene',
  'scenery-2d': '2D scene',
  'compute-luma': 'GPU compute',
  canvas: 'Canvas',
  'html-app': 'App',
}

const UNTITLED = 'New interactive artifact'

/** The newest reply, what its run is called, and whether the run is still going. */
function useNewestReply() {
  const message = useAuiState((s) => {
    const last = s.thread.messages.at(-1)
    return last?.role === 'assistant' ? last : undefined
  })
  const custom = message?.metadata.custom as
    { theoremRunId?: unknown } | undefined
  return {
    content: message?.content as ReadonlyArray<ContentPart> | undefined,
    run:
      typeof custom?.theoremRunId === 'string'
        ? custom.theoremRunId
        : message?.id,
    // Waiting on an approval, the run is not over, but the person has something
    // to read in the conversation.
    lost: message ? lostContact(message) : false,
    live:
      message?.status.type === 'running' ||
      message?.status.type === 'requires-action',
    blocked: message?.status.type === 'requires-action',
  }
}

/** The draft's announcements: one per change of state or reported milestone, never per delta. */
function announcementOf(draft: Draft | undefined, showing: boolean) {
  if (!draft) return ''
  const title = draft.progress.title ?? UNTITLED
  const milestone = draft.progress.milestones.at(-1)
  switch (draft.state) {
    case 'writing':
      return `${title}: ${showing ? 'draft being written, not runnable yet' : 'being written'}.${milestone ? ` ${humanize(milestone)}.` : ''}`
    case 'checking':
      return `${title}: source received, not accepted yet.`
    case 'refused':
      return `${title}: not accepted.`
    case 'interrupted':
      return `${title}: stopped before it finished.`
    case 'unsaved':
      return `${title}: no ${draft.progress.toolName === 'patch_app' ? 'update' : 'app'} was saved from this draft.`
    case 'unknown':
      return `${title}: connection lost, outcome unknown.`
    case 'unmatched':
    case 'settled':
      return ''
  }
}

/**
 * Mounted once beside the runtime host. `conversationShown` is whether the
 * conversation is what the workspace shows now: a draft never covers another
 * mode or a project's home.
 */
export function ArtifactDraftStage({
  conversationShown,
}: {
  conversationShown: boolean
}) {
  const workspace = useWorkspaceSurface()
  const { content, run, live, lost, blocked } = useNewestReply()
  const stale = useStaleCalls(run, content)
  const draft = useMemo(
    () => (content ? currentWrite(content, live, stale, lost) : undefined),
    [content, live, stale, lost],
  )
  const progressed = useMemo(
    () => (content ? progressParts(content).length > 0 : false),
    [content],
  )
  // A part used again for a later call is another draft, which an earlier one
  // having been closed says nothing about.
  const key =
    draft &&
    `${run}:${draft.progress.partId}:${stale.get(draft.progress.partId)?.size ?? 0}`
  const documentId = draft?.progress.documentId

  const following = useFollow((s) => s.following)
  const hosted = useArtifactRuntimes((s) => s.hosts > 0)
  const expanded = useArtifactRuntimes((s) => s.expanded)
  const drafting = useArtifactRuntimes((s) => s.drafting)
  const dismissed = useArtifactRuntimes(
    (s) => key !== undefined && s.dismissedDrafts.includes(key),
  )
  const running = useArtifactRuntimes(
    (s) =>
      documentId !== undefined &&
      Object.values(s.runtimes).some(
        (one) => one.primary && one.documentId === documentId,
      ),
  )

  const holding = key !== undefined && drafting === key
  // A draft that began while the person had a runtime open never comes up over
  // the conversation once they close it: they asked for the conversation.
  const [passed, setPassed] = useState<string>()
  if (key !== undefined && expanded !== undefined && passed !== key)
    setPassed(key)
  // A settled call whose runtime did not take the workspace lets it go.
  const [released, setReleased] = useState<string>()
  useEffect(() => {
    if (!holding || draft?.state !== 'settled') return
    const timer = setTimeout(() => setReleased(key), HANDOVER_MS)
    return () => clearTimeout(timer)
  }, [holding, draft?.state, key])

  const wanted =
    key !== undefined &&
    conversationShown &&
    !blocked &&
    expanded === undefined &&
    !dismissed &&
    released !== key &&
    // It opens only while the source is arriving, for someone following, and
    // only for an App that has no runtime yet. Once open it stays until the
    // call ends.
    (holding
      ? draft?.state === 'writing' ||
        draft?.state === 'checking' ||
        draft?.state === 'settled'
      : draft?.state === 'writing' &&
        following &&
        hosted &&
        !running &&
        passed !== key)
      ? key
      : undefined

  useLayoutEffect(() => {
    useArtifactRuntimes.getState().holdDraft(wanted, run)
  }, [wanted, run])
  useLayoutEffect(
    () => () => useArtifactRuntimes.getState().holdDraft(undefined),
    [],
  )

  useUpdateNotice(content, live, stale, lost)

  // How a call ended is said to someone who heard it being written, not to
  // whoever opens the thread later.
  const open = draft?.state === 'writing' || draft?.state === 'checking'
  const [heard, setHeard] = useState<string>()
  if (open && heard !== key) setHeard(key)
  const announcement =
    open || heard === key ? announcementOf(draft, holding) : ''
  const region = useRef<HTMLSpanElement>(null)
  // Written after the region is in the page, so its first words are heard.
  useEffect(() => {
    if (region.current && region.current.textContent !== announcement)
      region.current.textContent = announcement
  }, [announcement, progressed])

  return (
    <>
      {progressed && (
        <span
          ref={region}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-slot="artifact-draft-announcer"
          className="sr-only"
        />
      )}
      {holding &&
        draft &&
        run !== undefined &&
        workspace &&
        createPortal(
          <DraftStage
            key={key}
            draft={draft}
            workspace={workspace}
            onClose={() =>
              useArtifactRuntimes.getState().dismissDraft(key, run)
            }
          />,
          workspace,
        )}
    </>
  )
}

/** Says, for the focused runtime, that a change to its App is being written or did not apply. */
function useUpdateNotice(
  content: ReadonlyArray<ContentPart> | undefined,
  live: boolean,
  stale: StaleCalls,
  lost: boolean,
) {
  const runtime = useArtifactRuntimes((s) =>
    s.expanded ? s.runtimes[s.expanded] : undefined,
  )
  const onScreen = useArtifactView((s) => s.threadId)
  const documentId = runtime?.documentId
  const update = useMemo(
    () =>
      content && documentId
        ? currentUpdate(content, documentId, live, stale, lost)
        : undefined,
    [content, documentId, live, stale, lost],
  )
  const here =
    runtime !== undefined &&
    (runtime.conversation === undefined || runtime.conversation === onScreen)
  const named = update?.progress.documentId === documentId
  // A patch that names no document may be another App's: only its being written
  // is said over this one. The reply says how it ended.
  const underWay = update?.state === 'writing' || update?.state === 'checking'
  const state = here && (named || underWay) ? update?.state : undefined
  const revised = Boolean(
    content && update && revisedAfter(content, update.progress),
  )
  useLayoutEffect(() => {
    useArtifactRuntimes
      .getState()
      .sayUpdate(
        state === undefined || state === 'settled' || state === 'unmatched'
          ? undefined
          : { documentId: documentId as string, state, named, revised },
      )
  }, [state, documentId, named, revised])
  useLayoutEffect(
    () => () => useArtifactRuntimes.getState().sayUpdate(undefined),
    [],
  )
}

/** What a part may stop saying once said: the draft keeps it, so it never changes colour back. */
type Kept = Pick<
  ToolProgress,
  'title' | 'stack' | 'backgroundColor' | 'stageTone' | 'sourcePreview'
>

function keep(before: Kept, progress: ToolProgress): Kept {
  const next: Kept = {
    title: progress.title ?? before.title,
    stack: progress.stack ?? before.stack,
    backgroundColor: progress.backgroundColor ?? before.backgroundColor,
    stageTone: progress.stageTone ?? before.stageTone,
    sourcePreview: progress.sourcePreview ?? before.sourcePreview,
  }
  return (Object.keys(next) as Array<keyof Kept>).every(
    (name) => next[name] === before[name],
  )
    ? before
    : next
}

function DraftStage({
  draft,
  workspace,
  onClose,
}: {
  draft: Draft
  workspace: HTMLElement
  onClose: () => void
}) {
  const { progress, state } = draft
  const [before, setKept] = useState<Kept>(() => keep({}, progress))
  const kept = keep(before, progress)
  if (kept !== before) setKept(kept)
  const title = kept.title ?? UNTITLED
  const stack = kept.stack ? STACKS[kept.stack] : undefined
  const root = useRef<HTMLElement>(null)
  const back = useRef<HTMLButtonElement>(null)

  // Takes focus only from what it covers, never from the composer, and gives it
  // back, or on to the runtime that takes its place. Nothing is trapped.
  useLayoutEffect(() => {
    const node = root.current
    const covered =
      workspace.closest<HTMLElement>('[data-workspace-area]') ?? workspace
    const active = document.activeElement
    let opener: HTMLElement | undefined
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      covered.contains(active) &&
      !active.closest('[data-runtime-exclusion]')
    ) {
      opener = active
      back.current?.focus({ preventScroll: true })
    }
    return () => {
      if (!node?.contains(document.activeElement)) return
      queueMicrotask(() => {
        const target =
          useArtifactRuntimes.getState().expanded === undefined
            ? opener
            : document.querySelector<HTMLElement>(
                '[data-slot="artifact-runtime-chrome"] button',
              )
        // Never left on the page's body: the composer is the fallback.
        const usable = target?.isConnected && !target.closest('[inert]')
        const fallback = usable
          ? target
          : document.querySelector<HTMLElement>(
              '[data-runtime-exclusion] :is(textarea, [role="textbox"])',
            )
        fallback?.focus({ preventScroll: true })
      })
    }
  }, [workspace])

  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (event.isComposing) return
      // A stray Escape, say in the composer, is not about the draft.
      const active = document.activeElement
      if (active && active !== document.body && !root.current?.contains(active))
        return
      close.current()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])

  const clear = useClearance(workspace, root)
  const writing = state === 'writing'

  return (
    <section
      ref={root}
      aria-label={`Draft of ${title}`}
      data-slot="artifact-draft-stage"
      data-state={state}
      data-stage-tone={kept.stageTone === 'dark' ? 'dark' : undefined}
      className="pointer-events-auto absolute inset-0 flex flex-col overflow-y-auto bg-artifact text-ink"
      style={{
        backgroundColor:
          kept.backgroundColor ??
          (kept.stageTone === 'dark' ? 'var(--sheet-from)' : undefined),
        paddingTop: 8,
        paddingLeft: clear.start + 8,
        paddingRight: 8,
        paddingBottom: clear.bottom + 8,
      }}
    >
      <div className="shrink-0">
        <Button
          ref={back}
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClose}
          className="rounded-artifact border border-separator bg-raised text-ink-muted hover:text-ink pointer-coarse:h-11"
        >
          <Icon.ChevronLeft aria-hidden className="size-4" />
          Show conversation
        </Button>
      </div>
      <div
        data-slot="artifact-draft-card"
        className="mx-auto my-auto flex w-full max-w-xl min-w-0 shrink-0 flex-col gap-3 rounded-artifact border border-separator bg-raised p-4 text-sm forced-colors:border-[CanvasText]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
          <span className="inline-flex items-center gap-2 font-medium text-ink">
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-current motion-safe:animate-pulse"
            />
            Draft
          </span>
          {stack && <span>{stack}</span>}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="truncate font-heading text-lg font-semibold">
            {title}
          </h2>
          <p className="text-ink-muted">
            {writing
              ? 'Still being written. Nothing here runs yet.'
              : state === 'checking'
                ? 'The source has arrived. It is not running until Theorem accepts it.'
                : 'Opening the result.'}
          </p>
        </div>
        <progress
          aria-label={
            writing ? `Writing ${title}` : `Waiting for the result of ${title}`
          }
          className="h-1.5 w-full overflow-hidden rounded-full accent-current motion-reduce:animate-none"
        />
        {progress.bytes > 0 && (
          <p data-slot="artifact-draft-size" className="text-xs tabular-nums">
            {byteCount(progress.bytes)}
            {progress.lines > 0 ? ` · ${progress.lines} lines` : ''} of source
            {writing ? ' so far' : ''}
          </p>
        )}
        {progress.modules.length > 0 && (
          <ul
            aria-label="Source files"
            className="flex flex-col divide-y divide-separator border-y border-separator text-xs"
          >
            {progress.modules.map((module, position) => (
              <li
                key={`${module.path}:${position}`}
                data-status={module.status}
                className="flex items-center justify-between gap-2 py-1"
              >
                <span className="min-w-0 truncate font-mono">
                  {module.path}
                </span>
                <span className="shrink-0 text-ink-muted tabular-nums">
                  {module.status === 'ready' ? 'written' : 'writing'}
                  {module.lines > 0 ? ` · ${module.lines} lines` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        {progress.milestones.length > 0 && (
          <ul
            aria-label="Reported so far"
            className="flex flex-wrap gap-1.5 text-xs"
          >
            {progress.milestones.map((milestone) => (
              <li
                key={milestone}
                className="rounded-md border border-separator px-1.5 py-0.5"
              >
                {humanize(milestone)}
              </li>
            ))}
          </ul>
        )}
        {kept.sourcePreview && (
          <details className="rounded-md border border-separator text-xs">
            <summary className="cursor-pointer rounded-md px-3 py-2 font-medium outline-none select-none focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:py-3">
              Latest source, as text
            </summary>
            <pre
              tabIndex={0}
              aria-label="Latest source, not running"
              data-slot="artifact-draft-source"
              className={cn(
                'max-h-44 overflow-auto border-t border-separator px-3 py-2 font-mono text-[11px] leading-relaxed',
                'outline-none focus-visible:ring-2 focus-visible:ring-focus',
              )}
            >
              <code>{kept.sourcePreview}</code>
            </pre>
          </details>
        )}
      </div>
    </section>
  )
}

/** What the floating sidebar and composer take of the draft, so it lays out clear of them. */
function useClearance(
  workspace: HTMLElement,
  root: React.RefObject<HTMLElement | null>,
) {
  const [clear, setClear] = useState({ start: 0, bottom: 0 })
  useLayoutEffect(() => {
    let frame = 0
    const measure = () => {
      frame = 0
      const next = stageClearance(
        workspace.getBoundingClientRect(),
        root.current ?? undefined,
      )
      setClear((before) =>
        before.start === next.start && before.bottom === next.bottom
          ? before
          : next,
      )
    }
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    measure()
    // The sidebar floats and the composer settles just after the draft opens.
    queue()
    const sizes =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(queue)
    sizes?.observe(workspace)
    for (const overlay of document.querySelectorAll('[data-runtime-exclusion]'))
      sizes?.observe(overlay)
    const moved =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver((records) => {
            if (records.some((one) => !root.current?.contains(one.target)))
              queue()
          })
    moved?.observe(document.body, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-active', 'hidden', 'inert'],
      childList: true,
      subtree: true,
    })
    window.addEventListener('resize', queue)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      sizes?.disconnect()
      moved?.disconnect()
      window.removeEventListener('resize', queue)
    }
  }, [workspace, root])
  return clear
}
