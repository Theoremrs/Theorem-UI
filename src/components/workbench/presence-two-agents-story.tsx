// SOURCING: framework two-agent continuous task fixture composing real CommandTerminal (terminal/command-terminal), OriginatingWorkStrip (workbench/originating-work-bar), FixtureStory (real WASM Pi workbench), and FaceStage (Theo's single movable presence). Walks all 7 steps of the continuous two-agent task: (1) chat inline work, (2) direct immersive expansion, (3) second agent beside in a neighboring pane, (4) actual file diff + live interactive artifact involved, (5) human terminal intervention with owner-style input fencing & handback, (6) return to conversation with draft/scroll/focus intact, and (7) optional bottom drawer checking the second agent while continuing the conversation.
'use client'

import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { FaceStage } from '@/components/face/face-stage'
import { Icon } from '@/components/icons'
import { CommandTerminal } from '@/components/terminal/command-terminal'
import { cn } from '@/lib/utils'
import {
  resolveCommandWorkMode,
  workIdentityKey,
} from '@/lib/workbench/command-binding'
import type { CommandWorkBinding } from '@/lib/workbench/command-binding'
import { EVERY_TOOL, FixtureStory } from './workbench-story'
import { OriginatingWorkStrip } from './originating-work-bar'

type Presentation = 'inline' | 'full' | 'drawer'
type BudgetChoice = 128 | 256 | 512

const INITIAL_THEO_STDOUT = [
  'bun test v1.3.3',
  '',
  'src/tiles/cache.test.ts:',
  '✓ caches a tile once [0.42ms]',
  '✓ evicts the oldest past the budget [0.31ms]',
  '✓ keeps a tile the map still shows [0.27ms]',
  '',
  'src/tiles/loader.test.ts:',
  '✓ loads through the cache [1.08ms]',
  '✓ retries a tile that failed once [12.40ms]',
  '',
  '5 pass · 0 fail · watching src/tiles/cache.ts (budget=128)',
].join('\n')

const REVIEWER_INITIAL_LOG = [
  '❯ bun test src/tiles/loader.test.ts',
  'src/tiles/loader.test.ts:',
  '✓ deduplicates in-flight fetches for same tile key [0.84ms]',
  '✓ cancels stale viewport requests on pan [0.51ms]',
  '✓ retries once with backoff before marking failed [11.20ms]',
  '',
  '❯ git diff --stat src/tiles/',
  ' src/tiles/cache.ts  | 18 ++++++++++++------',
  ' src/tiles/loader.ts |  6 ++++--',
  ' 2 files changed, 16 insertions(+), 8 deletions(-)',
].join('\n')

interface TileEntry {
  key: string
  kb: number
  pinned: boolean
  age: string
}

const SAMPLE_TILES: readonly TileEntry[] = [
  { key: 'z12/654/1582', kb: 44, pinned: true, age: 'now' },
  { key: 'z12/655/1582', kb: 48, pinned: true, age: 'now' },
  { key: 'z12/654/1583', kb: 42, pinned: true, age: '2s' },
  { key: 'z12/655/1583', kb: 46, pinned: false, age: '9s' },
  { key: 'z12/653/1581', kb: 45, pinned: false, age: '18s' },
  { key: 'z12/656/1584', kb: 49, pinned: false, age: '27s' },
  { key: 'z11/327/791', kb: 38, pinned: false, age: '41s' },
  { key: 'z11/328/791', kb: 41, pinned: false, age: '55s' },
]

