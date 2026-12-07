// SOURCING: framework journey fixture composing real CommandTerminal (terminal/command-terminal), OriginatingWorkStrip + RetainedCommandView (workbench/originating-work-bar), FixtureStory (real WASM Pi workbench), and FaceStage (Theo's single movable presence). Exercises PRES-01..10 from AGENT-PRESENCE-REDESIGN-BRIEF.md under deterministic fixture state for design-feedback capture, compare, and probe oracles.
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
import { OriginatingWorkStrip, RetainedCommandView } from './originating-work-bar'

type Presentation = 'inline' | 'full' | 'drawer'

interface JourneyCommand {
  id: 'live' | 'failed' | 'quiet'
  binding: CommandWorkBinding
}

const JOURNEY_COMMANDS: readonly [JourneyCommand, ...JourneyCommand[]] = [
  {
    id: 'live',
    binding: {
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
      stdout: [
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
      ].join('\n'),
      stderr: '',
      state: 'running',
    },
  },
  {
    id: 'failed',
    binding: {
      commandCallId: 'call_tiles_cargo',
      runId: 'run_tiles_01',
      workspaceId: 'story-workspace',
      threadId: 'thread_tiles',
      projectId: 'project-theorem',
      mode: resolveCommandWorkMode({ state: 'failed' }),
      command: 'cargo build -p tiles-cache',
      stdout: '',
      stderr: [
        '   Compiling tiles v0.3.0',
        '   Compiling tiles-cache v0.1.0',
        'error[E0308]: mismatched types',
        '  --> src/cache.rs:42:16',
        '   |',
        '42 |     return url;',
        '   |            ^^^ expected `Tile`, found `&str`',
        '',
        'error: could not compile `tiles-cache` due to 1 previous error',
      ].join('\n'),
      exitCode: 101,
      state: 'failed',
    },
  },
  {
    id: 'quiet',
    binding: {
      commandCallId: 'call_tiles_mkdir',
      runId: 'run_tiles_01',
      workspaceId: 'story-workspace',
      threadId: 'thread_tiles',
      projectId: 'project-theorem',
      mode: resolveCommandWorkMode({ state: 'done' }),
      command: 'mkdir -p dist/tiles',
      stdout: '',
      stderr: '',
      exitCode: 0,
      state: 'done',
    },
  },
]

const SECOND_PANE_LOG = [
  '❯ git status --short',
  ' M src/tiles/cache.ts',
  ' M src/tiles/loader.ts',
  '?? src/tiles/cache.test.ts',
  '',
  '❯ rg "evict" src/tiles',
  'src/tiles/cache.ts:48:  evictOldest(budget: number) {',
  'src/tiles/cache.test.ts:19:  test("evicts the oldest past the budget", () => {',
].join('\n')

