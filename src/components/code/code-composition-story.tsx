// SOURCING: the Code mode's own page path (pages/mode-page ModeSurface over @puckeditor/core Render, the built-in Code modules, PageRuntimeProvider), the real Ratzilla panels (PanelSurface over loadWasm().mount_panel) answered by the stories' fixture host through PanelAdapterContext, and the Review fixture from code-review-story. Stories for IDE-068 / TR-I04-03: the /code composition split four ways, the same instances moved to other regions, and a history snapshot opened read-only then the current file revealed. No upstream story tool: these render inside the app's providers like every other story here.
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useFollow } from '@/components/ide/follow'
import { ModeSurface } from '@/components/pages/mode-page'
import { PageRuntimeProvider } from '@/components/pages/page-runtime'
import { useActiveProject } from '@/components/shell/projects'
import { PanelAdapterContext } from '@/components/workbench/panel-surface'
import type { PanelAdapterFactory } from '@/components/workbench/panel-surface'
import {
  createFixtureAccounts,
  createFixtureHost,
} from '@/components/workbench/fixture-host'
import { WORKSPACE } from '@/components/workbench/fixtures'
import { EVERY_TOOL } from '@/components/workbench/workbench-story'
import type { LayoutData } from '@/lib/modules/contract'
import {
  CODE_TEMPLATE,
  modePagePath,
  pageFromTemplate,
} from '@/lib/modules/templates'
import type { ModePageSource } from '@/lib/modules/store'
import type { Search, SearchPage } from '@/lib/workbench/search/search'
import { accepted } from '@/lib/workbench/environment/result'
import type {
  PanelContinuityRecord,
  WorkspaceRuntime,
} from '@/lib/workbench/workspace-runtime'
import { WorkspaceRuntimeContext } from '@/lib/workbench/workspace-runtime'
import { createStoryFixture } from './code-review-story'
import { WATCH_PATH, fixtureIntelligence } from './dependency-watch-fixture'
import type { FixtureWatch } from './dependency-watch-fixture'
import { PreparedIntelligenceContext } from './prepared-evidence'
import {
  SearchEverywhere,
  SearchEverywhereChord,
  useEverywhereProviders,
  useSearchEverywhere,
} from './search-everywhere'

/** The account the story runtime is scoped to; with the active project it makes the runtime's key. */
const STORY_ACCOUNT = 'story-account'

/** `src/main.rs` as it was one commit ago: what the history snapshot shows (the fixture host holds the current text). */
const MAIN_AT_PARENT = 'fn main() {\n    println!("hi");\n}\n'
/**
 * The manifest the split story opens from Files and drafts in: a source file, so the Editor itself owns it and
 * sends every keystroke to the documents owner (a Markdown file opens in the Markdown panel instead).
 */
export const DRAFT_PATH = 'Cargo.toml'
const DRAFT_TEXT = '[package]\nname = "story"\nversion = "0.1.0"\n'
const STORY_DOCUMENTS = { [DRAFT_PATH]: DRAFT_TEXT }
export const HISTORY_REVISION = 'HEAD~1'
export const HISTORY_PATH = 'src/main.rs'

type Placed = { type: string; props: { id: string } & Record<string, unknown> }

const conversation: Placed = {
  type: 'theorem.conversation',
  props: { id: 'conversation', title: 'Conversation', v: 1 },
}
const attach = { added: [{ to: { instance: 'conversation', action: 'attach' } }] }
const editor: Placed = {
  type: 'theorem.code.editor',
  props: { id: 'editor', title: 'Editor', v: 1, path: 'src/main.rs', on: attach },
}
const review: Placed = {
  type: 'theorem.code.review',
  props: {
    id: 'review',
    title: 'Review',
    v: 1,
    on: {
      ...attach,
      editFile: [{ to: { instance: 'editor', action: 'open' } }],
      inspectHistorical: [{ to: { instance: 'editor', action: 'reveal' } }],
    },
  },
}
const files: Placed = {
  type: 'theorem.code.files',
  props: {
    id: 'files',
    title: 'Files',
    v: 1,
    on: { opened: [{ to: { instance: 'editor', action: 'open' } }] },
  },
}
const terminal: Placed = {
  type: 'theorem.code.terminal',
  props: { id: 'terminal', title: 'Terminal', v: 1, autoStart: true, session: '' },
}

