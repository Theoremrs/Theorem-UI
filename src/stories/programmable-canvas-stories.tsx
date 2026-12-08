// Interactive stories for SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0 surfaces,
// rendering the real implemented React components inside Theorem's Sunset Dock theme.
import { useLayoutEffect, useState } from 'react'
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from '@assistant-ui/react'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { SharedCanvasHost, styleForCanvasEdge } from '@/components/canvas-host/shared-canvas-host'
import { ComponentStackEditor } from '@/components/program/component-stack-editor'
import { NodeInspector } from '@/components/program/node-inspector'
import { ProgramCanvas } from '@/components/program/program-canvas'
import { usePalette } from '@/components/program/palette'
import { useProgramDoc } from '@/lib/program/store'
import { MIXED_ARTIFACT_PART } from '@/components/artifacts/artifact-model'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { EmbedBlock } from '@/components/notes/kinds/embed-block'
import {
  STUDIO_MIXED_ARTIFACT,
  STUDIO_POSITIONS,
  STUDIO_PROGRAM,
  STUDIO_RECEIPT,
} from './fixtures/programmable-studio'
import type { NodeComponentEntry, PromotedParameterPort } from '@/lib/canvas/component-stack'
import {
  SharedMetricView,
  TrackerSurface,
  type TrackerAssessmentSummary,
} from '@/components/tracker/tracker-surface'
import { AssignmentHandoffPanel } from '@/components/tracker/assignment-handoff-panel'
import {
  MixedArtifactSurface,
  type AppInstallationState,
  type MixedEditableArtifactModel,
} from '@/components/artifacts/mixed-artifact-surface'

