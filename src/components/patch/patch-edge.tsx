// SOURCING: @xyflow/react BaseEdge + EdgeLabelRenderer, styleForCanvasEdge from the shared
// canvas host. A wire, with a small quiet note when items it carried were left unused
// or the host has advice about it. Never a blocking state.
import { BaseEdge, EdgeLabelRenderer, getBezierPath } from '@xyflow/react'
import type { Edge, EdgeProps } from '@xyflow/react'
import { memo, useMemo } from 'react'
import { styleForCanvasEdge } from '@/components/canvas-host/shared-canvas-host'
import { kindLabel } from '@/lib/patch/kinds'
import { usePatch } from '@/lib/patch/store'

export type PatchFlowEdge = Edge<{ wireId: string; targetId: string }, 'patch'>

function PatchEdgeView({
  id,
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
  const style = styleForCanvasEdge({})
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={{
          ...style,
          strokeWidth: selected ? 2.5 : 1.5,
          stroke: selected
            ? 'var(--line-focus, var(--color-focus, currentColor))'
            : style.stroke,
          opacity: notes.length ? 0.6 : 1,
        }}
      />
      {notes.length > 0 && (
        <EdgeLabelRenderer>
          <div
            data-slot="wire-note"
            title={notes.join('\n')}
            className="nodrag nopan pointer-events-auto absolute max-w-40 truncate rounded border border-separator bg-raised/95 px-1 py-px text-[10px] text-ink-muted"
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
