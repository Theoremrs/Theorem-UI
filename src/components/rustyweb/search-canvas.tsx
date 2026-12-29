import { useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Background, Controls, ReactFlow, useNodesState } from '@xyflow/react'
import type { Edge, Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Button } from '@/components/ui/button'
import type { SearchResult } from './search-results'

const limit = 20
const rowWidth = 180
const pitch = 68
const nodeStyle = {
  width: rowWidth,
  padding: 10,
  maxHeight: 56,
  overflow: 'hidden',
  overflowWrap: 'anywhere',
  color: 'var(--foreground)',
  backgroundColor: 'var(--background)',
  borderColor: 'var(--border)',
} as const

function graph(query: string, rows: SearchResult[], grouped: boolean) {
  const nodes: Node[] = [
    {
      id: 'run',
      position: { x: 0, y: 0 },
      data: { label: query },
      style: nodeStyle,
      ariaLabel: 'Search query',
    },
  ]
  const edges: Edge[] = []
  const origins = new Map<string, SearchResult[]>()
  for (const result of rows) {
    const origin = grouped ? (result.domain ?? 'Without a domain') : 'Sources'
    const group = origins.get(origin) ?? []
    group.push(result)
    origins.set(origin, group)
  }
  let offset = 0
  for (const [origin, group] of origins) {
    const parentId = `origin:${origin}`
    const source = grouped ? parentId : 'run'
    if (grouped) {
      nodes.push({
        id: parentId,
        position: { x: offset, y: 120 },
        data: { label: origin },
        style: nodeStyle,
        ariaLabel: origin,
      })
      edges.push({ id: source, source: 'run', target: source })
    }
    for (const [index, row] of group.entries()) {
      const id = `source:${row.id}`
      nodes.push({
        id,
        position: { x: offset, y: (grouped ? 222 : 120) + index * pitch },
        data: { label: row.title },
        style: nodeStyle,
        ariaLabel: row.title,
      })
      edges.push({ id, source, target: id })
    }
    offset += rowWidth + 36
  }
  return { nodes, edges }
}

export default function SearchCanvas({
  rows,
  query,
  details,
}: {
  rows: SearchResult[]
  query: string
  details: (row: SearchResult) => ReactNode
}) {
  const id = useId()
  const [grouped, setGrouped] = useState(true)
  const [picked, select] = useState('')
  const loaded = useMemo(() => rows.slice(0, limit), [rows])
  const layout = useMemo(
    () => graph(query, loaded, grouped),
    [query, loaded, grouped],
  )
  const [nodes, setNodes, changeNodes] = useNodesState(layout.nodes)
  const selected = loaded.find((row) => row.id === picked)

  return (
    <section className="grid min-w-0 gap-3" aria-label="Search canvas">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Showing {loaded.length} of {rows.length} loaded sources.
        </p>
        <Button
          type="button"
          aria-pressed={grouped}
          variant="outline"
          onClick={() => {
            setNodes(graph(query, loaded, !grouped).nodes)
            setGrouped(!grouped)
          }}
        >
          Group by domain
        </Button>
      </div>
      <div className="h-80 min-w-0 overflow-hidden rounded-lg border border-border bg-background">
        <ReactFlow
          nodes={nodes}
          edges={layout.edges}
          onNodesChange={changeNodes}
          onNodeClick={(_, node) => {
            if (node.id.startsWith('source:'))
              select(node.id.slice('source:'.length))
          }}
          fitView
          nodesConnectable={false}
          edgesFocusable={false}
          proOptions={{ hideAttribution: true }}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      {loaded.length > 0 && (
        <div className="grid min-w-0 gap-2">
          <label className="text-sm font-medium" htmlFor={id}>
            Inspect source
          </label>
          <select
            id={id}
            value={picked}
            onChange={(event) => select(event.currentTarget.value)}
            className="min-h-9 w-fit max-w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">Choose a source</option>
            {loaded.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title}
              </option>
            ))}
          </select>
          {selected && details(selected)}
        </div>
      )}
    </section>
  )
}