function SingleTheoFace() {
  const runtime = useExternalStoreRuntime({
    messages: [] as ThreadMessageLike[],
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <div
      data-theo-presence="single"
      className="pointer-events-none fixed inset-0 z-30"
    >
      <AssistantRuntimeProvider runtime={runtime}>
        <FaceStage />
      </AssistantRuntimeProvider>
    </div>
  )
}

function TaskRail({
  workspaceFull,
  onReturnConversation,
  onOpenWorkspace,
}: {
  workspaceFull: boolean
  onReturnConversation: () => void
  onOpenWorkspace: () => void
}) {
  return (
    <nav
      aria-label="Application rail"
      data-appearance-part="rail"
      data-design-id="two-agents-rail"
      className="flex h-full w-12 shrink-0 flex-col items-center justify-between border-r border-separator bg-rail py-3 text-ink-muted"
    >
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          aria-label="Conversation"
          aria-current={!workspaceFull ? 'page' : undefined}
          onClick={onReturnConversation}
          className={cn(
            'flex size-8 cursor-pointer items-center justify-center rounded-[10px] transition-colors hover:bg-ink/8 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none',
            !workspaceFull && 'bg-ink/10 text-ink',
          )}
        >
          <Icon.Conversation className="size-4" />
        </button>
        <button
          type="button"
          aria-label="Terminal workspace"
          aria-pressed={workspaceFull}
          onClick={workspaceFull ? onReturnConversation : onOpenWorkspace}
          className={cn(
            'flex size-8 cursor-pointer items-center justify-center rounded-[10px] transition-colors hover:bg-ink/8 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none',
            workspaceFull && 'bg-ink/10 text-ink',
          )}
        >
          <Icon.Terminal className="size-4" />
        </button>
      </div>
      <div
        aria-hidden="true"
        className="flex size-8 items-center justify-center rounded-[9px] border border-separator text-xs font-semibold text-ink"
      >
        T
      </div>
    </nav>
  )
}

/**
 * Second agent pane (Reviewer) opened beside Theo's Pi workspace (Step 3).
 * Distinct identity mark (never a second Theo face), shared terminal grammar,
 * and independent live execution that stays unfenced when the user intervenes in Theo's shell.
 */
function ReviewerAgentPane({
  lines,
  budget,
  humanIntervened,
  onRunCommand,
  onClose,
}: {
  lines: string[]
  budget: BudgetChoice
  humanIntervened: boolean
  onRunCommand: (command: string) => void
  onClose: () => void
}) {
  const [inputValue, setInputValue] = useState('')
  const [fenced, setFenced] = useState(false)

  const handleSubmit = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const trimmed = inputValue.trim()
    if (!trimmed) return
    onRunCommand(trimmed)
    setInputValue('')
  }

  return (
    <section
      aria-label="Reviewer agent pane"
      data-slot="second-agent-pane"
      data-agent-id="sideChat:reviewer"
      data-terminal-type=""
      data-fenced={fenced ? 'true' : 'false'}
      data-design-id="second-agent-pane"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[6px] bg-term-canvas text-term-ink"
    >
      <div className="flex min-h-8 shrink-0 items-center justify-between gap-2 border-b border-term-line bg-term px-2.5 text-xs">
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full',
              fenced ? 'bg-term-gold' : 'bg-term-sage',
            )}
          />
          <span className="truncate font-semibold text-term-bright">
            Reviewer · story-workspace/sh-2
          </span>
          <span className="truncate text-term-muted">
            {fenced
              ? 'Human typing · agent writes fenced'
              : 'Auditing src/tiles/loader.ts · unfenced'}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {fenced && (
            <button
              type="button"
              data-reviewer-handback=""
              onClick={() => setFenced(false)}
              className="inline-flex min-h-7 cursor-pointer items-center rounded-md bg-term-raised px-2 text-xs text-term-bright transition-colors hover:bg-term-line/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
            >
              Hand back
            </button>
          )}
          <button
            type="button"
            aria-label="Close Reviewer pane"
            onClick={onClose}
            className="inline-flex min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-md text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
          >
            <Icon.Close className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Concise Reviewer findings strip — same terminal typography, zero card clutter */}
      <div className="shrink-0 border-b border-term-line bg-term/60 px-3 py-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-term-bright">
            Review notes · cache &amp; loader
          </span>
          <span className="text-term-sage">
            {humanIntervened
              ? `Verified budget=${budget}KB`
              : '1 suggestion open'}
          </span>
        </div>
        <p className="mt-1 text-term-ink">
          {humanIntervened
            ? `Confirmed: pinned viewport tiles survive eviction at ${budget}KB; loader retry race stays clean.`
            : 'evictOldest() skips pinned viewport tiles, but 128KB evicts 4 warm neighbors on pan. Recommend raising DEFAULT_BUDGET to 256.'}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-3 py-2.5">
        <pre className="m-0 font-mono whitespace-pre-wrap break-words text-term-ink select-text">
          {lines.join('\n')}
        </pre>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-term-line bg-term px-2.5 py-1.5">
        <span aria-hidden="true" className="text-term-sage">
          ❯
        </span>
        <input
          type="text"
          aria-label="Reviewer shell input"
          placeholder="Message or command Reviewer's shell (story-workspace/sh-2)…"
          value={inputValue}
          onChange={(event) => {
            setInputValue(event.target.value)
            if (!fenced && event.target.value.length > 0) setFenced(true)
          }}
          onPaste={() => setFenced(true)}
          onKeyDown={handleSubmit}
          className="min-h-7 min-w-0 flex-1 bg-transparent font-mono text-xs text-term-bright placeholder:text-term-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
        />
      </div>
    </section>
  )
}

