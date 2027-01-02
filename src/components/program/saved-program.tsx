// Existing program records remain on the programmable_graph owner. Reading one
// must never create a PatchCanvas or start an editor's autosave or execution.
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { buttonVariants } from '@/components/ui/button'
import { loadProgram, programKeys } from '@/lib/program/api'
import { Json, ToolError } from './section'

// A graph can have hundreds of nodes. Mount the JSON viewer only for
// disclosures that are open, including the full definition.
function GraphDetails({ label, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false)
  return (
    <details
      className="border-b border-separator py-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer wrap-anywhere">{label}</summary>
      {open && <Json value={value} />}
    </details>
  )
}

export function SavedProgram({ nodeId }: { nodeId: string }) {
  const { data, error, isPending } = useQuery({
    queryKey: programKeys.load(nodeId),
    queryFn: () => loadProgram(nodeId),
  })
  if (isPending) return <p role="status">Opening saved graph…</p>
  if (error) return <ToolError error={error} />
  const { program } = data
  return (
    <article className="h-full overflow-auto px-6 py-10 text-sm text-ink">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-ink-muted">Saved graph · Read only</p>
            <h1 className="text-xl font-medium">{program.name}</h1>
            <p>{program.intent}</p>
          </div>
          <a
            href={`/spaces?mediaGraph=${encodeURIComponent(nodeId)}`}
            className={buttonVariants({ size: 'sm', variant: 'outline' })}
          >
            Open in editor
          </a>
        </header>
        <section>
          <h2 className="font-medium">Nodes ({program.nodes.length})</h2>
          {program.nodes.map((node) => (
            <GraphDetails
              key={node.id}
              label={node.id + ' · ' + node.block_id}
              value={node}
            />
          ))}
        </section>
        <section>
          <h2 className="font-medium">Connections ({program.edges.length})</h2>
          <ul>
            {program.edges.map((edge) => (
              <li key={edge.id} className="break-words">
                {edge.from_node}.{edge.from_port} → {edge.to_node}.
                {edge.to_port}
              </li>
            ))}
          </ul>
        </section>
        <GraphDetails label="Saved definition and layout" value={data} />
      </div>
    </article>
  )
}
