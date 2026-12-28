// SOURCING: @tanstack/react-query over Theorem's starters; ./new-graph saves a graph and
// opens it, ./program-surface is the editor (React Flow canvas, header toolbar, run rail).
// Spaces opens this for /spaces?mediaGraph=<saved program id>; `new` asks which starter to begin from.
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { listStarters, programKeys } from '@/lib/program/api'
import { spaceIdFor } from '@/lib/theorem/spaces'
import { useNewGraph } from './new-graph'
import { ProgramSurface } from './program-surface'
import { ToolError } from './section'

export const NEW_MEDIA_GRAPH = 'new'

/** Where a new media graph begins: a blank canvas or one of Theorem's starters. */
function MediaEditorStart({ projectId }: { projectId?: string }) {
  const starters = useQuery({
    queryKey: programKeys.starters(),
    queryFn: listStarters,
  })
  const create = useNewGraph()
  const placement = projectId
    ? { projectId, spaceId: spaceIdFor(projectId), replace: true }
    : { replace: true }
  return (
    <section
      aria-labelledby="media-editor-start"
      className="h-full overflow-auto px-6 py-10 text-sm text-ink"
    >
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="space-y-1">
          <h1 id="media-editor-start" className="text-xl font-medium">
            New media graph
          </h1>
          <p className="text-ink-muted">
            Begin from a starter, or from a blank canvas and add nodes yourself.
          </p>
        </header>
        <ToolError error={starters.error ?? create.error} />
        <ul className="grid gap-2 sm:grid-cols-2">
          <li>
            <Button
              type="button"
              variant="outline"
              className="h-auto w-full flex-col items-start gap-1 px-3.5 py-3 text-left whitespace-normal"
              disabled={create.isPending}
              onClick={() => create.mutate(placement)}
            >
              <span className="font-medium">Blank graph</span>
              <span className="text-xs font-normal text-ink-muted">
                An empty canvas.
              </span>
            </Button>
          </li>
          {starters.data?.map((starter) => (
            <li key={starter.name}>
              <Button
                type="button"
                variant="outline"
                className="h-auto w-full flex-col items-start gap-1 px-3.5 py-3 text-left whitespace-normal"
                disabled={create.isPending}
                onClick={() => create.mutate({ ...placement, starter })}
              >
                <span className="font-medium">{starter.name}</span>
                {starter.intent && (
                  <span className="line-clamp-2 text-xs font-normal text-ink-muted">
                    {starter.intent}
                  </span>
                )}
                <span className="text-xs font-normal text-ink-faint tabular-nums">
                  {starter.nodes.length} nodes
                </span>
              </Button>
            </li>
          ))}
        </ul>
        {starters.isPending && <p role="status">Loading starters…</p>}
      </div>
    </section>
  )
}

/** The media graph editor Spaces shows for ?mediaGraph=. */
export function MediaEditor({
  graphId,
  projectId,
}: {
  graphId: string
  projectId?: string
}) {
  return graphId === NEW_MEDIA_GRAPH ? (
    <MediaEditorStart projectId={projectId} />
  ) : (
    <ProgramSurface nodeId={graphId} />
  )
}