export function ProgrammableCanvasStackStory() {
  const [components, setComponents] = useState<NodeComponentEntry[]>([
    {
      id: 'param-target-words',
      slot: 'parameter',
      label: 'Target word count',
      enabled: true,
      displayOrder: 0,
      config: { value: 1200 },
    },
    {
      id: 'model-planner',
      slot: 'model_binding',
      definitionRef: { id: 'openrouter/anthropic/claude-sonnet-4', revision: '2026-12' },
      label: 'Planner Model Binding',
      enabled: true,
      displayOrder: 1,
      executionStage: 1,
      config: { temperature: 0.2 },
    },
    {
      id: 'tool-graph-query',
      slot: 'tool_skill',
      definitionRef: { id: 'theorem.graph.query', revision: 'v1' },
      label: 'theorem.graph.query',
      enabled: true,
      displayOrder: 2,
      config: {},
    },
    {
      id: 'tool-spec-link',
      slot: 'tool_skill',
      definitionRef: { id: 'theorem.spec.trace', revision: 'v1' },
      label: 'theorem.spec.trace',
      enabled: true,
      displayOrder: 3,
      config: {},
    },
    {
      id: 'verify-non-empty',
      slot: 'validator',
      definitionRef: { id: 'theorem.verify.non_empty', revision: 'v1' },
      label: 'Non-empty output check',
      enabled: true,
      displayOrder: 4,
      executionStage: 2,
      config: {},
    },
  ])

  const [ports, setPorts] = useState<PromotedParameterPort[]>([
    {
      portId: 'port:param-target-words',
      direction: 'input',
      parameterPath: 'components.param-target-words.value',
      componentId: 'param-target-words',
      shapeId: 'theorem.scalar.v1',
      suppliedBy: 'connection',
    },
  ])

  const [activeCanvasId, setActiveCanvasId] = useState('canvas:arch-main')
  const committedStyle = styleForCanvasEdge({ proposed: false })
  const proposedStyle = styleForCanvasEdge({ proposed: true })
  const authoredStyle = styleForCanvasEdge({ proposed: false, userColor: '#d97706' })

  const flowNodes = [
    {
      id: 'src',
      position: { x: 30, y: 60 },
      data: { label: 'Source: Essay (theorem.source.graph)' },
    },
    {
      id: 'count_and_verify',
      position: { x: 250, y: 60 },
      data: { label: 'Compound: Word-Count & Verify [pinned]' },
    },
    {
      id: 'sink',
      position: { x: 250, y: 210 },
      data: { label: 'Sink: Advisory Metric (idempotent)' },
    },
    {
      id: 'agent_proposed',
      position: { x: 30, y: 210 },
      data: { label: 'Proposed: Tone Critique Agent' },
    },
  ]

  const flowEdges = [
    {
      id: 'e1',
      source: 'src',
      target: 'count_and_verify',
      label: 'committed',
      style: committedStyle,
    },
    {
      id: 'e2',
      source: 'count_and_verify',
      target: 'sink',
      label: 'user color',
      style: authoredStyle,
    },
    {
      id: 'e3',
      source: 'src',
      target: 'agent_proposed',
      label: 'proposed (dotted)',
      style: proposedStyle,
    },
  ]

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-wider text-ink-muted">
          SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0 · Shared Canvas Host, Component Stacks &amp; Graph Lisp
        </p>
        <h1 className="text-xl font-semibold text-ink">
          Editable Node Component Stack &amp; Bidirectional Graph Lisp Lowering
        </h1>
      </header>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <ComponentStackEditor
          nodeId="count_and_verify"
          nodeLabel="Word-Count & Verification Station"
          nestingKind="executable_composition"
          programContentId="program:sha256:746d04c81a9e"
          definitionDefaults={{ target_words: 1000, replication: 2 }}
          preset={{ target_words: 1200 }}
          instanceOverrides={{
            target_words: 1500,
            approved_evaluators: ['agent:self-attempt'],
          }}
          components={components}
          promotedPorts={ports}
          sealedPolicy={{
            sealedFields: ['approved_evaluators'],
            compiledReplicationFloor: 2,
            budgetCeilingUnits: 500,
          }}
          graphLispSource={`(program :name "Word Count Pipeline" :intent "Read essay, count words, verify, sink"
  (nodes
    (node "src" :kind "source" :block "theorem.source.graph" :selector "Essay"
      (inputs ) (outputs (port :out "out" "theorem.graph-lisp.value.v1")))
    (node "count_and_verify" :kind "compound" :block "compound:count_and_verify"
      :pinned "program:sha256:746d04c81a9e"
      (inputs (port :in "in" "theorem.graph-lisp.value.v1"))
      (outputs (port :out "out" "theorem.graph-lisp.value.v1")))
    (node "sink" :kind "sink" :block "theorem.sink.advisory" :sink "advisory:wc"
      (inputs (port :in "in" "theorem.graph-lisp.value.v1")) (outputs ))
  )
  (edges
    (edge "e1" "src" "out" "count_and_verify" "in")
    (edge "e2" "count_and_verify" "out" "sink" "in")
  )
  (opaque (defn custom-threshold [n] (>= n 1200)))
)`}
          graphLispSpans={[
            {
              nodeId: 'count_and_verify',
              exprId: 'expr:sha256:node-cav',
              startLine: 5,
              startCol: 5,
              endLine: 8,
              endCol: 61,
            },
            {
              nodeId: 'count_and_verify',
              portId: 'in',
              exprId: 'expr:sha256:port-in',
              startLine: 7,
              startCol: 15,
              endLine: 7,
              endCol: 57,
            },
            {
              nodeId: 'count_and_verify',
              portId: 'out',
              exprId: 'expr:sha256:port-out',
              startLine: 8,
              startCol: 16,
              endLine: 8,
              endCol: 60,
            },
          ]}
          availableCapabilities={new Set(['theorem.graph.query', 'theorem.spec.trace'])}
          onChangeComponents={setComponents}
          onPromoteParameter={(port) => setPorts((prev) => [...prev, port])}
          onDemotePort={(portId) => setPorts((prev) => prev.filter((p) => p.portId !== portId))}
          onSemanticPackage={() => {}}
          onSemanticUnpack={() => {}}
        />

        <div className="h-[640px] overflow-hidden rounded-lg border border-border">
          <SharedCanvasHost
            canvasId={activeCanvasId}
            canvasViewId="story-view-primary"
            title="Unified Program Canvas"
            nodes={flowNodes}
            edges={flowEdges}
            canvases={[
              { id: 'canvas:arch-main', title: 'Word Count Pipeline', revision: 4, archived: false },
              { id: 'canvas:research', title: 'Research Graph', revision: 2, archived: false },
              { id: 'canvas:release', title: 'Release Checklist', revision: 1, archived: false },
            ]}
            onSelectCanvas={setActiveCanvasId}
            onCreateCanvas={() => {}}
            onDuplicateCanvas={() => {}}
            onArchiveCanvas={() => {}}
            outlineNodes={[
              {
                id: 'src',
                label: 'Essay Source (theorem.source.graph)',
                kind: 'Source',
                status: 'runnable',
                ports: ['out'],
              },
              {
                id: 'count_and_verify',
                label: 'Word-Count & Verification Station',
                kind: 'Compound',
                status: 'pinned',
                ports: ['in', 'out'],
              },
              {
                id: 'sink',
                label: 'Advisory Metric Sink',
                kind: 'Sink',
                status: 'idempotent',
                ports: ['in'],
              },
            ]}
          />
        </div>
      </div>
    </div>
  )
}