/**
 * Actual file diff + interactive artifact pane involved in the task (Step 4).
 * Shows the live unified diff for `src/tiles/cache.ts` alongside an interactive
 * Tile Cache Eviction preview whose budget stays synced with terminal interventions.
 */
function FileAndArtifactPane({
  budget,
  onBudgetChange,
  humanIntervened,
  onClose,
}: {
  budget: BudgetChoice
  onBudgetChange: (next: BudgetChoice) => void
  humanIntervened: boolean
  onClose: () => void
}) {
  const { retained, evicted, usedKb } = useMemo(() => {
    let used = 0
    const keep: TileEntry[] = []
    const drop: TileEntry[] = []
    for (const tile of SAMPLE_TILES) {
      if (tile.pinned || used + tile.kb <= budget) {
        used += tile.kb
        keep.push(tile)
      } else {
        drop.push(tile)
      }
    }
    return { retained: keep, evicted: drop, usedKb: used }
  }, [budget])

  return (
    <section
      aria-label="File and live artifact pane"
      data-slot="file-artifact-pane"
      data-artifact-file="src/tiles/cache.ts"
      data-artifact-budget={String(budget)}
      data-terminal-type=""
      data-design-id="file-artifact-pane"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[6px] bg-term-canvas text-term-ink"
    >
      <div className="flex min-h-8 shrink-0 items-center justify-between gap-2 border-b border-term-line bg-term px-2.5 text-xs">
        <span className="flex min-w-0 items-center gap-2">
          <Icon.File className="size-3.5 shrink-0 text-term-muted" />
          <span className="truncate font-semibold text-term-bright">
            src/tiles/cache.ts
          </span>
          <span className="truncate text-term-muted">
            Diff + live eviction preview
          </span>
        </span>
        <button
          type="button"
          aria-label="Close file and artifact pane"
          onClick={onClose}
          className="inline-flex min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-md text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
        >
          <Icon.Close className="size-3.5" />
        </button>
      </div>

      {/* Top half: focused unified diff of the actual file both agents are working on */}
      <div className="min-h-0 flex-1 overflow-auto border-b border-term-line px-3 py-2.5 font-mono text-xs leading-5 select-text">
        <div className="text-term-muted">
          @@ -41,11 +41,14 @@ export class TileCache {'{'}
        </div>
        <div className="text-term-muted">
          {'  '}41{'  '}private readonly entries = new Map&lt;string, Tile&gt;()
        </div>
        <div className="text-term-error">
          - 42{'  '}static readonly DEFAULT_BUDGET_KB ={' '}
          {budget === 128 ? 96 : 128}
        </div>
        <div className="text-term-sage">
          + 42{'  '}static readonly DEFAULT_BUDGET_KB = {budget}
        </div>
        <div className="text-term-muted">
          {'  '}43{'  '}
        </div>
        <div className="text-term-muted">
          {'  '}44{'  '}evictOldest(budgetKb = TileCache.DEFAULT_BUDGET_KB) {'{'}
        </div>
        <div className="text-term-sage">
          + 45{'    '}for (const [key, tile] of this.entries) {'{'}
        </div>
        <div className="text-term-sage">
          + 46{'      '}if (this.usedKb &lt;= budgetKb) break
        </div>
        <div className="text-term-sage">
          + 47{'      '}if (tile.pinned) continue // keep visible map tiles
        </div>
        <div className="text-term-sage">
          + 48{'      '}this.entries.delete(key)
        </div>
        <div className="text-term-sage">+ 49{'    }'}</div>
        <div className="text-term-muted">{'  '}50{'  }'}</div>
        <div className="mt-2 rounded border border-term-line bg-term px-2 py-1.5 text-[11px] text-term-ink">
          <span className="font-semibold text-term-bright">Reviewer:</span>{' '}
          {humanIntervened
            ? `Human set budget=${budget}KB in sh-1 — 0 viewport misses.`
            : 'Pinned guard is solid; try budget=256KB to stop pan thrash.'}
        </div>
      </div>

      {/* Bottom half: interactive artifact preview of tile cache eviction under the active budget */}
      <div
        data-slot="artifact-preview"
        className="flex shrink-0 flex-col gap-2 bg-term/40 px-3 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-term-bright">
            Live artifact · Cache Ring ({usedKb}/{budget}KB)
          </span>
          <div
            role="group"
            aria-label="Cache budget preset"
            className="flex items-center gap-1"
          >
            {([128, 256, 512] as const).map((kb) => (
              <button
                key={kb}
                type="button"
                data-budget-choice={String(kb)}
                aria-pressed={budget === kb}
                onClick={() => onBudgetChange(kb)}
                className={cn(
                  'inline-flex min-h-7 cursor-pointer items-center rounded-md px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none',
                  budget === kb
                    ? 'bg-term-raised font-semibold text-term-bright'
                    : 'text-term-muted hover:bg-term-raised/60 hover:text-term-ink',
                )}
              >
                {kb}KB
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
          {SAMPLE_TILES.map((tile) => {
            const isKept = retained.some((r) => r.key === tile.key)
            return (
              <div
                key={tile.key}
                data-tile-state={
                  tile.pinned ? 'pinned' : isKept ? 'kept' : 'evicted'
                }
                className={cn(
                  'flex items-center justify-between rounded border px-2 py-1',
                  tile.pinned
                    ? 'border-term-sage/60 bg-term text-term-bright'
                    : isKept
                      ? 'border-term-line bg-term text-term-ink'
                      : 'border-term-line/60 bg-term-canvas text-term-muted line-through',
                )}
              >
                <span className="truncate">{tile.key}</span>
                <span className="shrink-0">
                  {tile.pinned
                    ? `pin · ${tile.kb}K`
                    : isKept
                      ? `warm · ${tile.kb}K`
                      : 'evict'}
                </span>
              </div>
            )
          })}
        </div>

        <div className="flex items-center justify-between text-[11px] text-term-muted">
          <span>
            Retained: {retained.length} ({retained.filter((t) => t.pinned).length}{' '}
            pinned)
          </span>
          <span>Evicted: {evicted.length}</span>
        </div>
      </div>
    </section>
  )
}

export function PresenceTwoAgentsTaskStory() {
  const [presentation, setPresentation] = useState<Presentation>('inline')
  const [secondAgentOpen, setSecondAgentOpen] = useState(false)
  const [artifactOpen, setArtifactOpen] = useState(false)
  const [finderOpen, setFinderOpen] = useState(false)
  const [drawerTarget, setDrawerTarget] = useState<'reviewer' | 'theo'>(
    'reviewer',
  )
  const [workbenchEverMounted, setWorkbenchEverMounted] = useState(false)

  // Shared live task state that stays continuous across Steps 1 -> 7
  const [budget, setBudget] = useState<BudgetChoice>(128)
  const [theoStdout, setTheoStdout] = useState(INITIAL_THEO_STDOUT)
  const [theoInput, setTheoInput] = useState('')
  const [theoFenced, setTheoFenced] = useState(false)
  const [humanIntervened, setHumanIntervened] = useState(false)
  const [reviewerLines, setReviewerLines] = useState<string[]>([
    REVIEWER_INITIAL_LOG,
  ])
  const [composerDraft, setComposerDraft] = useState(
    'Ship cache eviction cap = 256 once Reviewer confirms loader.ts.',
  )

  const scrollRef = useRef<HTMLDivElement>(null)
  const savedScrollTop = useRef(0)
  const returnFocusTarget = useRef<HTMLElement | null>(null)

  const theoBinding: CommandWorkBinding = useMemo(
    () => ({
      commandCallId: 'call_tiles_live',
      runId: 'run_tiles_01',
      terminalSessionId: 'story-workspace/sh-1',
      workspaceId: 'story-workspace',
      threadId: 'thread_tiles',
      projectId: 'project-theorem',
      mode: resolveCommandWorkMode({
        state: 'running',
        terminalSessionId: 'story-workspace/sh-1',
      }),
      command: 'bun test src/tiles',
      stdout: theoStdout,
      stderr: '',
      state: 'running',
    }),
    [theoStdout],
  )

  const openFromInline = (origin: HTMLElement | null) => {
    savedScrollTop.current = scrollRef.current?.scrollTop ?? 0
    returnFocusTarget.current = origin
    setWorkbenchEverMounted(true)
    setPresentation('full')
  }

  const returnToConversation = () => {
    setPresentation('inline')
    setFinderOpen(false)
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = savedScrollTop.current
      returnFocusTarget.current?.focus({ preventScroll: true })
    })
  }

  const openDrawerFor = (target: 'reviewer' | 'theo') => {
    setDrawerTarget(target)
    setWorkbenchEverMounted(true)
    setPresentation('drawer')
  }

  const handleTheoIntervention = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const trimmed = theoInput.trim()
    if (!trimmed) return
    const nextBudget: BudgetChoice = trimmed.includes('512')
      ? 512
      : trimmed.includes('128')
        ? 128
        : 256
    setBudget(nextBudget)
    setHumanIntervened(true)
    setTheoStdout((prev) =>
      [
        prev,
        '',
        `❯ ${trimmed}`,
        `✓ evicts the oldest past budget=${nextBudget}KB [0.29ms]`,
        `✓ keeps 3 pinned viewport tiles intact [0.21ms]`,
        `6 pass · 0 fail · human command ran in story-workspace/sh-1`,
      ].join('\n'),
    )
    setReviewerLines((prev) => [
      ...prev,
      '',
      `[reviewer observed budget=${nextBudget}KB in src/tiles/cache.ts — loader.ts checks green]`,
    ])
    setTheoInput('')
  }

  const full = presentation === 'full'
  const drawer = presentation === 'drawer'

  return (
    <div
      data-slot="presence-two-agents-task"
      data-presentation={presentation}
      data-active-work-id={workIdentityKey(theoBinding)}
      data-second-agent-open={secondAgentOpen ? 'true' : 'false'}
      data-artifact-open={artifactOpen ? 'true' : 'false'}
      data-human-intervened={humanIntervened ? 'true' : 'false'}
      data-theo-fenced={theoFenced ? 'true' : 'false'}
      className="flex h-dvh w-full overflow-hidden bg-rail text-ink"
    >
      <TaskRail
        workspaceFull={full}
        onReturnConversation={returnToConversation}
        onOpenWorkspace={() => {
          setWorkbenchEverMounted(true)
          setPresentation('full')
        }}
      />

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Conversation sheet (Steps 1, 6, 7) — stays mounted while hidden in full workspace
            so draft, scroll position, and inline disclosure survive transitions intact. */}
        <div
          hidden={full}
          data-appearance-part="sheet-frame"
          data-design-id="two-agents-conversation-sheet"
          className="relative m-[3px] flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-sheet shadow-sheet"
        >
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto px-6 py-6"
          >
            <div className="mx-auto flex max-w-2xl flex-col gap-5">
              <div className="rounded-xl bg-elevated px-4 py-3 text-sm text-ink">
                Raise the tile cache eviction budget without dropping visible
                map tiles, and have Reviewer check{' '}
                <code className="font-mono text-[13px] text-ink">
                  src/tiles/loader.ts
                </code>{' '}
                for any retry races while you test.
              </div>

              <div className="flex flex-col items-start gap-4 text-sm text-ink">
                <p className="text-ink-muted">
                  Running the tile test suite in{' '}
                  <code className="font-mono text-[13px] text-ink">
                    story-workspace/sh-1
                  </code>{' '}
                  while Reviewer audits{' '}
                  <code className="font-mono text-[13px] text-ink">
                    src/tiles/loader.ts
                  </code>{' '}
                  in parallel:
                </p>

                <CommandTerminal
                  command={theoBinding.command}
                  state={theoBinding.state}
                  stdout={theoBinding.stdout}
                  stderr={theoBinding.stderr}
                  exitCode={undefined}
                  binding={theoBinding}
                  designId="two-agents-inline-command"
                  onOpenWorkspace={(_, origin) => openFromInline(origin)}
                />

                {humanIntervened && (
                  <p
                    data-slot="inline-continuity-note"
                    className="text-xs text-ink-muted"
                  >
                    Live output above reflects your intervention in{' '}
                    <code className="font-mono text-ink">
                      story-workspace/sh-1
                    </code>{' '}
                    (budget={budget}KB). Both agents are still running.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Step 7: Optional bottom drawer checking the second agent briefly while continuing
              the conversation — work-first shared terminal grammar with composer clearance preserved. */}
          {drawer && (
            <section
              aria-label="Optional agent drawer"
              data-slot="optional-agent-drawer"
              data-drawer-target={drawerTarget}
              data-terminal-type=""
              data-design-id="two-agents-optional-drawer"
              className="mx-3 mb-2 flex h-64 flex-col overflow-hidden rounded-xl border border-term-line bg-term-canvas text-term-ink shadow-xl"
            >
              <div className="flex min-h-9 shrink-0 items-center justify-between gap-2 border-b border-term-line bg-term px-3 text-xs">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full bg-term-sage"
                  />
                  <span className="truncate font-semibold text-term-bright">
                    {drawerTarget === 'reviewer'
                      ? 'Reviewer · story-workspace/sh-2'
                      : 'Theo · story-workspace/sh-1'}
                  </span>
                  <span className="truncate text-term-muted">
                    {drawerTarget === 'reviewer'
                      ? humanIntervened
                        ? `loader.ts verified · budget=${budget}KB clean`
                        : 'Checking src/tiles/loader.ts'
                      : 'Running · bun test src/tiles'}
                  </span>
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    data-drawer-switch={
                      drawerTarget === 'reviewer' ? 'theo' : 'reviewer'
                    }
                    onClick={() =>
                      setDrawerTarget((t) =>
                        t === 'reviewer' ? 'theo' : 'reviewer',
                      )
                    }
                    className="inline-flex min-h-7 cursor-pointer items-center rounded-md px-2 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                  >
                    {drawerTarget === 'reviewer' ? 'Show Theo' : 'Show Reviewer'}
                  </button>
                  <button
                    type="button"
                    data-drawer-expand=""
                    onClick={() => {
                      setSecondAgentOpen(true)
                      setPresentation('full')
                    }}
                    className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                  >
                    <Icon.Expand className="size-3.5 shrink-0" />
                    <span>Expand</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Close drawer"
                    data-drawer-close=""
                    onClick={() => setPresentation('inline')}
                    className="inline-flex min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-md text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                  >
                    <Icon.Close className="size-3.5" />
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-auto px-3 py-2.5">
                <pre className="m-0 font-mono whitespace-pre-wrap break-words text-term-ink select-text">
                  {drawerTarget === 'reviewer'
                    ? reviewerLines.join('\n')
                    : theoStdout}
                </pre>
              </div>
            </section>
          )}

          {/* Conversation composer stays visible and editable in Steps 1, 6, and 7 */}
          <div
            data-appearance-part="composer"
            data-design-id="two-agents-composer"
            className="mx-auto mb-4 w-full max-w-2xl px-6"
          >
            <div className="rounded-2xl border border-separator bg-composer p-3">
              <label htmlFor="two-agents-composer-input" className="sr-only">
                Message input
              </label>
              <textarea
                id="two-agents-composer-input"
                aria-label="Message input"
                rows={2}
                value={composerDraft}
                onChange={(event) => setComposerDraft(event.target.value)}
                className="w-full resize-none bg-transparent text-sm text-ink placeholder:text-ink-faint focus-visible:outline-none"
              />
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                <button
                  type="button"
                  data-check-second-agent=""
                  data-design-id="check-reviewer-pill"
                  onClick={() =>
                    drawer && drawerTarget === 'reviewer'
                      ? setPresentation('inline')
                      : openDrawerFor('reviewer')
                  }
                  className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border border-term-line bg-term px-2.5 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                >
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-term-sage"
                  />
                  <span className="font-medium text-term-bright">Reviewer</span>
                  <span className="text-term-muted">
                    {humanIntervened
                      ? `budget=${budget}KB verified`
                      : 'checking loader.ts'}
                  </span>
                </button>
                <span className="text-ink-muted">
                  2 agents live · draft preserved
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Immersive full workspace (Steps 2, 3, 4, 5): fills the full content area beside
            the retained rail, zero composer clearance, Pi workbench + live terminal intervention,
            neighboring second agent pane, and actual file + interactive artifact pane. */}
        {workbenchEverMounted && (
          <div
            hidden={!full}
            data-workbench-placement={full ? 'full' : 'closed'}
            data-design-id="two-agents-immersive-workspace"
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-term p-[3px]"
          >
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[6px] bg-term-canvas">
              <OriginatingWorkStrip
                binding={theoBinding}
                revealStatus="revealed"
                onReturn={returnToConversation}
                onOpenBeside={() => setSecondAgentOpen((open) => !open)}
                secondPaneOpen={secondAgentOpen}
                secondPaneLabel={
                  secondAgentOpen ? 'Hide Reviewer' : 'Second agent'
                }
                onOpenArtifact={() => setArtifactOpen((open) => !open)}
                artifactOpen={artifactOpen}
                artifactLabel={artifactOpen ? 'Hide file' : 'File & artifact'}
                onFindWork={() => setFinderOpen((open) => !open)}
                finderOpen={finderOpen}
              />

              <div className="relative flex min-h-0 flex-1 gap-[3px] bg-term p-[3px]">
                {/* Primary originating work pane: Theo's Pi workbench + direct live terminal
                    intervention strip bound to the exact same session (`story-workspace/sh-1`). */}
                <div
                  data-slot="primary-work-pane"
                  data-terminal-type=""
                  data-fenced={theoFenced ? 'true' : 'false'}
                  data-design-id="two-agents-primary-pane"
                  className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[6px] bg-term-canvas text-term-ink"
                >
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <FixtureStory
                      id="two-agents-theo-primary"
                      width="100%"
                      height="100%"
                      immersive
                      options={{
                        granted: EVERY_TOOL,
                        transcript: true,
                        terminal: true,
                      }}
                      script={[]}
                      wait={['Theo']}
                      extra={full ? <SingleTheoFace /> : undefined}
                    />
                  </div>

                  {/* Direct live terminal strip bound to story-workspace/sh-1 (Step 5 intervention) */}
                  <div
                    data-slot="primary-terminal-intervention"
                    className="flex shrink-0 flex-col border-t border-term-line bg-term"
                  >
                    <div className="flex min-h-7 items-center justify-between gap-2 border-b border-term-line/70 px-2.5 text-xs">
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            theoFenced ? 'bg-term-gold' : 'bg-term-sage',
                          )}
                        />
                        <span className="truncate font-semibold text-term-bright">
                          story-workspace/sh-1
                        </span>
                        <span className="truncate text-term-muted">
                          {theoFenced
                            ? 'Human typing · agent writes fenced'
                            : 'Live shell · type to intervene'}
                        </span>
                      </span>
                      {theoFenced && (
                        <button
                          type="button"
                          data-handback-agent=""
                          onClick={() => setTheoFenced(false)}
                          className="inline-flex min-h-6 shrink-0 cursor-pointer items-center whitespace-nowrap rounded bg-term-raised px-2 text-xs text-term-bright transition-colors hover:bg-term-line/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                        >
                          Hand back
                        </button>
                      )}
                    </div>
                    {humanIntervened && (
                      <div
                        data-slot="primary-intervention-output"
                        className="max-h-24 overflow-auto border-b border-term-line/60 bg-term-canvas px-2.5 py-1.5 font-mono text-[11px] text-term-sage select-text"
                      >
                        ✓ evicts the oldest past budget={budget}KB [0.29ms] · 6
                        pass · 0 fail (synced to inline terminal)
                      </div>
                    )}
                    <div className="flex items-center gap-2 px-2.5 py-1.5">
                      <span aria-hidden="true" className="text-term-sage">
                        ❯
                      </span>
                      <input
                        type="text"
                        data-primary-terminal-input=""
                        aria-label="Direct intervention in story-workspace/sh-1"
                        placeholder="Intervene in sh-1 (e.g. TILE_BUDGET=256 bun test src/tiles)…"
                        value={theoInput}
                        onChange={(event) => {
                          setTheoInput(event.target.value)
                          if (!theoFenced && event.target.value.length > 0) {
                            setTheoFenced(true)
                          }
                        }}
                        onPaste={() => setTheoFenced(true)}
                        onKeyDown={handleTheoIntervention}
                        className="min-h-7 min-w-0 flex-1 bg-transparent font-mono text-xs text-term-bright placeholder:text-term-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                      />
                    </div>
                  </div>
                </div>

                {/* Step 3: Second agent (Reviewer) in a tightly joined neighboring pane */}
                {secondAgentOpen && (
                  <ReviewerAgentPane
                    lines={reviewerLines}
                    budget={budget}
                    humanIntervened={humanIntervened}
                    onRunCommand={(cmd) =>
                      setReviewerLines((prev) => [
                        ...prev,
                        '',
                        `❯ ${cmd}`,
                        '[executed in story-workspace/sh-2]',
                      ])
                    }
                    onClose={() => setSecondAgentOpen(false)}
                  />
                )}

                {/* Step 4: Actual file diff + interactive artifact pane */}
                {artifactOpen && (
                  <FileAndArtifactPane
                    budget={budget}
                    onBudgetChange={(next) => {
                      setBudget(next)
                      setHumanIntervened(true)
                    }}
                    humanIntervened={humanIntervened}
                    onClose={() => setArtifactOpen(false)}
                  />
                )}

                {/* On-demand Find work overlay */}
                {finderOpen && (
                  <aside
                    aria-label="Find work"
                    data-design-id="two-agents-finder"
                    className="absolute top-2 right-2 z-20 flex w-72 flex-col gap-1 rounded-lg border border-term-line bg-term p-2 text-xs text-term-ink shadow-xl"
                  >
                    <div className="flex items-center justify-between px-1 pb-1">
                      <span className="font-semibold text-term-bright">
                        Active work in project
                      </span>
                      <button
                        type="button"
                        onClick={() => setFinderOpen(false)}
                        className="inline-flex min-h-7 cursor-pointer items-center rounded px-1.5 text-term-muted hover:bg-term-raised hover:text-term-ink focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        Close
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSecondAgentOpen(true)
                        setFinderOpen(false)
                      }}
                      className="flex min-h-8 cursor-pointer flex-col items-start rounded-md px-2 py-1 text-left transition-colors hover:bg-term-raised"
                    >
                      <span className="font-mono text-term-bright">
                        Reviewer · story-workspace/sh-2
                      </span>
                      <span className="text-[11px] text-term-muted">
                        Auditing src/tiles/loader.ts
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setArtifactOpen(true)
                        setFinderOpen(false)
                      }}
                      className="flex min-h-8 cursor-pointer flex-col items-start rounded-md px-2 py-1 text-left transition-colors hover:bg-term-raised"
                    >
                      <span className="font-mono text-term-bright">
                        src/tiles/cache.ts · artifact
                      </span>
                      <span className="text-[11px] text-term-muted">
                        Diff + live Tile Cache Ring preview
                      </span>
                    </button>
                  </aside>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
