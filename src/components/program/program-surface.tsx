// SOURCING: @tanstack/react-query (load; saves as one scoped mutation queue),
// @tanstack/react-router (URL-synced representation state), SharedCanvasProvider,
// and the Computational Workbench 1.0 surfaces (ProgramCanvas, WorkbenchDock,
// WorkbenchOutputStage, ContextualInspector, ComputeMachinePopover).
//
// No permanent 384px right inspector, no default global top action strip, and no
// blocking bottom validation alert banner. The spatial workbench and live output
// take the full frame while the shared Theorem composer + quiet dock float cleanly.
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useDebouncedValue } from '@tanstack/react-pacer'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SharedCanvasProvider } from '@/components/canvas-host/shared-canvas-host'
import { Input } from '@/components/coss/input'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { Icon } from '@/components/icons'
import { SessionGraphSurface } from '@/components/sessions/session-graph-canvas'
import { useFloatingComposerInset } from '@/components/shell/composer-float'
import { useProjects } from '@/components/shell/projects'
import { spaceIdFor } from '@/lib/theorem/spaces'
import type { LoadedProgram, ProgramLayout } from '@/lib/program/api'
import {
  loadProgram,
  programKeys,
  saveProgram,
  validateEdge,
  validateProgram,
} from '@/lib/program/api'
import { lintProgram } from '@/lib/program/compute'
import type { LintDiagnostic, LintSeverity } from '@/lib/program/compute'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { layoutProgram } from '@/lib/program/flow'
import type { ProgramNodeData } from '@/lib/program/flow'
import { reattachProgramRun, stopFollowing } from '@/lib/program/run'
import { sameDocument, useProgramDoc } from '@/lib/program/store'
import { describeError } from '@/lib/theorem/client'
import { NativeToolError } from '@/lib/theorem/native'
import { parseScope, scopeParam } from '@/lib/theorem/sessions'
import type { SpacesSearch, WorkbenchRepresentation } from '@/routes/_chat/spaces'
import { ComputeMachinePopover } from './compute-machine-popover'
import { ContextualInspector } from './contextual-inspector'
import { GraphsHome } from './graphs-home'
import { ProgramCanvas } from './program-canvas'
import { ToolError } from './section'
import { useRunProgramAction, WorkbenchDock } from './workbench-dock'
import { WorkbenchOutputStage } from './workbench-output-stage'
import { useWorkbenchUi } from './workbench-ui'

/** What one save writes, taken when it is asked for. */
type SaveSnapshot = {
  program: ProgramDefinition
  layout: ProgramLayout
  nodeId: string | undefined
  definition: number
  still: () => boolean
}

/**
 * Edits save as they settle. Saves share one mutation scope, so they reach Theorem one
 * after another in the order they were asked for: the last edit is the last written,
 * and an older answer never lands after a newer one. `flush` saves at once whatever is
 * still waiting, for the moment the graph closes.
 */
function useAutosave() {
  const client = useQueryClient()
  const revision = useProgramDoc((doc) => doc.revision)
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined)
  const { mutate, error, reset } = useMutation({
    mutationKey: [...programKeys.all, 'save'],
    scope: { id: 'program-save' },
    mutationFn: (snapshot: SaveSnapshot) =>
      saveProgram(
        snapshot.program,
        snapshot.layout,
        // An earlier save in the queue may have given the open graph its id.
        snapshot.still() ? useProgramDoc.getState().nodeId : snapshot.nodeId,
      ),
    onSuccess: (saved, snapshot) => {
      void client.invalidateQueries({ queryKey: programKeys.list() })
      // A graph closed or replaced since keeps its own identity.
      if (!snapshot.still()) return
      useProgramDoc
        .getState()
        .saved(saved.node_id, saved.content_id, snapshot.definition)
    },
  })
  const save = useCallback(() => {
    const doc = useProgramDoc.getState()
    if (!doc.program) return
    reset()
    mutate({
      program: doc.program,
      layout: { ...doc.layout, nodes: doc.positions },
      nodeId: doc.nodeId,
      definition: doc.definitionRevision,
      still: sameDocument(),
    })
  }, [mutate, reset])
  useEffect(() => {
    if (revision === 0) return
    waiting.current = setTimeout(() => {
      waiting.current = undefined
      save()
    }, 700)
    return () => clearTimeout(waiting.current)
  }, [revision, save])
  const flush = useCallback(() => {
    if (waiting.current === undefined) return
    clearTimeout(waiting.current)
    waiting.current = undefined
    save()
  }, [save])
  return { error: error ? describeError(error) : undefined, flush }
}