function JourneyFace() {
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

/**
 * Retained left application rail: matches Theorem's exterior rail geometry so
 * reviewers verify the real rail + working panes composition without a global
 * Activity header or avatar column (BRIEF §3–4, PRES-04, PRES-05, PRES-10).
 */
function RetainedRail({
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
      data-design-id="retained-rail"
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
 * Second working pane opened beside the originating Pi agent workspace (PRES-05, PRES-07).
 * Demonstrates tight seams, shared typography, direct local input, and human-input fencing
 * where typing fences conflicting agent writes while selection/copy never fences.
 */
function SecondaryTerminalPane({
  onClose,
}: {
  onClose: () => void
}) {
  const [lines, setLines] = useState<string[]>([SECOND_PANE_LOG])
  const [inputValue, setInputValue] = useState('')
  const [fenced, setFenced] = useState(false)

  const handleSubmit = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const trimmed = inputValue.trim()
    if (!trimmed) return
    setLines((prev) => [...prev, `\n❯ ${trimmed}\n[executed in story-workspace/sh-2]`])
    setInputValue('')
  }

  return (
    <section
      aria-label="Secondary shell pane"
      data-slot="secondary-work-pane"
      data-terminal-type=""
      data-fenced={fenced ? 'true' : 'false'}
      data-design-id="secondary-work-pane"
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
            Shell · story-workspace/sh-2
          </span>
          <span className="truncate text-term-muted">
            {fenced
              ? 'Human typing · agent writes fenced'
              : 'Interactive · ready'}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {fenced && (
            <button
              type="button"
              data-handback-agent=""
              onClick={() => setFenced(false)}
              className="inline-flex min-h-7 cursor-pointer items-center rounded-md bg-term-raised px-2 text-xs text-term-bright transition-colors hover:bg-term-line/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
            >
              Hand back
            </button>
          )}
          <button
            type="button"
            aria-label="Close secondary pane"
            onClick={onClose}
            className="inline-flex min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-md text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
          >
            <Icon.Close className="size-3.5" />
          </button>
        </div>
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
          aria-label="Direct terminal input"
          placeholder="Type or paste into shell (fences agent writes until handback)…"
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

function PresenceJourneyFixture({
  initialPresentation = 'inline',
  initialCommand = 'live',
  initialSecondPane = false,
}: {
  initialPresentation?: Presentation
  initialCommand?: JourneyCommand['id']
  initialSecondPane?: boolean
}) {
  const [presentation, setPresentation] =
    useState<Presentation>(initialPresentation)
  const [activeId, setActiveId] = useState<JourneyCommand['id']>(initialCommand)
  const [secondPane, setSecondPane] = useState(initialSecondPane)
  const [finderOpen, setFinderOpen] = useState(false)
  const [composerDraft, setComposerDraft] = useState(
    'Follow up on cache eviction after the tile suite settles.',
  )
  const [workbenchEverMounted, setWorkbenchEverMounted] = useState(
    initialPresentation !== 'inline',
  )
  const scrollRef = useRef<HTMLDivElement>(null)
  const savedScrollTop = useRef(0)
  const returnFocusTarget = useRef<HTMLElement | null>(null)

  const active = useMemo(
    () =>
      JOURNEY_COMMANDS.find((item) => item.id === activeId) ??
      JOURNEY_COMMANDS[0],
    [activeId],
  )

  const openFromInline = (
    item: JourneyCommand,
    origin: HTMLElement | null,
    target: 'full' | 'drawer' = 'full',
  ) => {
    savedScrollTop.current = scrollRef.current?.scrollTop ?? 0
    returnFocusTarget.current = origin
    setActiveId(item.id)
    setWorkbenchEverMounted(true)
    setPresentation(target)
  }

  const returnToConversation = () => {
    setPresentation('inline')
    setFinderOpen(false)
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = savedScrollTop.current
      returnFocusTarget.current?.focus({ preventScroll: true })
    })
  }

  const full = presentation === 'full'
  const drawer = presentation === 'drawer'
  const showRetainedOutput = active.binding.mode !== 'interactive-terminal'

  return (
    <div
      data-slot="presence-journey"
      data-presentation={presentation}
      data-active-work-id={workIdentityKey(active.binding)}
      className="flex h-dvh w-full overflow-hidden bg-rail text-ink"
    >
      <RetainedRail
        workspaceFull={full}
        onReturnConversation={returnToConversation}
        onOpenWorkspace={() => {
          setWorkbenchEverMounted(true)
          setPresentation('full')
        }}
      />

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Conversation sheet stays mounted (hidden in full workspace) so draft, scroll,
            inline disclosure choice, and selections survive expansion and return (PRES-06, PRES-10). */}
        <div
          hidden={full}
          data-appearance-part="sheet-frame"
          data-design-id="conversation-sheet"
          className="relative m-[3px] flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-sheet shadow-sheet"
        >
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto px-6 py-6"
          >
            <div className="mx-auto flex max-w-2xl flex-col gap-5">
              <div className="rounded-xl bg-elevated px-4 py-3 text-sm text-ink">
                Run the tile cache tests, verify the Rust build, and ensure the
                output directory exists.
              </div>

              <div className="flex flex-col items-start gap-4 text-sm text-ink">
                <p className="text-ink-muted">
                  Running the tile test suite and verifying the workspace build:
                </p>
                {JOURNEY_COMMANDS.map((item) => (
                  <CommandTerminal
                    key={item.id}
                    command={item.binding.command}
                    state={item.binding.state}
                    stdout={item.binding.stdout}
                    stderr={item.binding.stderr}
                    exitCode={item.binding.exitCode}
                    binding={item.binding}
                    designId={`inline-command-${item.id}`}
                    onOpenWorkspace={(_, origin) =>
                      openFromInline(item, origin, 'full')
                    }
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Optional drawer overlays above the conversation composer with clearance preserved (DR-01). */}
          {drawer && (
            <section
              aria-label="Optional work drawer"
              data-design-id="optional-drawer"
              className="mx-3 mb-2 flex h-72 flex-col overflow-hidden rounded-xl border border-term-line bg-term-canvas text-term-ink shadow-xl"
            >
              <OriginatingWorkStrip
                binding={active.binding}
                revealStatus="revealed"
                onReturn={returnToConversation}
                onOpenBeside={() => {
                  setPresentation('full')
                  setSecondPane(true)
                }}
                secondPaneOpen={false}
              />
              <div className="min-h-0 flex-1 overflow-hidden">
                <RetainedCommandView binding={active.binding} className="h-full" />
              </div>
            </section>
          )}

          {/* Conversation composer stays visible and usable in inline & optional drawer views,
              with its draft preserved while outside the full workspace (PRES-04, PRES-06). */}
          <div
            data-appearance-part="composer"
            data-design-id="conversation-composer"
            className="mx-auto mb-4 w-full max-w-2xl px-6"
          >
            <div className="rounded-2xl border border-separator bg-composer p-3">
              <label htmlFor="journey-composer" className="sr-only">
                Message input
              </label>
              <textarea
                id="journey-composer"
                aria-label="Message input"
                rows={2}
                value={composerDraft}
                onChange={(event) => setComposerDraft(event.target.value)}
                className="w-full resize-none bg-transparent text-sm text-ink placeholder:text-ink-faint focus-visible:outline-none"
              />
              <div className="mt-1 flex items-center justify-between text-xs text-ink-muted">
                <span>Draft preserved across workspace transitions</span>
                <button
                  type="button"
                  onClick={() => {
                    setWorkbenchEverMounted(true)
                    setPresentation(drawer ? 'inline' : 'drawer')
                  }}
                  className="inline-flex min-h-7 cursor-pointer items-center rounded-md px-2 text-xs text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
                >
                  {drawer ? 'Close drawer' : 'Optional drawer'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Immersive full workspace: fills the entire content area beside the retained rail,
            with zero composer clearance, Pi agent-terminal treatment, tight 3px seams,
            single movable Theo presence, and optional second pane beside it (PRES-04..08). */}
        {workbenchEverMounted && (
          <div
            hidden={!full}
            data-workbench-placement={full ? 'full' : 'closed'}
            data-design-id="immersive-workspace"
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-term p-[3px]"
          >
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[6px] bg-term-canvas">
              <OriginatingWorkStrip
                binding={active.binding}
                revealStatus="revealed"
                onReturn={returnToConversation}
                onOpenBeside={() => setSecondPane((open) => !open)}
                secondPaneOpen={secondPane}
                onFindWork={() => setFinderOpen((open) => !open)}
                finderOpen={finderOpen}
              />

              <div className="relative flex min-h-0 flex-1 gap-[3px] bg-term p-[3px]">
                {/* Primary originating work pane: Pi agent terminal (real WASM Workbench)
                    + honest retained command output for non-PTY/completed records. */}
                <div
                  data-slot="primary-work-pane"
                  data-design-id="primary-work-pane"
                  className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[6px] bg-term-canvas"
                >
                  {showRetainedOutput && (
                    <RetainedCommandView
                      binding={active.binding}
                      className="max-h-52 shrink-0 border-b border-term-line"
                    />
                  )}
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <FixtureStory
                      id="presence-workbench-primary"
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
                      extra={full ? <JourneyFace /> : undefined}
                    />
                  </div>
                </div>

                {secondPane && (
                  <SecondaryTerminalPane onClose={() => setSecondPane(false)} />
                )}

                {/* On-demand Find work overlay: never a permanent side column. */}
                {finderOpen && (
                  <aside
                    aria-label="Find work"
                    data-design-id="workspace-finder"
                    className="absolute top-2 right-2 z-20 flex w-72 flex-col gap-1 rounded-lg border border-term-line bg-term p-2 text-xs text-term-ink shadow-xl"
                  >
                    <div className="flex items-center justify-between px-1 pb-1">
                      <span className="font-semibold text-term-bright">
                        Find work
                      </span>
                      <button
                        type="button"
                        onClick={() => setFinderOpen(false)}
                        className="inline-flex min-h-7 cursor-pointer items-center rounded px-1.5 text-term-muted hover:bg-term-raised hover:text-term-ink focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        Close
                      </button>
                    </div>
                    {JOURNEY_COMMANDS.map((item) => {
                      const current = item.id === active.id
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={current}
                          onClick={() => {
                            setActiveId(item.id)
                            setFinderOpen(false)
                          }}
                          className={cn(
                            'flex min-h-8 cursor-pointer flex-col items-start rounded-md px-2 py-1 text-left transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                            current && 'bg-term-raised text-term-bright',
                          )}
                        >
                          <span className="truncate font-mono">
                            ❯ {item.binding.command}
                          </span>
                          <span className="text-[11px] text-term-muted">
                            {item.binding.commandCallId} · {item.binding.mode}
                          </span>
                        </button>
                      )
                    })}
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

export function PresenceInlineJourneyStory() {
  return <PresenceJourneyFixture initialPresentation="inline" />
}

export function PresenceExpandedSingleStory() {
  return (
    <PresenceJourneyFixture
      initialPresentation="full"
      initialCommand="live"
      initialSecondPane={false}
    />
  )
}

export function PresenceExpandedSplitStory() {
  return (
    <PresenceJourneyFixture
      initialPresentation="full"
      initialCommand="live"
      initialSecondPane
    />
  )
}
