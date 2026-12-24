// SOURCING: the run rail's own way of starting a run (./run-rail) and the graph's own
// history (lib/program/store), as one row. It has no state: what it shows and does is
// the graph's, wherever it is put.
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { useProgramDoc } from '@/lib/program/store'
import { useStartRun } from './run-rail'

export function CommandStrip() {
  const { busy, held, start } = useStartRun()
  const past = useProgramDoc((doc) => doc.past.length)
  const future = useProgramDoc((doc) => doc.future.length)
  const undo = useProgramDoc((doc) => doc.undo)
  const redo = useProgramDoc((doc) => doc.redo)
  return (
    <div role="toolbar" aria-label="Graph commands" className="flex flex-wrap items-center gap-1 border-b border-separator px-3 py-2">
      <Button size="sm" disabled={held} onClick={start}>
        <Icon.Play />
        {busy ? 'Running' : 'Run program'}
      </Button>
      <span className="flex-1" />
      <Button size="sm" variant="ghost" disabled={!past} onClick={undo}>
        Undo graph
      </Button>
      <Button size="sm" variant="ghost" disabled={!future} onClick={redo}>
        Redo graph
      </Button>
    </div>
  )
}
