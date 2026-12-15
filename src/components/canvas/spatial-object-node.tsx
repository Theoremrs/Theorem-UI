// SOURCING: @xyflow/react custom nodes for placed CAD Documents v2 (`cad_document`)
// and pinned Xanadu spatial seeds (`xanadu_seed`) on the 2D board (`canvas.tsx`).

import { useQuery } from '@tanstack/react-query'
import type { Node, NodeProps } from '@xyflow/react'
import { Badge } from '@/components/coss/badge'
import { useCadDocument } from '@/lib/theorem/cad-documents'
import { fetchPinnedSpatialSeed } from '@/lib/theorem/spatial-placements'
import { NODE_BOX, NodeChrome } from './node-chrome'

export type CadNodeData = { cadDocumentId: string; label?: string }
export type CadNode = Node<CadNodeData, 'cad'>

export type SeedNodeData = { seedDocumentId: string; label?: string }
export type SeedNode = Node<SeedNodeData, 'seed'>

export function CadNodeView({ id, data, selected }: NodeProps<CadNode>) {
  const cad = useCadDocument(data.cadDocumentId)
  const obj = cad.data?.cadObject
  const title = cad.data?.title ?? data.label ?? 'CAD Solid'

  return (
    <NodeChrome id={id} selected={selected} title={title}>
      <div
        data-cad-document-id={data.cadDocumentId}
        className={`${NODE_BOX} flex flex-col justify-between gap-2 p-3 text-xs`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <Badge size="sm" variant="outline">
            3D CAD · {obj?.solidKind ?? 'B-Rep'}
          </Badge>
          <span className="font-mono text-[11px] text-ink-faint">
            {obj ? `${obj.declaredUnit}` : 'Loading…'}
          </span>
        </div>
        {obj ? (
          <div className="grid grid-cols-2 gap-1 text-[11px] text-ink-muted tabular-nums">
            <span>
              {obj.parameters.width} × {obj.parameters.depth} ×{' '}
              {obj.parameters.height}
            </span>
            <span className="text-end">
              Vol {obj.analyticalVolume.toFixed(1)}
            </span>
          </div>
        ) : (
          <p className="text-ink-faint">Loading CADrs B-Rep…</p>
        )}
      </div>
    </NodeChrome>
  )
}

export function SeedNodeView({ id, data, selected }: NodeProps<SeedNode>) {
  const seed = useQuery({
    queryKey: ['theorem', 'xanadu-seed', data.seedDocumentId],
    queryFn: () => fetchPinnedSpatialSeed(data.seedDocumentId),
    staleTime: 30_000,
  })
  const title = data.label ?? seed.data?.blockId ?? 'Pinned passage'

  return (
    <NodeChrome id={id} selected={selected} title={title}>
      <div
        data-seed-document-id={data.seedDocumentId}
        className={`${NODE_BOX} flex flex-col gap-1.5 overflow-hidden p-3 text-xs`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <Badge size="sm" variant="outline">
            Pinned seed
          </Badge>
          <span className="truncate font-mono text-[10px] text-ink-faint">
            {seed.data?.pinnedRevision.slice(0, 14) ?? '…'}
          </span>
        </div>
        <p className="line-clamp-3 leading-relaxed text-ink-muted">
          {seed.data?.markdown ?? 'Loading pinned passage…'}
        </p>
      </div>
    </NodeChrome>
  )
}