const TRACKER_SUMMARY: TrackerAssessmentSummary = {
  featureId: 'feat:programmable-canvas-1.0',
  title: 'Programmable Canvas 1.0 — Dual Assessment & Multi-Canvas Governance',
  activeSpecRevision: 'SPEC-1.0@f007a08',
  activeRubricRevision: 3,
  candidateRevision: '4ef1ee713',
  conformancePercent: 100,
  conformanceStatus: 'passed',
  conformanceAssessor: 'verifier:independent-ci',
  acceptancePercent: 60,
  acceptanceStatus: 'failed',
  acceptanceAssessor: 'user:Travis-Gilbert',
  featureComplete: false,
  nextRoute: 'design_or_spec_revision',
  pendingClaims: [
    {
      claimId: 'claim-4ef1ee7',
      submittedBy: 'agent:codex-impl',
      candidateRevision: '4ef1ee713',
      summary: 'Implemented native /api/tracker/v1, /api/agent-runs/v1, /api/media/v1, and UI surfaces.',
    },
  ],
  externalObservations: [
    {
      observationId: 'obs:Theorem#842',
      provider: 'github',
      repository: 'Travis-Gilbert/Theorem',
      eventKind: 'pull_request.merged',
      commitSha: '4ef1ee713',
      reviewRequested: true,
    },
  ],
  handoffPacket: {
    packetId: 'pkt-canvas-03',
    assignmentId: 'assign-canvas-1',
    priorCandidateRevision: '6bfe0c813',
    unresolvedGaps: [
      'Complete live browser visual inspection of rendered canvas and tracker surfaces',
      'Human Feature Acceptance sign-off after reviewing live screenshots',
    ],
    priorDecisions: [
      'Keep Editor.js settled; ordinary text blocks never become domain objects',
      'Enforce protected assessment write denial across REST, THG, MCP, and object tools',
    ],
  },
}