const split = (
  id: string,
  direction: 'row' | 'column',
  ratio: number,
  first: Placed[],
  second: Placed[],
): Placed => ({
  type: 'theorem.split',
  props: { id, direction, ratio, fixed: 'none', size: 420, fold: false, height: 560, first, second },
})

/**
 * The conversation beside the four Code panels, each in a region of its own: Editor and Review above,
 * Files and Terminal below. The instances are the Code template's (`editor`, `review`, `files`, plus a
 * terminal), with the template's connections.
 */
export const SPLIT_LAYOUT: LayoutData = {
  root: { props: { fill: true, frames: 'flush' } },
  content: [
    split('coding-split', 'row', 34, [conversation], [
      split('panels', 'column', 58, [split('top', 'row', 55, [editor], [review])], [
        split('bottom', 'row', 40, [files], [terminal]),
      ]),
    ]),
  ],
}

/** The same instances moved: Terminal and Files take the top, Review and Editor the bottom, swapped side for side. */
export const MOVED_LAYOUT: LayoutData = {
  root: { props: { fill: true, frames: 'flush' } },
  content: [
    split('coding-split', 'row', 34, [conversation], [
      split('panels', 'column', 42, [split('top', 'row', 60, [terminal], [files])], [
        split('bottom', 'row', 45, [review], [editor]),
      ]),
    ]),
  ],
}

const sourceOf = (layout: LayoutData, hash: string): ModePageSource => ({
  path: modePagePath('code'),
  page: pageFromTemplate({ layout }, 'Code'),
  hash,
  template: false,
})

/**
 * The search owner over the story's documents: one complete page per query, every line holding the query, as
 * the host's text search answers. What the text provider reads in Search Everywhere.
 */
function createStorySearch(documents: Record<string, string>): Search {
  const listeners = new Set<(page: SearchPage) => void>()
  let next = 0
  return {
    workspaceId: WORKSPACE,
    query: async ({ requestId, query }) => {
      const id = `story-search-${(next += 1)}`
      const needle = query.toLowerCase()
      const rows = Object.entries(documents).flatMap(([path, text]) =>
        text.split('\n').flatMap((line, index) => {
          const at = needle ? line.toLowerCase().indexOf(needle) : -1
          return at < 0
            ? []
            : [{ path, line: index + 1, text: line, matches: [{ start: at, end: at + needle.length }] }]
        }),
      )
      setTimeout(() => {
        for (const listener of [...listeners])
          listener({
            id,
            rows,
            skipped: 0,
            state: 'complete',
            readAt: { workspaceId: WORKSPACE, generation: 1 },
            encoding: 'utf16_code_units',
          })
      }, 0)
      return accepted({ workspaceId: WORKSPACE, requestId }, { id })
    },
    cancel: async ({ requestId, id }) => accepted({ workspaceId: WORKSPACE, requestId }, { id }),
    onPage: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dropped: () => 0,
    dispose: () => listeners.clear(),
  }
}

/**
 * One account- and workspace-scoped runtime for the story's project, as `acquireWorkspaceRuntime` would hand
 * every panel: one key, one continuity map, one Review owner set. The Rust panels' owners are the fixture host
 * (one per mounted panel, all over one shared documents state), so the services `createAdapter` would read are
 * not built here.
 */