const SEVERITY_ORDER: Array<LintSeverity> = ['error', 'warning', 'info']

/** Theorem lints the definition, so each finding lands on the node it names. */
function useProgramLint(nodeId: string) {
  const revision = useProgramDoc((doc) => doc.definitionRevision)
  const open = useProgramDoc((doc) => doc.program !== undefined)
  const [settled] = useDebouncedValue(revision, { wait: 500 })
  const lint = useQuery({
    queryKey: [...programKeys.all, 'lint', nodeId, settled],
    queryFn: () => lintProgram(useProgramDoc.getState().program!),
    enabled: open,
    retry: false,
  })
  useEffect(() => {
    if (!lint.data) return
    const byNode: Record<string, Array<LintDiagnostic>> = {}
    for (const diagnostic of lint.data.report.diagnostics) {
      ;(byNode[diagnostic.subject] ??= []).push(diagnostic)
    }
    useProgramDoc.getState().setDiagnostics(byNode)
  }, [lint.data])
}

/**
 * Whole-program validation follows the definition, not the layout: positions never
 * reach it. Anything short of Theorem's answer leaves the verdict undetermined.
 */
function useProgramValidation() {
  const revision = useProgramDoc((doc) => doc.definitionRevision)
  const open = useProgramDoc((doc) => doc.program !== undefined)
  const [settled] = useDebouncedValue(revision, { wait: 500 })
  useEffect(() => {
    const doc = useProgramDoc.getState()
    if (!doc.program) return
    let live = true
    doc.setVerdict(undefined)
    // Nothing on the canvas yet is a place to start, not a refusal.
    if (doc.program.nodes.length === 0) return
    validateProgram(doc.program)
      .then(() => {
        if (live) useProgramDoc.getState().setVerdict({ status: 'valid' })
      })
      .catch((failure: unknown) => {
        if (!live) return
        const answer =
          failure instanceof NativeToolError
            ? (failure.answer as { refusal?: { node_ids?: Array<string> } })
            : undefined
        useProgramDoc.getState().setVerdict({
          status: 'refused',
          code: failure instanceof NativeToolError ? failure.code : undefined,
          message: describeError(failure),
          nodeIds: answer?.refusal?.node_ids ?? [],
        })
      })
    return () => {
      live = false
    }
  }, [settled, open])
}

