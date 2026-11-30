// SOURCING: @xyflow/react and d3-force, the pair the Notes graph (objects/object-graph) is built on, laid out as React Flow's own force-layout example does. ObjectGraph itself reads the signed-in object library through hooks and cannot take a published site, so this draws the graph Theorem returns for the published set (GET /api/publish/v1/public/site-graph/{slug}).
import { Background, ReactFlow, ReactFlowProvider } from '@xyflow/react'
import type { Edge, Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  forceCenter,
  forceLink,
  forceManyBody,
  forceSimulation,
} from 'd3-force'
import { useMemo } from 'react'
import type { SiteGraphData } from '@/lib/theorem/notes-index/publish'

function layout(graph: SiteGraphData) {
  const nodes = graph.nodes.map((n) => ({ ...n, x: 0, y: 0 }))
  const links = graph.links.map((l) => ({ source: l.from, target: l.to }))
  forceSimulation(nodes)
    .force('charge', forceManyBody().strength(-260))
    .force('centre', forceCenter(0, 0))
    .force(
      'link',
      forceLink(links)
        .id((n) => (n as { path: string }).path)
        .distance(110),
    )
    .stop()
    .tick(250)
  return nodes
}

export function SiteGraph({
  graph,
  onOpen,
}: {
  graph: SiteGraphData
  onOpen: (path: string) => void
}) {
  const { nodes, edges } = useMemo(
    () => ({
      nodes: layout(graph).map((n): Node => ({
        id: n.path,
        position: { x: n.x, y: n.y },
        data: { label: n.title },
      })),
      edges: graph.links.map((l): Edge => ({
        id: `${l.from}>${l.to}`,
        source: l.from,
        target: l.to,
      })),
    }),
    [graph],
  )
  return (
    <ReactFlowProvider>
      <div aria-label="Graph" className="h-[28rem] w-full">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodesDraggable={false}
          nodesConnectable={false}
          fitView
          onNodeClick={(_, node) => onOpen(node.id)}
        >
          <Background />
        </ReactFlow>
      </div>
    </ReactFlowProvider>
  )
}