function createStoryRuntime(
  projectId: string,
  documents: Record<string, string>,
): WorkspaceRuntime {
  const fixture = createStoryFixture()
  const continuity = new Map<string, PanelContinuityRecord>()
  const answers = { workspaceId: WORKSPACE, requestId: 'story-show' }
  const lease = {
    on: () => {},
    onReconnected: () => {},
    release: () => {},
  }
  return {
    key: `${STORY_ACCOUNT}\0${projectId}`,
    account: STORY_ACCOUNT,
    projectId,
    workspaceId: WORKSPACE,
    environment: {
      workspaceId: WORKSPACE,
      identity: { workspaceId: WORKSPACE },
      subscribe: () => () => {},
      acquireLive: () => lease,
    },
    documents: fixture.documents,
    delegations: fixture.delegations,
    search: createStorySearch(documents),
    scm: {
      ...fixture.scm,
      // The history the editor reveals: the path's text at a named revision.
      show: async ({ path, reference }: { path: string; reference: string }) =>
        accepted(answers, {
          path,
          reference: String(reference),
          exists: path === HISTORY_PATH,
          text: path === HISTORY_PATH ? MAIN_AT_PARENT : '',
        }),
    },
    getPanelContinuity: (key: string) => continuity.get(key),
    setPanelContinuity: (
      key: string,
      patch: Partial<Omit<PanelContinuityRecord, 'updatedAt'>>,
    ) => continuity.set(key, { ...continuity.get(key), ...patch, updatedAt: 0 }),
    clearPanelContinuity: (key: string) => continuity.delete(key),
    onLayoutStatus: () => () => {},
    onAccountRetired: () => () => {},
    retired: false,
    release: () => {},
  } as unknown as WorkspaceRuntime
}

/**
 * Pending until every shown Rust panel has drawn into its grid (a panel in a hidden tab does not draw), the
 * Code modules have mounted, and `extra` says it is done.
 */
function usePanelsDrawn(extra = true) {
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    if (drawn) return
    const timer = setInterval(() => {
      if (!document.querySelector('[data-code-module]')) return
      const grids = [
        ...document.querySelectorAll<HTMLElement>('[data-ratzilla-panel] [data-terminal-grid]'),
      ].filter((grid) => grid.checkVisibility())
      if (grids.every((grid) => grid.childElementCount > 0)) setDrawn(true)
    }, 100)
    return () => clearInterval(timer)
  }, [drawn])
  return drawn && extra
}

function CodeCompositionStage({
  layout,
  moved,
  onRuntime,
  ready = true,
  documents = STORY_DOCUMENTS,
  children,
}: {
  layout: LayoutData
  /** The arrangement a story control saves "from Pages" while the story runs. */
  moved?: LayoutData
  onRuntime?: (runtime: WorkspaceRuntime) => void
  ready?: boolean
  /** The workspace's files as the fixture host and the search owner hold them. */
  documents?: Record<string, string>
  /** Drawn over the page inside the runtime, as /code draws Search Everywhere. */
  children?: ReactNode
}) {
  const { project } = useActiveProject()
  const projectId = project?.projectId
  const runtime = useMemo(
    () => (projectId ? createStoryRuntime(projectId, documents) : undefined),
    [projectId, documents],
  )
  const [accounts] = useState(createFixtureAccounts)
  const factory = useMemo<PanelAdapterFactory>(
    () =>
      ({ dispatch }) =>
        createFixtureHost(dispatch, {
          granted: EVERY_TOOL,
          terminal: true,
          shared: accounts,
          documents,
        }),
    [accounts, documents],
  )
  const [source, setSource] = useState(() => sourceOf(layout, 'story-1'))
  useEffect(() => {
    if (runtime) onRuntime?.(runtime)
  }, [runtime, onRuntime])
  const drawn = usePanelsDrawn(ready)
  if (!runtime) return <div data-story-pending="" />
  return (
    <div className="relative h-dvh" {...(drawn ? {} : { 'data-story-pending': '' })}>
      <WorkspaceRuntimeContext.Provider value={runtime}>
        <PanelAdapterContext.Provider value={factory}>
          <PageRuntimeProvider>
            <ModeSurface source={source} />
            {children}
          </PageRuntimeProvider>
        </PanelAdapterContext.Provider>
      </WorkspaceRuntimeContext.Provider>
      {moved ? (
        <div data-story-controls="" className="absolute right-0 bottom-0 flex opacity-0">
          {/* Not part of the product: the arrangement saved in Pages from another window, so the mode offers "Show it". */}
          <button
            type="button"
            tabIndex={-1}
            data-story-control="save-moved"
            onClick={() => setSource(sourceOf(moved, 'story-2'))}
          >
            save-moved
          </button>
        </div>
      ) : null}
    </div>
  )
}

