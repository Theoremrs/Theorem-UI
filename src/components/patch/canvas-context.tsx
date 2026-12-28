// SOURCING: the shell's ContextHeader (the card), the patch store (the open canvas), the
// scoped canvas views (whether the canvas is shown as a list). The open canvas as the
// sidebar shows it: its name, where it stands, what is on it, and the things done to the
// whole canvas. It reads the canvas only, never what is selected on it, so it stays as it
// is while nodes are picked.
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useStore } from 'zustand'
import { Icon } from '@/components/icons'
import { ContextHeader } from '@/components/shell/context-header'
import type {
  ContextLink,
  ContextModel,
  ContextState,
} from '@/components/shell/context-header'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import type { OpenCanvasTools } from '@/lib/patch/open-canvas'
import { heldField } from '@/lib/patch/role'
import type { PatchStore } from '@/lib/patch/store'
import { useChromeLayout } from '@/lib/studio/chrome'
import { useStudioPart } from '@/lib/studio/settings'
import { canvasMark, doesWork, nodeLook, runTargets } from './node-state'
import type { Mark } from './node-state'

const STATE: Record<Mark, ContextState> = {
  running: { label: 'Running', tone: 'live' },
  failed: { label: 'Failed', tone: 'bad' },
  waiting: { label: 'Waiting', tone: 'warn' },
  stale: { label: 'Out of date', tone: 'quiet' },
  empty: { label: 'Not run yet', tone: 'quiet' },
  done: { label: 'Up to date', tone: 'good' },
}

/** Where the canvas stands, from where each of its working nodes stands. */
function useCanvasState(store: PatchStore): ContextState | undefined {
  // One word out of the store, so a node's own progress redraws the header only when
  // the canvas as a whole reads differently.
  const mark = useStore(store, (state) => {
    const patch = state.view?.patch
    if (!patch) return undefined
    const marks = patch.nodes
      .filter(
        (node) =>
          !node.disabled && doesWork(state.specFor(node.op), patch, node.id),
      )
      .map(
        (node) =>
          nodeLook({
            nodeId: node.id,
            patch,
            status: state.view?.status[node.id],
            lastRun: state.lastRun[node.id],
            running: node.id in state.running,
            titleOf: (id) => id,
          }).mark,
      )
    return canvasMark(marks)
  })
  return mark ? STATE[mark] : undefined
}

export function CanvasContextHeader({
  store,
  tools,
  space,
  className,
}: {
  store: PatchStore
  tools?: OpenCanvasTools
  /** The Space the canvas is kept in, when it is in one. */
  space?: { projectId: string; title: string }
  className?: string
}) {
  const patchId = useStore(store, (state) => state.view?.patch.id)
  const title = useStore(store, (state) => state.view?.patch.title ?? '')
  const shared = useStore(store, (state) => state.view?.published === true)
  const busy = useStore(store, (state) => Object.keys(state.running).length > 0)
  // Three numbers, joined so the selector hands back the same value until one changes.
  const counts = useStore(store, (state) => {
    const patch = state.view?.patch
    if (!patch) return '0,0,0'
    const inputs = patch.nodes.filter(
      (node) => heldField(state.specFor(node.op)) !== undefined,
    ).length
    return `${inputs},${patch.nodes.length - inputs},${patch.wires.length}`
  })
  const runnable = useStore(store, (state) => {
    const patch = state.view?.patch
    return patch ? runTargets(patch, state.specFor).length > 0 : false
  })
  const state = useCanvasState(store)
  const viewId = `patch-view:${patchId ?? ''}`
  // The drawn canvas keeps its own view; until it is drawn there is no list to show.
  const drawn = useScopedCanvasViews((views) => viewId in views.views)
  const asList = useScopedCanvasViews(
    (views) => views.views[viewId]?.outlineMode === true,
  )
  const [sharing, setSharing] = useState(false)
  const arranged = useStudioPart('graph')
  const panel = useChromeLayout((layout) => layout.patch)

  if (!patchId) return null
  const [inputs, transformers, wires] = counts.split(',')

  const runAll = async () => {
    const { view, specFor, run } = store.getState()
    if (!view) return
    // One after another: each starts once the last has been taken up.
    for (const nodeId of runTargets(view.patch, specFor)) await run(nodeId)
  }
  const stopAll = () => {
    const { running, cancel } = store.getState()
    for (const nodeId of Object.keys(running)) void cancel(nodeId)
  }

  const links: Array<ContextLink> = [
    ...(space
      ? [
          {
            label: 'Space',
            Mark: Icon.Canvas,
            value: space.title,
            title: `Open ${space.title}`,
            render: <Link to="/spaces" search={{ space: space.projectId }} />,
          } satisfies ContextLink,
        ]
      : []),
    {
      label: 'Use as a node',
      Mark: Icon.Share,
      value: sharing ? '…' : shared ? 'On' : 'Off',
      pressed: shared,
      title: shared
        ? 'This canvas is in the node list. Click to take it out.'
        : 'Add this canvas to the node list, so other canvases can use it as one node. Canvas input and Canvas output nodes choose what goes in and what comes out.',
      onAct: () => {
        if (sharing) return
        setSharing(true)
        void store
          .getState()
          .share(!shared)
          .finally(() => setSharing(false))
      },
    },
    ...(drawn
      ? [
          {
            label: 'Show as a list',
            Mark: Icon.Outline,
            value: asList ? 'On' : 'Off',
            pressed: asList,
            title: 'Read the canvas as a plain list of its nodes.',
            onAct: () =>
              useScopedCanvasViews.getState().setOutlineMode(viewId, !asList),
          } satisfies ContextLink,
        ]
      : []),
    ...(arranged
      ? [
          {
            label: 'My own panel',
            Mark: Icon.Panels,
            value: panel ? 'On' : 'Off',
            pressed: panel,
            title: 'Keep commands and the chosen node beside the canvas, in your own order.',
            onAct: () => useChromeLayout.setState({ patch: !panel }),
          } satisfies ContextLink,
        ]
      : []),
  ]

  const model: ContextModel = {
    kind: 'Canvas',
    title,
    untitled: 'Untitled canvas',
    mark: <Icon.Network className="size-[22px]" />,
    rename: (next) => store.getState().edit([{ edit: 'set_title', title: next }]),
    state,
    facts: [
      { label: 'Inputs', value: inputs ?? '0' },
      { label: 'Transformers', value: transformers ?? '0' },
      { label: 'Wires', value: wires ?? '0' },
    ],
    links,
    actions: [
      {
        label: '+ Node',
        title: 'Add a node. You can also press / on the canvas.',
        disabled: !tools,
        onAct: () => tools?.openNodeList(),
      },
      busy
        ? {
            label: 'Stop',
            primary: true,
            title: 'Stop what is running.',
            onAct: stopAll,
          }
        : {
            label: 'Run',
            primary: true,
            disabled: !runnable,
            title: runnable
              ? 'Run every transformer on this canvas that is out of date.'
              : 'Nothing on this canvas has work to do yet.',
            onAct: () => void runAll(),
          },
    ],
  }
  return <ContextHeader model={model} className={className} />
}
