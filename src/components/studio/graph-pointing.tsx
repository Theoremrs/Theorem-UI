// SOURCING: React Flow's own node elements, by the id it puts on them. While
// pointing, a press on the graph is taken before React Flow hears it, so no node
// moves, no wire starts and nothing runs. The marks are a stylesheet by node id:
// they follow zoom, scroll and a node drawn again without being placed.
import type { DOMAttributes, ReactNode, SyntheticEvent } from 'react'
import { usePicks } from '@/lib/studio/picks'
import { useCanvasSlot } from '@/lib/studio/slot'

const take = (event: SyntheticEvent) => {
  event.stopPropagation()
  if (event.cancelable) event.preventDefault()
}

const quoted = (id: string) => `"${id.replace(/["\\\n\r\f]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `)}"`

/** The marks for the nodes of `program` that the message names, numbered as it names them. */
function NodeMarks({ program }: { program: string }) {
  const byId = usePicks((s) => s.byId)
  const named = usePicks((s) => s.named)
  const lit = usePicks((s) => s.lit)
  const rules = named.flatMap((id, at) => {
    const pick = byId[id]
    if (pick?.place.kind !== 'node' || pick.owner.program.record !== program) return []
    const node = `[data-graph-pointing] .react-flow__node[data-id=${quoted(pick.place.node)}]`
    return [
      // The card itself: it can be a little wider than the box React Flow keeps for it.
      `${node}>:first-child{outline:${lit === id ? 4 : 2}px solid var(--teal);outline-offset:2px;border-radius:8px}`,
      `${node}::after{content:"${at + 1}";position:absolute;inset-inline-end:-6px;inset-block-start:-14px;min-width:20px;height:20px;padding-inline:4px;border-radius:10px;background:var(--teal);color:var(--color-artifact);font:500 12px/20px var(--font-sans,sans-serif);text-align:center;pointer-events:none}`,
    ]
  })
  return rules.length ? <style>{rules.join('\n')}</style> : null
}

/** The graph, which can be pointed at. It is one element for as long as the graph is open. */
export function GraphPointing({ program, children }: { program: string; children: ReactNode }) {
  const covered = useCanvasSlot((s) => s.covered)
  const onNode = useCanvasSlot((s) => s.onNode)
  const held: DOMAttributes<HTMLDivElement> = onNode
    ? {
        onPointerDownCapture: take,
        onMouseDownCapture: take,
        onTouchStartCapture: (event) => event.stopPropagation(),
        onDoubleClickCapture: take,
        onClickCapture: (event) => {
          const target = event.target instanceof Element ? event.target : undefined
          const node = target?.closest('.react-flow__node')?.getAttribute('data-id')
          // The graph's own buttons outside a node, such as zoom, still work.
          if (!node && !target?.closest('.react-flow__pane, .react-flow__edge')) return
          take(event)
          if (node) onNode(node)
        },
      }
    : {}
  return (
    <div className="h-full data-pointing:cursor-crosshair" data-graph-pointing="" data-pointing={onNode ? '' : undefined} inert={covered} {...held}>
      {children}
      <NodeMarks program={program} />
    </div>
  )
}
