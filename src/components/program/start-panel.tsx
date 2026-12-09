// SOURCING: @xyflow/react Panel, @tanstack/react-query over Theorem's starters.
// Presents clear workflow starter templates and quick node insertion on a blank canvas.
import { useQuery } from '@tanstack/react-query'
import { Panel } from '@xyflow/react'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { listStarters, programKeys } from '@/lib/program/api'
import { useNewGraph } from './new-graph'
import { ToolError } from './section'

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
  const fromTemplate = useNewGraph()
  const templates = starters.data ?? []

  return (
    <Panel
      position="top-center"
      className="mt-16 flex w-full max-w-xl flex-col gap-4 rounded-xl border border-separator bg-raised/95 p-5 shadow-sheet backdrop-blur-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-ink">{message}</h2>
          <p className="text-xs text-ink-muted">
            Double-click or right-click anywhere to insert an operator, or open a starter graph.
          </p>
        </div>
        <Button type="button" size="sm" onClick={onAction}>
          <Icon.AddNode className="size-4" />
          {action}
        </Button>
      </div>

      {templates.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {templates.map((starter) => (
            <button
              key={starter.name}
              type="button"
              disabled={fromTemplate.isPending}
              onClick={() => fromTemplate.mutate({ starter, replacing })}
              className="flex flex-col items-start gap-1 rounded-lg border border-separator bg-sheet px-3 py-2.5 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-ink">
                  {starter.name}
                </span>
                <span className="shrink-0 font-sans text-[11px] text-ink-faint tabular-nums">
                  {starter.nodes.length} nodes
                </span>
              </div>
              {starter.intent ? (
                <span className="line-clamp-2 text-[11px] leading-snug text-ink-muted">
                  {starter.intent}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}

      <ToolError error={starters.error ?? fromTemplate.error} />
    </Panel>
  )
}
