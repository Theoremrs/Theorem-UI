// SOURCING: the canvas's own store and controls (lib/patch/store, param-widgets), what is
// chosen on it (lib/patch/open-canvas), and an arranged panel (studio/graph-chrome). A
// canvas's nodes are set on the nodes themselves, and still are: this is a second place
// to do it, for a person who wants one. Nothing here is state of its own.
import { useStore } from 'zustand'
import { Sidebar, SidebarProvider } from '@/components/coss/sidebar'
import { Section } from '@/components/program/section'
import GraphChrome from '@/components/studio/graph-chrome'
import { Button } from '@/components/ui/button'
import { paramHandle, targetHandleOf } from '@/lib/patch/connect'
import { nodeName } from '@/lib/patch/look'
import { useOpenCanvas } from '@/lib/patch/open-canvas'
import { paramFields, shownValue } from '@/lib/patch/schema'
import type { PatchStore } from '@/lib/patch/store'
import { MARK_LABEL, doesWork, nodeLook, runLabel, runTargets } from './node-state'
import { ParamControl } from './param-widgets'

/** What is chosen, when it is one node: the one there is something to say about. */
const useChosen = () => useOpenCanvas(({ selected }) => (selected.length === 1 ? selected[0] : undefined))

function CanvasCommands({ store }: { store: PatchStore }) {
  const patch = useStore(store, (state) => state.view?.patch)
  const running = useStore(store, (state) => state.running)
  const undoing = useStore(store, (state) => state.undoStack.length > 0)
  const redoing = useStore(store, (state) => state.redoStack.length > 0)
  const { run, cancel, undo, redo, specFor } = store.getState()
  const chosen = useChosen()
  const node = patch?.nodes.find(({ id }) => id === chosen)
  const one = patch && node && !node.disabled && doesWork(specFor(node.op), patch, node.id) ? node.id : undefined
  const targets = !patch ? [] : one ? [one] : runTargets(patch, specFor)
  const going = Object.keys(running)
  return (
    <div role="toolbar" aria-label="Canvas commands" className="flex flex-wrap items-center gap-1 border-b border-separator px-3 py-2">
      {going.length > 0 ? (
        <Button size="sm" onClick={() => going.forEach((id) => void cancel(id))}>
          Stop
        </Button>
      ) : (
        <Button
          size="sm"
          focusableWhenDisabled
          disabled={!targets.length}
          onClick={async () => {
            // One after another: each starts once the last has been taken up.
            for (const id of targets) await run(id, one ? runLabel(specFor(node!.op), store.getState().view?.status[id]).force : undefined)
          }}
        >
          {one ? 'Run this node' : 'Run canvas'}
        </Button>
      )}
      <span className="flex-1" />
      <Button size="sm" variant="ghost" disabled={!undoing} onClick={undo}>
        Undo canvas
      </Button>
      <Button size="sm" variant="ghost" disabled={!redoing} onClick={redo}>
        Redo canvas
      </Button>
    </div>
  )
}

function ChosenNode({ store }: { store: PatchStore }) {
  const chosen = useChosen()
  const many = useOpenCanvas(({ selected }) => selected.length)
  const patch = useStore(store, (state) => state.view?.patch)
  const status = useStore(store, (state) => (chosen ? state.view?.status[chosen] : undefined))
  const lastRun = useStore(store, (state) => (chosen ? state.lastRun[chosen] : undefined))
  const running = useStore(store, (state) => chosen !== undefined && chosen in state.running)
  // A new list of kinds of node can say more about this one.
  useStore(store, (state) => state.catalog)
  const node = patch?.nodes.find(({ id }) => id === chosen)
  if (!patch || !node)
    return (
      <Section title="Selected node">
        <p className="text-ink-muted">{many > 1 ? `${many} nodes are chosen. Choose one to set it here.` : 'Choose a node on the canvas to set it here.'}</p>
      </Section>
    )
  const { specFor, edit } = store.getState()
  const spec = specFor(node.op)
  const titleOf = (id: string) => {
    const other = patch.nodes.find((one) => one.id === id)
    return (other && (other.label || specFor(other.op)?.title || other.op)) ?? id
  }
  const look = nodeLook({ nodeId: node.id, patch, status, lastRun, running, titleOf })
  const wired = new Set(patch.wires.filter(({ to }) => to.node === node.id).map((wire) => targetHandleOf(wire, spec)))
  const fields = paramFields(spec)
  return (
    <Section title={nodeName(patch, node, spec?.title || node.op)}>
      <p className="text-ink-muted">
        {spec?.title || node.op}
        {look.mark !== 'empty' && `. ${node.disabled ? 'Skipped' : MARK_LABEL[look.mark]}.`}
      </p>
      {look.message && <p className={look.mark === 'failed' ? 'text-destructive' : 'text-ink-muted'}>{look.message}</p>}
      {/* By node, so what was being typed for one is never left standing on the next. */}
      <div key={node.id} className="flex flex-col gap-2">
        {fields.map((field) =>
          wired.has(paramHandle(field.name)) ? (
            <span key={field.name} className="flex items-center justify-between text-[11px] text-ink-muted">
              <span>{field.label}</span>
              <span>from a wire</span>
            </span>
          ) : (
            <ParamControl
              key={field.name}
              field={field}
              value={shownValue(field, node.params)}
              onChange={(value) => edit([{ edit: 'set_param', node_id: node.id, name: field.name, value }])}
            />
          ),
        )}
        {!fields.length && <p className="text-ink-muted">This node has nothing to set.</p>}
      </div>
    </Section>
  )
}

/** The panel a person has put beside their canvases. */
export default function PatchPanel({ store }: { store: PatchStore }) {
  return (
    <SidebarProvider className="min-h-0 w-80 shrink-0 max-md:h-1/2 max-md:w-full">
      <Sidebar
        side="right"
        collapsible="none"
        className="w-full border-l border-separator bg-artifact max-md:border-t max-md:border-l-0"
      >
        <GraphChrome
          of="patch"
          parts={{
            'command.bar': <CanvasCommands store={store} />,
            'selection.inspector': <ChosenNode store={store} />,
          }}
        />
      </Sidebar>
    </SidebarProvider>
  )
}
