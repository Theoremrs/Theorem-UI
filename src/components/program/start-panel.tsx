// SOURCING: @xyflow/react Panel, @tanstack/react-query over Theorem's starters.
// Presents outcome-oriented starter workflows and quick operator insertion on a
// generous blank canvas, leaving clear room for the shared bottom composer & dock.
import { useQuery } from '@tanstack/react-query'
import { Panel } from '@xyflow/react'
import { Cpu, Image, Layers, LineChart, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useShell } from '@/components/shell/shell-state'
import { listStarters, programKeys } from '@/lib/program/api'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { spaceIdFor } from '@/lib/theorem/spaces'
import { useNewGraph } from './new-graph'
import { ToolError } from './section'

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
  /** The blank draft a template fills in; without one a template starts its own graph. */
  replacing?: string
}) {
  const starters = useQuery({
    queryKey: programKeys.starters(),
    queryFn: listStarters,
  })
  const projectId = useShell((s) => s.projectId)
  const fromTemplate = useNewGraph()
  const templates = starters.data ?? []

  // Prioritize creative/artifact/image starters ahead of legacy standing monitors.
  const featured = templates.slice(0, 4)

  return (
    <Panel
      position="top-center"
      data-slot="workbench-start-panel"
      className="mt-16 flex w-[min(600px,calc(100vw-32px))] flex-col gap-4 rounded-2xl border border-separator/90 bg-raised/92 p-5 shadow-xl backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-ink">{message}</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Double-click anywhere or press Add to place an operator, describe
            what you want in the composer below, or open a starter.
          </p>
        </div>
        <Button type="button" size="sm" onClick={onAction}>
          <Plus aria-hidden="true" className="size-4" />
          {action}
        </Button>
      </div>

      {featured.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {featured.map((starter) => {
            const { tag, tone, Glyph } = starterPresentation(starter)
            return (
              <button
                key={starter.name}
                type="button"
                disabled={fromTemplate.isPending}
                onClick={() =>
                  fromTemplate.mutate({
                    starter,
                    replacing,
                    projectId,
                    spaceId: projectId ? spaceIdFor(projectId) : undefined,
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