export function ProgrammableCanvasTrackerStory() {
  const [role, setRole] = useState<'implementer' | 'acceptance_assessor'>('implementer')

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-ink-muted">
            W-09..W-13 · Zero-Program Tracker Surface, Cross-Surface Metrics &amp; Handoff Governance
          </p>
          <h1 className="text-xl font-semibold text-ink">
            Protected Dual Assessment &amp; Continuing Assignment Handoffs
          </h1>
        </div>
        <div role="toolbar" aria-label="Preview caller role" className="flex gap-1 text-xs">
          <button
            type="button"
            onClick={() => setRole('implementer')}
            className={`rounded px-2.5 py-1 ${role === 'implementer' ? 'bg-selected font-semibold' : 'bg-muted/50 hover:bg-muted'}`}
          >
            View as Implementer (read-only official bars)
          </button>
          <button
            type="button"
            onClick={() => setRole('acceptance_assessor')}
            className={`rounded px-2.5 py-1 ${role === 'acceptance_assessor' ? 'bg-selected font-semibold' : 'bg-muted/50 hover:bg-muted'}`}
          >
            View as Human Assessor
          </button>
        </div>
      </header>

      <div className="grid gap-4 md:grid-cols-3">
        <SharedMetricView
          surface="canvas"
          presentation="bar"
          metric={{
            metricId: 'metric:essay-words',
            title: 'Architecture Spec Word Goal',
            value: 78,
            max: 100,
            unit: 'percent',
            sourceMode: 'calculated',
            protected: false,
            inputTarget: 'doc:programmable-canvas-spec',
          }}
        />
        <SharedMetricView
          surface="page"
          presentation="ring"
          metric={{
            metricId: 'metric:conformance',
            title: 'Spec Conformance (Official)',
            value: 100,
            max: 100,
            unit: 'percent',
            sourceMode: 'assessed',
            protected: true,
          }}
        />
        <SharedMetricView
          surface="thread"
          presentation="number"
          metric={{
            metricId: 'metric:essay-words',
            title: 'Architecture Spec Word Goal',
            value: 64,
            max: 100,
            unit: 'percent',
            sourceMode: 'calculated',
            protected: false,
            pinnedRevision: 'rev-12',
          }}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <TrackerSurface
          installationId="inst-tracker-core"
          callerRole={role}
          callerPrincipal={role === 'implementer' ? 'agent:codex-impl' : 'user:Travis-Gilbert'}
          assessment={TRACKER_SUMMARY}
          onSubmitClaim={() => {}}
          onPublishAssessment={() => {}}
        />

        <AssignmentHandoffPanel
          assignment={{
            assignmentId: 'assign-canvas-1',
            featureId: 'feat:programmable-canvas-1.0',
            featureTitle: 'Programmable Canvas 1.0',
            specRevision: 'SPEC-1.0@f007a08',
            rubricRevision: 3,
            readyForReview: true,
            handoffPacket: TRACKER_SUMMARY.handoffPacket,
            attempts: [
              {
                attemptId: 'att-01',
                runId: 'lg-run-01',
                continuationId: 'cont-01',
                candidateRevision: '6bfe0c813',
                status: 'completed',
                activationCount: 2,
                settledEffectIds: ['eff:sha256:001', 'eff:sha256:002'],
              },
              {
                attemptId: 'att-02',
                runId: 'lg-run-02',
                continuationId: 'cont-02',
                candidateRevision: '4ef1ee713',
                status: 'parked',
                activationCount: 1,
                settledEffectIds: ['eff:sha256:003'],
                handoffPacketId: 'pkt-canvas-03',
              },
            ],
          }}
          callerRole={role}
          onSubmitClaim={() => {}}
          onMarkReadyForReview={() => {}}
          onStartFreshAttempt={() => {}}
          onResumeSameRun={() => {}}
          onRecordAcceptanceDecision={() => {}}
        />
      </div>
    </div>
  )
}

const FIXTURE_HARBOR_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f7e3c6"/><stop offset="60%" stop-color="#f3b784"/><stop offset="100%" stop-color="#e59a72"/></linearGradient></defs><rect width="320" height="120" fill="url(#sky)"/><circle cx="190" cy="112" r="24" fill="#fff2cc"/><rect y="120" width="320" height="80" fill="#d9a68b"/><rect x="0" y="124" width="150" height="12" fill="#9c6b4b"/><rect x="28" y="136" width="8" height="36" fill="#6d4732"/><rect x="82" y="136" width="8" height="36" fill="#6d4732"/><rect x="132" y="136" width="8" height="36" fill="#6d4732"/></svg>',
  )

