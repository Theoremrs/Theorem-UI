// SOURCING: @tanstack/react-query (load; saves as one scoped mutation queue), coss ui Sidebar and Tabs (the side panel), the
// program canvas (React Flow, inside SharedCanvasProvider). A standing program lives in Theorem; this
// surface opens one for editing in Spaces (/spaces?mediaGraph=), saves edits back as drafts, and
// shows what its runs report.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDebouncedValue } from '@tanstack/react-pacer'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ProgramDefinition } from '@/lib/program/contracts'
import type { LoadedProgram, ProgramLayout } from '@/lib/program/api'
import { lintProgram } from '@/lib/program/compute'
import type { LintDiagnostic, LintSeverity } from '@/lib/program/compute'
import type { ProgramNodeData } from '@/lib/program/flow'
import {
  loadProgram,
  programKeys,
  runPointer,
  saveProgram,
  validateEdge,
  validateProgram,
} from '@/lib/program/api'
import { NativeToolError } from '@/lib/theorem/native'
import { layoutProgram } from '@/lib/program/flow'
import { reattachProgramRun, stopFollowing } from '@/lib/program/run'
import { sameDocument, useProgramDoc } from '@/lib/program/store'
import { useChromeLayout } from '@/lib/studio/chrome'
import { isShut } from '@/lib/studio/runner'
import { useStudioPart } from '@/lib/studio/settings'
import { setCanvasSlot } from '@/lib/studio/slot'
import { GraphPointing } from '@/components/studio/graph-pointing'
import { describeError } from '@/lib/theorem/client'
import { SharedCanvasProvider } from '@/components/canvas-host/shared-canvas-host'
import { Alert, AlertDescription } from '@/components/coss/alert'
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarProvider,
} from '@/components/coss/sidebar'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/coss/tabs'
import { Button } from '@/components/ui/button'
import { CommandStrip } from './command-strip'
import { LifePanel } from './life-panel'
import { NodeInspector } from './node-inspector'
import { ProgramCanvas } from './program-canvas'
import { ProgramHeader } from './program-header'
import { PublishDialog, usePublishDialog } from './publish-dialog'
import { RunRail } from './run-rail'
import { Section, ToolError, UnderMessageBox } from './section'

/** Loaded when its tab is opened: a graph without an interface fetches nothing of it. */
const InterfacePanel = lazy(() =>
  import('@/components/studio/interface-panel').then((module) => ({
    default: module.InterfacePanel,
  })),
)

