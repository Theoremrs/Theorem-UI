// SOURCING: @tanstack/react-query (load; saves as one scoped mutation queue),
// @tanstack/react-router (URL-synced representation state), SharedCanvasProvider,
// and the Computational Workbench 1.0 surfaces (ProgramCanvas, WorkbenchDock,
// WorkbenchOutputStage, ContextualInspector, ComputeMachinePopover).
//
// No permanent 384px right inspector, no default global top action strip, and no
// blocking bottom validation alert banner. The spatial workbench and live output
// take the full frame while the shared Theorem composer + quiet dock float cleanly.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useDebouncedValue } from '@tanstack/react-pacer'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { SharedCanvasProvider } from '@/components/canvas-host/shared-canvas-host'
import { SessionGraphSurface } from '@/components/sessions/session-graph-canvas'
import { useFloatingComposerInset } from '@/components/shell/composer-float'
import type { LoadedProgram, ProgramLayout } from '@/lib/program/api'
import {
  loadProgram,
  programKeys,
  saveProgram,
  validateEdge,
  validateProgram,
} from '@/lib/program/api'
import type { LintSeverity } from '@/lib/program/compute'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { layoutProgram } from '@/lib/program/flow'
import type { ProgramNodeData } from '@/lib/program/flow'
import {
  computeNodeInputSignatures,
  evaluateNodeFreshness,
} from '@/lib/program/freshness'
import { reattachProgramRun, stopFollowing } from '@/lib/program/run'
import { sameDocument, useProgramDoc } from '@/lib/program/store'
import { describeError } from '@/lib/theorem/client'
import { NativeToolError } from '@/lib/theorem/native'
import { parseScope, scopeParam } from '@/lib/theorem/sessions'
import type { SpacesSearch, WorkbenchRepresentation } from '@/routes/_chat/spaces'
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

  // Cmd/Ctrl+Z (Undo) & Cmd/Ctrl+Shift+Z (Redo) for canvas mutations.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      if (event.key.toLowerCase() !== 'z') return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      if (event.shiftKey) useProgramDoc.getState().redo()
      else useProgramDoc.getState().undo()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const canvasId = openId ?? `program:${program.name}`
  const canvasViewId = `program-view:${canvasId}`
  const stageBottomPadding = composerInset.visible
    ? Math.round(composerInset.bottomPx + 74)
    : 76
  const dockInspectorBesideStage = inspectorOpen && representation !== 'graph'

  return (
    <div
      data-slot="computational-workbench"
      data-representation={representation}
      className="@container relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-sheet"
    >
      {/* Interchangeable primary representations: Graph | Split | Output */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          className={
            representation === 'split'
              ? 'grid min-h-0 min-w-0 flex-1 grid-cols-1 @[880px]:grid-cols-[minmax(0,1.2fr)_minmax(340px,1fr)]'
              : 'relative flex min-h-0 min-w-0 flex-1 flex-col'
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
                  ? 'flex min-h-0 min-w-0 flex-col border-t border-separator bg-sheet @[880px]:border-t-0 @[880px]:border-l'
                  : 'mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col'
              }
            >
              <WorkbenchOutputStage onRun={triggerRun} running={running} />
            </div>
          )}
        </div>

        {/* Docked side-by-side in Split/Output so Inspector never covers outputs */}
        {dockInspectorBesideStage && (
          <ContextualInspector
            open={inspectorOpen}
            pinned={inspectorPinned}
            docked
            onClose={closeInspector}
            onTogglePin={togglePin}
            onOpenSplit={() => setRepresentation('split')}
            onRun={triggerRun}
            running={running}
          />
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

      {/* Floating inspector overlay in Graph-only view */}
      {!dockInspectorBesideStage && (
        <ContextualInspector
          open={inspectorOpen}
          pinned={inspectorPinned}
          onClose={closeInspector}
          onTogglePin={togglePin}
          onOpenSplit={() => setRepresentation('split')}
          onRun={triggerRun}
          running={running}
        />
      )}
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
  const receiptBasis = useProgramDoc((doc) => doc.receiptBasis)
  const tweaks = useProgramDoc((doc) => doc.tweaks)
  const pins = useProgramDoc((doc) => doc.layout.pins)
  const diagnostics = useProgramDoc((doc) => doc.diagnostics)
  const proposal = useProgramDoc((doc) => doc.proposal)
  const { error: saveError, flush } = useAutosave()
  const verdict = useProgramDoc((doc) => doc.verdict)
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
      }).catch(() => {
        // Ignore transient edge validation failure on initial open.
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
    const currentSignatures = program
      ? computeNodeInputSignatures(program, tweaks, pins)
      : {}
    for (const id of Object.keys(pins ?? {})) out[id] = { pinned: true }
    for (const inspection of Object.values(receipt?.inspections ?? {})) {
      const freshness = evaluateNodeFreshness(
        inspection.node_id,
        currentSignatures,
        receipt,
        receiptBasis,
      )
      out[inspection.node_id] = {
        ...out[inspection.node_id],
        pinned: inspection.pinned || out[inspection.node_id]?.pinned,
        stale: freshness.isStale,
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
  }, [program, tweaks, pins, receipt, receiptBasis, diagnostics, verdict, proposal])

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