const FIXTURE_HARBOR_LANTERN_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f7e3c6"/><stop offset="60%" stop-color="#f3b784"/><stop offset="100%" stop-color="#e59a72"/></linearGradient></defs><rect width="320" height="120" fill="url(#sky)"/><circle cx="190" cy="112" r="24" fill="#fff2cc"/><rect y="120" width="320" height="80" fill="#d9a68b"/><rect x="0" y="124" width="150" height="12" fill="#9c6b4b"/><rect x="28" y="136" width="8" height="36" fill="#6d4732"/><rect x="82" y="136" width="8" height="36" fill="#6d4732"/><rect x="132" y="136" width="8" height="36" fill="#6d4732"/><circle cx="142" cy="116" r="14" fill="#fbbf24" opacity="0.35"/><rect x="138" y="110" width="8" height="14" rx="2" fill="#f59e0b" stroke="#78350f"/><ellipse cx="142" cy="154" rx="16" ry="5" fill="#fbbf24" opacity="0.45"/></svg>',
  )

export function ProgrammableCanvasArtifactsStory() {
  const [artifact, setArtifact] = useState<MixedEditableArtifactModel>({
    artifactId: 'artifact:sunset-dock-poster',
    title: 'Sunset Dock Architectural Poster (Generated & Edited Durable Media Slots)',
    revision: 4,
    proceduralSource: `(scene
  (title "Sunset Dock — Programmable Canvas 1.0")
  (grid :columns 2 :gutter 24)
  (typography :display "IBM Plex Sans" :mono "JetBrains Mono")
  (slot :id "hero-generated" :fit "cover")
  (slot :id "hero-edited" :fit "cover"))`,
    parameters: {
      columns: 2,
      gutterPx: 24,
      palette: 'sunset-dock',
    },
    mediaSlots: [
      {
        slotId: 'hero-generated',
        label: 'Generated Harbor Pier (AC-15)',
        assetId: 'asset:sha256:eea9110b7ffe8443',
        contentUrl: FIXTURE_HARBOR_SVG,
        mediaType: 'image/svg+xml',
        prompt: 'Warm Sunset Dock architectural illustration of a calm coastal harbor pier at golden dusk',
        modelId: 'google/gemini-2.5-flash-image',
        generationId: 'gen-1796620161-QKEXNQdKmU2UqK08cyV7',
      },
      {
        slotId: 'hero-edited',
        label: 'Edited Pier with Amber Lantern (AC-17 image.edit)',
        assetId: 'asset:sha256:4881712b06e60345',
        contentUrl: FIXTURE_HARBOR_LANTERN_SVG,
        mediaType: 'image/svg+xml',
        prompt: 'Add a small warm glowing amber lantern at the end of the pier reflecting gently on the water',
        modelId: 'google/gemini-2.5-flash-image',
        generationId: 'gen-1796620196-vIAjGo1BBoCpXojQhuf9',
        originAssetId: 'asset:sha256:eea9110b7ffe8443',
      },
    ],
    feedback: [
      {
        feedbackId: 'fb:sunset-1',
        artifactRevision: 2,
        slotId: 'hero-edited',
        source: 'visual_inspection',
        status: 'addressed',
        summary: 'Add a small warm glowing amber lantern at the end of the pier reflecting on the water',
        authorPrincipal: 'agent:artifact-builder',
        addressedByRevision: 3,
      },
    ],
  })

  const [installations, setInstallations] = useState<AppInstallationState[]>([
    {
      installationId: 'inst-zero-program',
      appCompositionId: 'app:tracker-v1',
      label: 'Design Review Workspace',
      boundProgramIds: [],
      grants: ['tracker:read', 'claim:submit'],
      isolatedState: { activeFilter: 'needs_acceptance', sortBy: 'updated_desc' },
    },
    {
      installationId: 'inst-program-backed',
      appCompositionId: 'app:tracker-v1',
      label: 'Automated Release Pipeline',
      boundProgramIds: ['program:sha256:746d04c81a9e'],
      grants: ['tracker:read', 'program:run', 'media:generate'],
      isolatedState: { activeFilter: 'all', sortBy: 'conformance_asc' },
    },
  ])

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-wider text-ink-muted">
          I-01..I-08, W-06..W-08 · Live OpenRouter Durable Media, Mixed Editable Artifacts &amp; Isolated Apps
        </p>
        <h1 className="text-xl font-semibold text-ink">
          Mixed Editable Artifact with Live-Generated &amp; Edited Image Lineage
        </h1>
      </header>

      <MixedArtifactSurface
        artifact={artifact}
        installations={installations}
        onUpdateProceduralSource={(next) =>
          setArtifact((prev) => ({ ...prev, proceduralSource: next }))
        }
        onUpdateParameter={(key, value) =>
          setArtifact((prev) => ({
            ...prev,
            parameters: { ...prev.parameters, [key]: value },
          }))
        }
        onRegenerateSlot={() => {}}
        onEditSlot={() => {}}
        onSubmitFeedback={({ summary, slotId }) =>
          setArtifact((prev) => ({
            ...prev,
            feedback: [
              ...(prev.feedback ?? []),
              {
                feedbackId: `fb:story-${(prev.feedback?.length ?? 0) + 1}`,
                artifactRevision: prev.revision ?? 1,
                slotId,
                source: 'human_review',
                status: 'open',
                summary,
                authorPrincipal: 'user:Travis-Gilbert',
              },
            ],
          }))
        }
        onUpdateInstallationState={(installationId, key, value) => {
          setInstallations((prev) =>
            prev.map((inst) =>
              inst.installationId === installationId
                ? { ...inst, isolatedState: { ...inst.isolatedState, [key]: value } }
                : inst,
            ),
          )
        }}
      />
    </div>
  )
}

