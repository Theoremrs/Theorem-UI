// SOURCING: @xyflow/react and d3-force, the pair the Notes graph (objects/object-graph) is built on, laid out as React Flow's own force-layout example does. ObjectGraph itself reads the signed-in object library through hooks and cannot take a published site's pages, so this draws the same kind of graph from the pages' own links.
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
import { sitePathOf } from '@/lib/theorem/notes-index/publish'
import type { PublicPage } from '@/lib/theorem/notes-index/publish'

/** The published pages, and the links between them. */
export function siteGraph(
  slug: string,
  pages: ReadonlyMap<string, PublicPage>,
) {
  const edges = new Set<string>()
  for (const [path, page] of pages)
    for (const link of page.links) {
      if (!link.published) continue
      const to = sitePathOf(link.href, slug)
      if (to !== path && pages.has(to)) edges.add(`${path}\n${to}`)
    }
  return {
    nodes: [...pages].map(([path, page]) => ({ path, title: page.title })),
    links: [...edges].map((e) => {
      const [from, to] = e.split('\n') as [string, string]
      return { from, to }
    }),
  }
}

function layout(graph: ReturnType<typeof siteGraph>) {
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
  slug,
  pages,
  onOpen,
}: {
  slug: string
  pages: ReadonlyMap<string, PublicPage>
  onOpen: (path: string) => void
}) {
  const { nodes, edges } = useMemo(() => {
    const graph = siteGraph(slug, pages)
    return {
      nodes: layout(graph).map((n): Node => ({
        id: n.path,
        position: { x: n.x ?? 0, y: n.y ?? 0 },
        data: { label: n.title },
      })),
      edges: graph.links.map((l): Edge => ({
        id: `${l.from}>${l.to}`,
        source: l.from,
        target: l.to,
      })),
    }
  }, [slug, pages])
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