const GraphChrome = lazy(() => import('@/components/studio/graph-chrome'))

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
    // An answer counts as applied once it is open or deliberately passed over; a
    // layout cut short by a refetch leaves it unapplied, so the next run tries again.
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
      const pointer = runPointer(answer)
      if (pointer) {
        void reattachProgramRun(pointer)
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
      usePublishDialog.getState().setOpen(false)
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

  const isOpen = program !== undefined && openId === nodeId
  // A graph that is open stays open when reading it again fails: Theorem may only be
  // starting up, and what is on screen may not be saved. One that is no longer this
  // person's to see goes.
  if (loaded.isError && (!isOpen || isShut(loaded.error))) {
    return (
      <div className="flex flex-col items-start gap-2 p-6">
        <ToolError error={loaded.error} />
        <Button size="sm" variant="outline" disabled={loaded.isFetching} onClick={() => void loaded.refetch()}>
          Try again
        </Button>
      </div>
    )
  }
  if (!isOpen) {
    return (
      <div
        aria-busy="true"
        className="flex h-full items-center justify-center text-sm text-ink-muted"
      >
        Opening graph…
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-0 max-md:flex-col">
      <div className="relative min-h-0 min-w-0 flex-1">
        {/* Set aside while its interface is designed over it, and never taken down. */}
        <GraphPointing program={nodeId}>
          <ProgramCanvas extras={extras}>
            <ProgramHeader />
          </ProgramCanvas>
        </GraphPointing>
        <div ref={setCanvasSlot} className="contents" />
        <div className="pointer-events-none absolute bottom-3 left-1/2 flex w-full max-w-lg -translate-x-1/2 flex-col gap-1 px-3">
          {saveError && (
            <Alert variant="error" className="bg-raised">
              <AlertDescription className="text-xs">
                {saveError}
              </AlertDescription>
            </Alert>
          )}
          {verdict?.status === 'refused' && (
            <Alert variant="error" className="bg-raised">
              <AlertDescription className="text-xs break-words">
                {verdict.message}
              </AlertDescription>
            </Alert>
          )}
        </div>
      </div>
      {program.nodes.length > 0 && <SidePanel />}
      <PublishDialog />
    </div>
  )
}

function SidePanel() {
  const selected = useProgramDoc((doc) => doc.selected)
  const interfaces = useStudioPart('graph')
  const [tab, setTab] = useState<string>('run')
  const [shownSelection, setShownSelection] = useState(selected)
  if (selected !== shownSelection) {
    setShownSelection(selected)
    if (selected) setTab('node')
  }
  // Its tab went away with its setting.
  const shown = tab === 'interface' && !interfaces ? 'run' : tab
  const [opened, setOpened] = useState(false)
  if (shown === 'interface' && !opened) setOpened(true)
  const own = useChromeLayout((layout) => layout.program) && interfaces
  const opening = (
    <p role="status" className="p-4 text-sm text-ink-muted">
      Opening the interface…
    </p>
  )
  if (own)
    return (
      <SidePanelFrame>
        <Suspense fallback={opening}>
          <GraphChrome
            of="program"
            parts={{
              'command.bar': <CommandStrip />,
              'selection.inspector': <NodeInspector />,
              'run.history': <RunRail />,
              life: <LifePanel />,
              'graph.interface': (
                <Suspense fallback={opening}>
                  <InterfacePanel />
                </Suspense>
              ),
            }}
          />
        </Suspense>
      </SidePanelFrame>
    )
  return (
    <SidePanelFrame>
      <Tabs
        value={shown}
        onValueChange={(next) => setTab(String(next))}
        className="min-h-0 flex-1 gap-0"
      >
        <SidebarHeader className="border-b border-separator p-0 px-1.5">
          <TabsList
            variant="underline"
            // The shell's own button stands over the end of this row.
            className={interfaces ? 'w-full pe-10' : 'w-full'}
          >
            <TabsTab value="node">Node</TabsTab>
            <TabsTab value="run">Run</TabsTab>
            <TabsTab value="life">Life</TabsTab>
            {interfaces && <TabsTab value="interface">Interface</TabsTab>}
          </TabsList>
        </SidebarHeader>
        <TabsPanel value="node" className="flex min-h-0 flex-1 flex-col">
          <SidebarContent className="gap-0">
            <NodeInspector />
          </SidebarContent>
        </TabsPanel>
        <TabsPanel value="run" className="flex min-h-0 flex-1 flex-col">
          <SidebarContent className="gap-0">
            <RunRail />
          </SidebarContent>
        </TabsPanel>
        <TabsPanel value="life" className="flex min-h-0 flex-1 flex-col">
          <SidebarContent className="gap-0">
            <LifePanel />
          </SidebarContent>
        </TabsPanel>
        {interfaces && (
          // Kept while another tab is shown: a run and unsaved values stay.
          <TabsPanel
            value="interface"
            keepMounted
            className="flex min-h-0 flex-1 flex-col"
          >
            <SidebarContent className="gap-0">
              <Suspense fallback={opening}>
                {(shown === 'interface' || opened) && <InterfacePanel />}
              </Suspense>
              <Section title="These panels">
                <p className="text-ink-muted">Put the parts of this panel in your own order. The standard panels stay one press away.</p>
                <Button
                  size="sm"
                  variant="outline"
                  className="self-start"
                  onClick={() => useChromeLayout.setState({ program: true })}
                >
                  Use my own panel
                </Button>
              </Section>
              <UnderMessageBox />
            </SidebarContent>
          </TabsPanel>
        )}
      </Tabs>
    </SidePanelFrame>
  )
}

function SidePanelFrame({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider className="min-h-0 w-96 shrink-0 max-md:h-1/2 max-md:w-full">
      <Sidebar
        side="right"
        collapsible="none"
        className="w-full border-l border-separator bg-artifact max-md:border-t max-md:border-l-0"
      >
        {children}
      </Sidebar>
    </SidebarProvider>
  )
}

/** One saved program open for editing; the host and the canvas share its React Flow provider. */
export function ProgramSurface({ nodeId }: { nodeId: string }) {
  return (
    <SharedCanvasProvider>
      <OpenProgram key={nodeId} nodeId={nodeId} />
    </SharedCanvasProvider>
  )
}