function StudioInner() {
  useLayoutEffect(() => {
    const doc = useProgramDoc.getState()
    doc.open(
      {
        node_id: 'program:studio-4-pathway',
        content_id: 'program:sha256:studio4pathway',
        program: STUDIO_PROGRAM,
        layout: { nodes: STUDIO_POSITIONS },
      },
      STUDIO_POSITIONS,
    )
    doc.report(STUDIO_RECEIPT)
    doc.select('mixed')
    return () => {
      useProgramDoc.getState().close()
    }
  }, [])

  const openPalette = usePalette((state) => state.openAt)
  const ready = useProgramDoc((doc) => doc.program !== undefined)

  return (
    <div className="flex h-dvh w-full flex-col bg-sheet text-ink">
      <div className="flex items-center justify-between gap-3 border-b border-separator bg-raised/90 px-4 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            THE GRAPH IS THE TOOL
          </span>
          <span className="text-separator">/</span>
          <span className="truncate font-semibold text-ink">
            Sunset Dock 4-Pathway Artifact Studio
          </span>
          <span className="rounded border border-separator bg-sheet px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
            compute · observable · openui · media · html · mixed
          </span>
        </div>
        <button
          type="button"
          onClick={() => openPalette({ x: 380, y: 120 }, { x: 420, y: 84 })}
          className="rounded border border-separator bg-sheet px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-hover"
        >
          + Operator Palette
        </button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_340px]">
        <div className="relative min-h-0 min-w-0">
          {ready ? <ProgramCanvas extras={{}} /> : null}
        </div>
        <aside
          aria-label="Operator inspector"
          className="min-h-0 overflow-y-auto border-l border-separator bg-raised px-3 py-2 text-xs"
        >
          <NodeInspector />
        </aside>
      </div>
    </div>
  )
}