/**
 * The composition stories are not about prepared evidence: Review reads an owner with no watch bound, so the
 * story never reaches the network and draws the same Review every time.
 */
const NO_WATCH = fixtureIntelligence('none')

/** The /code composition with Editor, Review, Files and Terminal each in its own region beside the conversation. */
export function CodeCompositionSplitStory() {
  return (
    <PreparedIntelligenceContext.Provider value={NO_WATCH}>
      <CodeCompositionStage layout={SPLIT_LAYOUT} moved={MOVED_LAYOUT} />
    </PreparedIntelligenceContext.Provider>
  )
}

/** The same composition after its panels were moved to other regions. */
export function CodeCompositionMovedStory() {
  return (
    <PreparedIntelligenceContext.Provider value={NO_WATCH}>
      <CodeCompositionStage layout={MOVED_LAYOUT} />
    </PreparedIntelligenceContext.Provider>
  )
}

/**
 * The Code template (the conversation beside the tabbed panels) with a history snapshot of `src/main.rs`
 * revealed through the Follow bridge: the Editor shows it read-only. The bridge's answer is kept on the
 * page (`data-story-reveal`) so an oracle can read which view took it.
 */
export function CodeCompositionHistoryStory() {
  const [projectId, setProjectId] = useState<string>()
  const [ack, setAck] = useState<string>()
  const asked = useRef(false)
  useEffect(() => {
    if (!projectId || asked.current) return
    const timer = setInterval(() => {
      if (asked.current || useFollow.getState().handlers.length === 0) return
      asked.current = true
      clearInterval(timer)
      void useFollow
        .getState()
        .requestReveal({
          kind: 'file',
          workspaceId: WORKSPACE,
          projectId,
          path: HISTORY_PATH,
          revision: HISTORY_REVISION,
          historical: true,
        })
        .then((answer) => setAck(JSON.stringify(answer ?? null)))
    }, 50)
    return () => clearInterval(timer)
  }, [projectId])
  return (
    <div data-story-reveal={ack ?? ''}>
      <PreparedIntelligenceContext.Provider value={NO_WATCH}>
        <CodeCompositionStage
          layout={CODE_TEMPLATE.layout}
          onRuntime={(runtime) => setProjectId(runtime.projectId)}
          ready={Boolean(ack)}
        />
      </PreparedIntelligenceContext.Provider>
    </div>
  )
}

/** The manifest the prepared-intelligence stories search and open: the dependencies the watch is about. */
const MANIFEST_DOCUMENTS = {
  [WATCH_PATH]:
    '[package]\nname = "story"\nversion = "0.1.0"\n\n[dependencies]\nserde = "1"\nserde_json = "1"\n',
}

/** Pending until every provider has answered the picker's query. */
function useProvidersAnswered() {
  const [answered, setAnswered] = useState(false)
  useEffect(() => {
    if (answered) return
    const timer = setInterval(() => {
      const providers = [...document.querySelectorAll('[data-search-everywhere] [data-provider]')]
      if (providers.length > 0 && providers.every((p) => p.getAttribute('data-provider-state') !== 'loading'))
        setAnswered(true)
    }, 50)
    return () => clearInterval(timer)
  }, [answered])
  return answered
}

