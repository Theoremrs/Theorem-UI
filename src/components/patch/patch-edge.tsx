// SOURCING: @xyflow/react BaseEdge + EdgeLabelRenderer. A wire: a thin curve in the
// colour of what it carries (network.css), drawn moving while the node it feeds is
// working, with a small quiet note when items it carried were left unused or the host
// has advice about it. Never a blocking state.
import { BaseEdge, EdgeLabelRenderer, getBezierPath } from '@xyflow/react'
import type { Edge, EdgeProps } from '@xyflow/react'
import { memo, useMemo } from 'react'
import { kindLabel } from '@/lib/patch/kinds'
import { familyOfNode } from '@/lib/patch/look'
import { wiringNodeOf } from '@/lib/patch/result'
import { usePatch } from '@/lib/patch/store'

export type PatchFlowEdge = Edge<{ wireId: string; targetId: string }, 'patch'>

function PatchEdgeView({
  id,
  source,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps<PatchFlowEdge>) {
  const wireId = data?.wireId ?? id
  const targetRun = usePatch((state) => state.lastRun[data?.targetId ?? ''])
  // A wire from a result tile is a wire from the transformer that made it.
  const family = usePatch((state) => {
    const from = wiringNodeOf(source)
    const node = state.view?.patch.nodes.find((found) => found.id === from)
    return familyOfNode(
      node ? state.specFor(node.op) : undefined,
      state.view?.status[from]?.outputs,
    )
  })
  const live = usePatch((state) => (data?.targetId ?? '') in state.running)
  const diagnostics = usePatch((state) => state.view?.diagnostics)
  const notes = useMemo(
    () => [
      ...(targetRun?.unused ?? [])
        .filter((entry) => entry.wire_id === wireId)
        .map(
          (entry) =>
            `${entry.count} ${kindLabel(entry.kind)} not used: ${entry.reason}`,
        ),
      ...(diagnostics ?? [])
        .filter((found) => found.wire_id === wireId && found.level !== 'note')
        .map((found) => found.message),
    ],
    [targetRun, diagnostics, wireId],
  )
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  })
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        className={live ? 'td-wire-live' : undefined}
        style={{
          strokeWidth: selected ? 2.25 : 1.5,
          stroke: selected
            ? 'var(--td-select, var(--color-focus, currentColor))'
            : `color-mix(in oklab, var(--td-fam-${family}, currentColor) 55%, var(--td-wire, currentColor))`,
          opacity: notes.length ? 0.6 : 1,
        }}
      />
      {notes.length > 0 && (
        <EdgeLabelRenderer>
          <div
            data-slot="wire-note"
            title={notes.join('\n')}
            className="nodrag nopan pointer-events-auto absolute max-w-40 truncate rounded-[1px] border border-separator bg-raised/95 px-1 py-px font-mono text-[10px] text-ink-muted"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            {notes[0]}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

export const PatchEdge = memo(PatchEdgeView)