/** Quiet top-left Space / Canvas title breadcrumb with Space assignment & inline rename. */
function WorkbenchBreadcrumb() {
  const program = useProgramDoc((doc) => doc.program)
  const setIdentity = useProgramDoc((doc) => doc.setIdentity)
  const setSpaceMembership = useProgramDoc((doc) => doc.setSpaceMembership)
  const projects = useProjects()
  const saving = useIsMutating({ mutationKey: [...programKeys.all, 'save'] }) > 0

  const [draftName, setDraftName] = useState(program?.name ?? '')
  const [seenName, setSeenName] = useState(program?.name ?? '')
  if (program && seenName !== program.name) {
    setSeenName(program.name)
    setDraftName(program.name)
  }

  if (!program) return null

  const projectId =
    typeof program.metadata.project_id === 'string'
      ? program.metadata.project_id
      : undefined
  const spaceTitle = projects.data?.find((p) => p.projectId === projectId)?.title
  const availableSpaces = projects.data ?? []

  return (
    <nav
      aria-label="Canvas"
      data-slot="workbench-breadcrumb"
      className="pointer-events-auto flex max-w-[min(440px,62vw)] items-center gap-1 rounded-lg border border-separator/75 bg-raised/88 px-2.5 py-1 text-xs shadow-xs backdrop-blur-md"
    >
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label="Assign canvas to a Space"
              title="Change Space or make canvas free"
              className="inline-flex max-w-36 shrink-0 items-center gap-1 rounded px-1 py-0.5 text-xs text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            />
          }
        >
          <span className="truncate">{spaceTitle ?? 'Free canvas'}</span>
          <Icon.ChevronDown aria-hidden="true" className="size-3 shrink-0 opacity-70" />
        </MenuTrigger>
        <MenuPopup side="bottom" align="start" sideOffset={6} className="min-w-44">
          <MenuItem
            disabled={!projectId}
            onClick={() =>
              setSpaceMembership({ projectId: undefined, spaceId: undefined })
            }
          >
            <Icon.Canvas className="size-3.5" />
            Free canvas (ungrouped)
          </MenuItem>
          {availableSpaces.length > 0 && <MenuSeparator />}
          {availableSpaces.map((space) => (
            <MenuItem
              key={space.projectId}
              disabled={space.projectId === projectId}
              onClick={() =>
                setSpaceMembership({
                  projectId: space.projectId,
                  spaceId: spaceIdFor(space.projectId),
                })
              }
            >
              <Icon.Spaces className="size-3.5" />
              <span className="truncate">{space.title}</span>
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
      <Icon.ChevronRight
        aria-hidden="true"
        className="size-3 shrink-0 text-ink-faint"
      />
      <Input
        unstyled
        aria-label="Canvas title"
        value={draftName}
        onChange={(event) => setDraftName(event.target.value)}
        onBlur={() => {
          const trimmed = draftName.trim()
          if (trimmed && trimmed !== program.name) {
            setIdentity({ name: trimmed })
          } else {
            setDraftName(program.name)
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            setDraftName(program.name)
            event.currentTarget.blur()
          }
        }}
        className="min-w-24 max-w-56 flex-1 [&_input]:h-6 [&_input]:rounded [&_input]:px-1 [&_input]:text-xs [&_input]:font-medium [&_input]:text-ink [&_input]:focus-visible:outline-2 [&_input]:focus-visible:outline-focus"
      />
      {saving && (
        <span className="shrink-0 text-[11px] text-ink-faint">Saving…</span>
      )}
    </nav>
  )
}

function OpenProgramInner({
  extras,
  saveError,
}: {
  extras: Record<string, Partial<ProgramNodeData>>
  saveError?: string
}) {
  const search = useSearch({ strict: false }) as SpacesSearch
  const navigate = useNavigate()
  const program = useProgramDoc((doc) => doc.program)!
  const openId = useProgramDoc((doc) => doc.nodeId)
  const inspectorOpen = useWorkbenchUi((s) => s.inspectorOpen)
  const inspectorPinned = useWorkbenchUi((s) => s.inspectorPinned)
  const toggleInspector = useWorkbenchUi((s) => s.toggleInspector)
  const closeInspector = useWorkbenchUi((s) => s.closeInspector)
  const togglePin = useWorkbenchUi((s) => s.togglePin)
  const outputFocusNonce = useWorkbenchUi((s) => s.outputFocusNonce)
  const runNonce = useWorkbenchUi((s) => s.runNonce)
  const { triggerRun, running } = useRunProgramAction()
  const composerInset = useFloatingComposerInset(14)

  const representation: WorkbenchRepresentation =
    search.mode === 'split' || search.mode === 'output' ? search.mode : 'graph'

  const setRepresentation = useCallback(
    (next: WorkbenchRepresentation) => {
      void navigate({
        to: '/spaces',
        search: (prev) => ({
          ...(prev as SpacesSearch),
          mode: next === 'graph' ? undefined : next,
        }),
        replace: true,
      })
    },
    [navigate],
  )

  // Jumping from a node's inline preview ("View output") smoothly opens Split view.
  const seenFocusNonce = useRef(outputFocusNonce)
  useEffect(() => {
    if (outputFocusNonce === seenFocusNonce.current) return
    seenFocusNonce.current = outputFocusNonce
    if (representation === 'graph') {
      setRepresentation('split')
    }
  }, [outputFocusNonce, representation, setRepresentation])

  // Keyboard run shortcut (Cmd/Ctrl+Enter) routes through the canonical Run action.
  const seenRunNonce = useRef(runNonce)
  useEffect(() => {
    if (runNonce === seenRunNonce.current) return
    seenRunNonce.current = runNonce
    if (!running) triggerRun()
  }, [runNonce, running, triggerRun])

  const canvasId = openId ?? `program:${program.name}`
  const canvasViewId = `program-view:${canvasId}`
  const hasSpatialGpuNodes = program.nodes.some((n) =>
    n.block_id.startsWith('theorem.spatial.'),
  )
  const stageBottomPadding = composerInset.visible
    ? Math.round(composerInset.bottomPx + 74)
    : 76

  return (
    <div
      data-slot="computational-workbench"
      data-representation={representation}
      className="@container relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-sheet"
    >
      {/* Quiet top corner overlays — zero global action strip */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-2">
        <WorkbenchBreadcrumb />
        <div className="pointer-events-auto flex items-center gap-1.5">
          <ComputeMachinePopover
            variant="pill"
            highlightWhenEmpty={hasSpatialGpuNodes}
          />
        </div>
      </div>

      {/* Interchangeable primary representations: Graph | Split | Output */}
      <div
        className={
          representation === 'split'
            ? 'grid min-h-0 flex-1 grid-cols-1 @[880px]:grid-cols-[minmax(0,1.2fr)_minmax(340px,1fr)]'
            : 'relative flex min-h-0 flex-1 flex-col'
        }
      >
        {representation !== 'output' && (
          <div className="relative min-h-0 min-w-0 flex-1">
            <ProgramCanvas extras={extras} />
          </div>
        )}

        {representation !== 'graph' && (
          <div
            data-slot="workbench-output-pane"
            style={{ paddingBottom: `${stageBottomPadding}px` }}
            className={
              representation === 'split'
                ? 'flex min-h-0 min-w-0 flex-col border-t border-separator bg-sheet pt-12 @[880px]:border-t-0 @[880px]:border-l'
                : 'mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col pt-12'
            }
          >
            <WorkbenchOutputStage onRun={triggerRun} running={running} />
          </div>
        )}
      </div>

      {/* Single quiet shared workbench dock floating dynamically above the Theorem composer */}
      <WorkbenchDock
        representation={representation}
        onChangeRepresentation={setRepresentation}
        inspectorOpen={inspectorOpen}
        onToggleInspector={toggleInspector}
        canvasViewId={canvasViewId}
        saveError={saveError}
      />

      {/* Contextual floating inspector — closed at rest, opens on demand */}
      <ContextualInspector
        open={inspectorOpen}
        pinned={inspectorPinned}
        onClose={closeInspector}
        onTogglePin={togglePin}
        onOpenSplit={() => setRepresentation('split')}
        onRun={triggerRun}
        running={running}
      />
    </div>
  )
}

function OpenProgram({ nodeId }: { nodeId: string }) {
  const loaded = useQuery({
    queryKey: programKeys.load(nodeId),
    queryFn: () => loadProgram(nodeId),
    // The open document owns the program once it is on the canvas.
    refetchOnWindowFocus: false,
  })
  const program = useProgramDoc((doc) => doc.program)
  const openId = useProgramDoc((doc) => doc.nodeId)
  const receipt = useProgramDoc((doc) => doc.receipt)
  const pins = useProgramDoc((doc) => doc.layout.pins)
  const diagnostics = useProgramDoc((doc) => doc.diagnostics)
  const proposal = useProgramDoc((doc) => doc.proposal)
  const { error: saveError, flush } = useAutosave()
  const verdict = useProgramDoc((doc) => doc.verdict)
  useProgramLint(nodeId)
  useProgramValidation()

  // Reset inspector to closed-at-rest whenever opening a different canvas.
  useEffect(() => {
    useWorkbenchUi.getState().reset()
    return () => useWorkbenchUi.getState().reset()
  }, [nodeId])

  const applied = useRef<LoadedProgram>(undefined)
  useEffect(() => {
    const answer = loaded.data
    // A cached copy waits for the fresh one, so nothing is edited on a stale graph.
    if (!answer || loaded.isFetching || answer === applied.current) return
    // Definition edits not saved yet are newer than any copy fetched before they land;
    // autosave writes them. A compound change or a fresh start has nothing pending.
    const pending = () => {
      const doc = useProgramDoc.getState()
      return (
        doc.nodeId === answer.node_id &&
        doc.definitionRevision > doc.savedDefinition
      )
    }
    if (pending()) {
      applied.current = answer
      return
    }
    let live = true
    void layoutProgram(answer.program, answer.layout).then((positions) => {
      if (!live) return
      applied.current = answer
      if (pending()) return
      useProgramDoc.getState().open(answer, positions)
      if (answer.layout?.last_run_id) {
        void reattachProgramRun(answer.layout.last_run_id)
      }
      const byId = new Map(answer.program.nodes.map((node) => [node.id, node]))
      void Promise.all(
        answer.program.edges.map(async (edge) => {
          const producer = byId
            .get(edge.from_node)
            ?.outputs.find((port) => port.id === edge.from_port)
          const consumer = byId
            .get(edge.to_node)
            ?.inputs.find((port) => port.id === edge.to_port)
          if (!producer || !consumer) return undefined
          return [edge.id, await validateEdge(producer, consumer)] as const
        }),
      ).then((pairs) => {
        if (live) {
          useProgramDoc
            .getState()
            .setVerdicts(
              Object.fromEntries(pairs.filter((pair) => pair !== undefined)),
            )
        }
      })
    })
    return () => {
      live = false
    }
  }, [loaded.data, loaded.isFetching])

  useEffect(
    () => () => {
      flush()
      stopFollowing()
      useProgramDoc.getState().close()
    },
    [flush],
  )

  const extras = useMemo(() => {
    const out: Record<string, Partial<ProgramNodeData>> = {}
    for (const id of Object.keys(pins ?? {})) out[id] = { pinned: true }
    for (const inspection of Object.values(receipt?.inspections ?? {})) {
      out[inspection.node_id] = {
        ...out[inspection.node_id],
        pinned: inspection.pinned || out[inspection.node_id]?.pinned,
        stale: inspection.stale,
      }
    }
    for (const [id, found] of Object.entries(diagnostics)) {
      out[id] = {
        ...out[id],
        lint: SEVERITY_ORDER.find((severity) =>
          found.some((diagnostic) => diagnostic.severity === severity),
        ),
      }
    }
    if (verdict?.status === 'refused') {
      const unknown = verdict.code === 'program_unknown_block'
      for (const id of verdict.nodeIds) {
        out[id] = { ...out[id], refused: true, unknown }
      }
    }
    if (proposal?.diff) {
      for (const id of proposal.diff.node_ids_only_in_left) {
        out[id] = { ...out[id], proposed: 'removed' }
      }
      for (const id of proposal.diff.changed_node_ids) {
        out[id] = { ...out[id], proposed: 'changed' }
      }
    }
    return out
  }, [pins, receipt, diagnostics, verdict, proposal])

  if (loaded.isError) {
    return (
      <div className="p-6">
        <ToolError error={loaded.error} />
      </div>
    )
  }
  if (!program || openId !== nodeId) {
    return (
      <div
        aria-busy="true"
        className="flex h-full items-center justify-center text-sm text-ink-muted"
      >
        Opening canvas…
      </div>
    )
  }

  return (
    <SharedCanvasProvider>
      <OpenProgramInner extras={extras} saveError={saveError} />
    </SharedCanvasProvider>
  )
}

export function ProgramSurface() {
  const search = useSearch({ strict: false }) as SpacesSearch
  // A session graph opens on the same canvas as the programs (lib/theorem/sessions).
  if (search.view)
    return (
      <SessionGraphSurface key={`view:${search.view}`} viewId={search.view} />
    )
  const scope = parseScope(search.sessions)
  if (scope)
    return <SessionGraphSurface key={scopeParam(scope)} scope={scope} />
  const nodeId = search.program
  return nodeId ? <OpenProgram key={nodeId} nodeId={nodeId} /> : <GraphsHome />
}