/** Search Everywhere as /code mounts it, over the story runtime's search owner and the given watch fixture. */
function StorySearchEverywhere() {
  const runtime = useContext(WorkspaceRuntimeContext)
  const providers = useEverywhereProviders(runtime?.search)
  // Opened once the page has drawn and the conversation's composer has taken its focus, as a person opens it.
  const drawn = usePanelsDrawn()
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (!drawn || settled) return
    const since = Date.now()
    const timer = setInterval(() => {
      if (document.activeElement?.closest('[aria-label="Message input"]') || Date.now() - since > 1500)
        setSettled(true)
    }, 50)
    return () => clearInterval(timer)
  }, [drawn, settled])
  useEffect(() => {
    if (!settled) return
    useSearchEverywhere.getState().setOpen(true)
    return () => useSearchEverywhere.getState().setOpen(false)
  }, [settled])
  if (!runtime) return null
  return (
    <>
      <SearchEverywhereChord />
      <SearchEverywhere
        workspaceId={runtime.workspaceId}
        projectId={runtime.projectId}
        providers={providers}
        initialQuery="serde"
      />
    </>
  )
}

function SearchEverywhereStage({ watch }: { watch: FixtureWatch }) {
  const intelligence = useMemo(() => fixtureIntelligence(watch), [watch])
  const answered = useProvidersAnswered()
  return (
    <PreparedIntelligenceContext.Provider value={intelligence}>
      <CodeCompositionStage layout={CODE_TEMPLATE.layout} documents={MANIFEST_DOCUMENTS} ready={answered}>
        <StorySearchEverywhere />
      </CodeCompositionStage>
    </PreparedIntelligenceContext.Provider>
  )
}

/**
 * Search Everywhere open over the Code template with the query `serde`: the text hits in the manifest and the
 * maintained results the dependency watch committed for it, each with its source evidence.
 */
export function CodeSearchEverywhereStory() {
  return <SearchEverywhereStage watch="fresh" />
}

/** The same search with the maintained provider refused by the owner: its failure shown in place, text hits kept. */
export function CodeSearchEverywhereProviderFailedStory() {
  return <SearchEverywhereStage watch="refused" />
}

const diagnostics: Placed = {
  type: 'theorem.code.diagnostics',
  props: { id: 'diagnostics', title: 'Diagnostics', v: 1 },
}

/**
 * The conversation beside Review, with Diagnostics under it: Review's prepared evidence has room, and the
 * Diagnostics panel is on screen to show it holds none of it.
 */
const REVIEW_LAYOUT: LayoutData = {
  root: { props: { fill: true, frames: 'flush' } },
  content: [
    split('coding-split', 'row', 34, [conversation], [
      split('review-diagnostics', 'column', 72, [review], [diagnostics]),
    ]),
  ],
}

/** Pending until Review's prepared evidence has read the owner. */
function useEvidenceRead() {
  const [read, setRead] = useState(false)
  useEffect(() => {
    if (read) return
    const timer = setInterval(() => {
      if (document.querySelector('[data-prepared-evidence] [data-watch]')) setRead(true)
    }, 50)
    return () => clearInterval(timer)
  }, [read])
  return read
}

function PreparedEvidenceStage({ watch }: { watch: FixtureWatch }) {
  const intelligence = useMemo(() => fixtureIntelligence(watch), [watch])
  const read = useEvidenceRead()
  return (
    <PreparedIntelligenceContext.Provider value={intelligence}>
      <CodeCompositionStage layout={REVIEW_LAYOUT} documents={MANIFEST_DOCUMENTS} ready={read} />
    </PreparedIntelligenceContext.Provider>
  )
}

/** Review with the watch on the manifest current: rows, receipt, basis and limits, and Run now. */
export function CodeReviewPreparedEvidenceFreshStory() {
  return <PreparedEvidenceStage watch="fresh" />
}

/** Review with the watch stale (a source changed after the commit); Run now commits a new explicit receipt. */
export function CodeReviewPreparedEvidenceStaleStory() {
  return <PreparedEvidenceStage watch="stale" />
}

/** Review for an account whose scope does not reach the watch: the refusal, and no data. */
export function CodeReviewPreparedEvidenceRefusedStory() {
  return <PreparedEvidenceStage watch="refused" />
}