/**
 * Real mounted ProgramCanvas + NodeInspector + Registry-Driven Palette running on
 * the single SharedCanvasHost with a live 4-pathway heterogeneous artifact pipeline.
 */
export function ProgrammableCanvasStudioStory() {
  const [router] = useState(() => {
    const root = createRootRoute({ component: StudioInner })
    return createRouter({
      routeTree: root,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
  })
  return <RouterProvider router={router} />
}

function ChatMixedMessage() {
  return <MessagePrimitive.Parts />
}

function ChatMixedInner() {
  const messages: ThreadMessageLike[] = [
    {
      id: 'msg-mixed-artifact-1',
      role: 'assistant',
      status: { type: 'complete', reason: 'stop' },
      content: [
        {
          type: 'text',
          text: 'Composed the Sunset Dock poster with durable generated and amber-lantern edited media slots. You can refine prompts, submit feedback, or inspect the exact same server record on the Spaces canvas.',
        },
        {
          type: 'data',
          name: MIXED_ARTIFACT_PART,
          data: {
            type: 'mixed_artifact',
            partId: 'part-mixed-sunset-1',
            artifactId: STUDIO_MIXED_ARTIFACT.artifactId,
            revision: STUDIO_MIXED_ARTIFACT.revision,
            title: STUDIO_MIXED_ARTIFACT.title,
            artifact: STUDIO_MIXED_ARTIFACT,
          },
        },
      ],
    },
  ]

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })

  return (
    <div className="grid h-dvh w-full grid-cols-1 divide-y divide-separator bg-sheet text-ink lg:grid-cols-2 lg:divide-x lg:divide-y-0">
      <section className="flex min-h-0 flex-col overflow-y-auto p-5">
        <header className="mb-3 flex items-center justify-between gap-2 border-b border-separator pb-2">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
              Chat Surface · CHAT.MESSAGE.PART (theorem-mixed_artifact)
            </p>
            <h2 className="text-sm font-semibold text-ink">
              Live Assistant Message Renderer
            </h2>
          </div>
          <span className="rounded border border-separator bg-raised px-2 py-0.5 font-mono text-[10px] text-ink-muted">
            key: [&apos;mixed-artifact&apos;, &apos;sunset-poster&apos;]
          </span>
        </header>
        <AssistantRuntimeProvider runtime={runtime}>
          <TheoremPartRenderers />
          <div className="space-y-3 text-sm leading-relaxed">
            <ThreadPrimitive.Messages
              components={{ Message: ChatMixedMessage }}
            />
          </div>
        </AssistantRuntimeProvider>
      </section>

      <section className="flex min-h-0 flex-col overflow-y-auto bg-canvas/40 p-5">
        <header className="mb-3 flex items-center justify-between gap-2 border-b border-separator pb-2">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
              Canvas / Document Surface · EmbedBlock (kind: mixed_artifact)
            </p>
            <h2 className="text-sm font-semibold text-ink">
              Canonical Reference Sharing One Server Record
            </h2>
          </div>
          <span className="rounded border border-separator bg-raised px-2 py-0.5 font-mono text-[10px] text-ink-muted">
            /api/artifacts/v1/mixed/sunset-poster
          </span>
        </header>
        <EmbedBlock
          embed={{
            kind: 'mixed_artifact',
            id: STUDIO_MIXED_ARTIFACT.artifactId,
            title: STUDIO_MIXED_ARTIFACT.title,
          }}
        />
      </section>
    </div>
  )
}

/**
 * Live side-by-side verification that Chat (`theorem-mixed_artifact`) and Canvas
 * (`EmbedBlock` `kind: 'mixed_artifact'`) mount the exact same server record.
 */
export function ProgrammableCanvasChatMixedStory() {
  const [router] = useState(() => {
    const root = createRootRoute({ component: ChatMixedInner })
    return createRouter({
      routeTree: root,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
  })
  return <RouterProvider router={router} />
}
