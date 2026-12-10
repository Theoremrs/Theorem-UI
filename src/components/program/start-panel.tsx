// SOURCING: @xyflow/react Panel, @tanstack/react-query over Theorem's starters.
// Presents the 4 unified canvas pillars (Objects, Documents, Programs, Artifacts)
// plus outcome-oriented computational starters on a blank canvas, leaving clear
// room for the shared bottom Theorem composer & workbench dock.
import { useQuery } from '@tanstack/react-query'
import { Panel } from '@xyflow/react'
import {
  Cpu,
  Database,
  FileText,
  Image,
  Layers,
  LineChart,
  Plus,
  Sparkles,
  Workflow,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useShell } from '@/components/shell/shell-state'
import { listStarters, programKeys } from '@/lib/program/api'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import { useOrganization } from '@/lib/theorem/organization'
import { spaceIdFor } from '@/lib/theorem/spaces'
import { useNewGraph } from './new-graph'
import { ToolError } from './section'
import { useWorkbenchUi } from './workbench-ui'

function starterPresentation(starter: ProgramDefinition): {
  tag: string
  tone: string
  Glyph: typeof Image
} {
  const kind = String(starter.metadata?.template_kind ?? '')
  const name = starter.name.toLowerCase()
  if (kind === 'image_processing' || name.includes('process an image')) {
    return {
      tag: 'Deterministic',
      tone: 'text-emerald-400 bg-emerald-500/12',
      Glyph: Image,
    }
  }
  if (kind === 'data_exploration' || name.includes('data')) {
    return {
      tag: 'Interactive chart',
      tone: 'text-sky-400 bg-sky-500/12',
      Glyph: LineChart,
    }
  }
  if (kind === 'artifact_pipeline' || name.includes('artifact')) {
    return {
      tag: 'Artifact pipeline',
      tone: 'text-violet-400 bg-violet-500/12',
      Glyph: Layers,
    }
  }
  if (kind === 'spatial_conditioning' || name.includes('spatial')) {
    return {
      tag: 'GPU 3D',
      tone: 'text-cyan-400 bg-cyan-500/12',
      Glyph: Cpu,
    }
  }
  return {
    tag: 'Standing monitor',
    tone: 'text-ink-muted bg-artifact',
    Glyph: Layers,
  }
}

export function StartPanel({
  message,
  action,
  onAction,
  replacing,
}: {
  message: string
  action: string
  onAction: () => void
  /** The blank draft a template fills in; without one a template starts its own canvas. */
  replacing?: string
}) {
  const starters = useQuery({
    queryKey: programKeys.starters(),
    queryFn: listStarters,
  })
  const openProgram = useProgramDoc((doc) => doc.program)
  const addNote = useProgramDoc((doc) => doc.addNote)
  const projectId = useShell((s) => s.projectId)
  const { data: organization } = useOrganization()
  const isInbox = Boolean(
    projectId &&
      organization?.projects.some(
        (p) => p.projectId === projectId && p.isInbox,
      ),
  )
  const nonInboxProjectId = projectId && !isInbox ? projectId : undefined
  const fromTemplate = useNewGraph()
  const templates = starters.data ?? []

  // Show all outcome templates (Process image, Edit image, Explore data, Image to artifact, Spatial portrait).
  const featured = templates
  const hasOpenCanvas = Boolean(openProgram)

  return (
    <Panel
      position="top-center"
      data-slot="workbench-start-panel"
      className="mt-4 flex max-h-[calc(100%-190px)] w-[min(620px,calc(100vw-32px))] flex-col gap-3 overflow-y-auto rounded-2xl border border-separator/90 bg-raised/92 p-4 shadow-xl backdrop-blur-md [overscroll-behavior:contain]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-ink">{message}</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Place objects, documents, programs, or live artifacts on one shared
            canvas—or ask Theorem in the composer below.
          </p>
        </div>
        <Button type="button" size="sm" onClick={onAction}>
          <Plus aria-hidden="true" className="size-4" />
          {action}
        </Button>
      </div>

      {/* Direct 4-pillar placement chips when inside an open unified canvas */}
      {hasOpenCanvas && (
        <div
          role="group"
          aria-label="Place on canvas"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          <button
            type="button"
            onClick={() =>
              useWorkbenchUi.getState().requestBlockPick('collection:table')
            }
            className="flex flex-col items-start gap-0.5 rounded-xl border border-separator/80 bg-sheet/70 px-3 py-2 text-left transition-colors hover:border-ink-faint/60 hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <Database aria-hidden="true" className="size-3.5 text-amber-400" />
              Objects
            </span>
            <span className="text-[11px] text-ink-muted">Records &amp; data</span>
          </button>
          <button
            type="button"
            onClick={() =>
              addNote({
                id: `card-${crypto.randomUUID().slice(0, 8)}`,
                x: 80,
                y: 80,
                width: 300,
                height: 180,
                text: '',
              })
            }
            className="flex flex-col items-start gap-0.5 rounded-xl border border-separator/80 bg-sheet/70 px-3 py-2 text-left transition-colors hover:border-ink-faint/60 hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <FileText aria-hidden="true" className="size-3.5 text-ink-muted" />
              Documents
            </span>
            <span className="text-[11px] text-ink-muted">Editable blocks</span>
          </button>
          <button
            type="button"
            onClick={onAction}
            className="flex flex-col items-start gap-0.5 rounded-xl border border-separator/80 bg-sheet/70 px-3 py-2 text-left transition-colors hover:border-ink-faint/60 hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <Workflow aria-hidden="true" className="size-3.5 text-emerald-400" />
              Programs
            </span>
            <span className="text-[11px] text-ink-muted">Computation</span>
          </button>
          <button
            type="button"
            onClick={() =>
              useWorkbenchUi.getState().requestBlockPick('artifact')
            }
            className="flex flex-col items-start gap-0.5 rounded-xl border border-separator/80 bg-sheet/70 px-3 py-2 text-left transition-colors hover:border-ink-faint/60 hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <Sparkles aria-hidden="true" className="size-3.5 text-sky-400" />
              Artifacts
            </span>
            <span className="text-[11px] text-ink-muted">Live outputs</span>
          </button>
        </div>
      )}

      {featured.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {featured.map((starter) => {
            const { tag, tone, Glyph } = starterPresentation(starter)
            const targetProjectId =
              typeof openProgram?.metadata.project_id === 'string'
                ? openProgram.metadata.project_id
                : replacing
                  ? undefined
                  : nonInboxProjectId
            return (
              <button
                key={starter.name}
                type="button"
                disabled={fromTemplate.isPending}
                onClick={() =>
                  fromTemplate.mutate({
                    starter,
                    replacing,
                    projectId: targetProjectId,
                    spaceId: targetProjectId
                      ? spaceIdFor(targetProjectId)
                      : undefined,
                  })
                }
                className="group flex flex-col items-start gap-1.5 rounded-xl border border-separator/80 bg-sheet/80 px-3.5 py-3 text-left transition-colors hover:border-ink-faint/60 hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Glyph
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-ink-muted group-hover:text-ink"
                    />
                    <span className="truncate text-xs font-medium text-ink">
                      {starter.name}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-faint tabular-nums">
                    {starter.nodes.length} nodes
                  </span>
                </div>
                {starter.intent ? (
                  <span className="line-clamp-2 text-[11px] leading-snug text-ink-muted">
                    {starter.intent}
                  </span>
                ) : null}
                <span
                  className={`mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${tone}`}
                >
                  {tag}
                </span>
              </button>
            )
          })}
        </div>
      )}

      <ToolError error={starters.error ?? fromTemplate.error} />
    </Panel>
  )
}
