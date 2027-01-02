// SOURCING: coss Badge / Menu, ui Button, the patch store, open-canvas selection state,
// and scoped canvas views. Selection- and run-aware contextual sidebar header:
// - Selection (1+ blocks): block title, operator/model summary, semantic status badge,
//   and quick actions (Run through block, Inspect, Bypass).
// - Active run or pending approval (no selection): live status + Focus block.
// - Idle: compact editable canvas title + single-row action bar (+ Add block, Run,
//   and overflow Menu for Package as reusable block & Show as outline).
import { Link } from '@tanstack/react-router'
import {
  Crosshair,
  ListTree,
  MoreHorizontal,
  Package,
  Play,
  Plus,
  Power,
  SlidersHorizontal,
  Square,
} from 'lucide-react'
import { QueryClientContext } from '@tanstack/react-query'
import { useContext, useState } from 'react'
import { useStore } from 'zustand'
import { Badge } from '@/components/coss/badge'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { useOpenCanvas } from '@/lib/patch/open-canvas'
import type { OpenCanvasTools } from '@/lib/patch/open-canvas'
import { nodeName } from '@/lib/patch/look'
import type { PatchStore } from '@/lib/patch/store'
import { cn } from '@/lib/utils'
import { canvasMark, doesWork, nodeLook, runTargets } from './node-state'
import { cancelBlockRun, hasRunGoing } from './run-control'
import type { Mark } from './node-state'

type BadgeTone =
  | 'secondary'
  | 'outline'
  | 'info'
  | 'success'
  | 'warning'
  | 'error'

/** Green is for Current alone: the theme's `secondary` is teal, so a neutral state uses `outline`. */
export const STATUS_BADGE: Record<Mark, { label: string; variant: BadgeTone }> = {
  running: { label: 'Running', variant: 'info' },
  awaiting_approval: { label: 'Approval needed', variant: 'warning' },
  parked: { label: 'Needs attention', variant: 'warning' },
  interrupted: { label: 'Interrupted', variant: 'warning' },
  failed: { label: 'Failed', variant: 'error' },
  waiting: { label: 'Waiting', variant: 'warning' },
  stale: { label: 'Out of date', variant: 'outline' },
  empty: { label: 'Not run yet', variant: 'outline' },
  done: { label: 'Current', variant: 'success' },
}

function TitleInput({
  title,
  onRename,
}: {
  title: string
  onRename: (next: string) => void
}) {
  const [draft, setDraft] = useState<string>()
  const commit = () => {
    const typed = draft?.trim()
    if (typed && typed !== title) onRename(typed)
    setDraft(undefined)
  }
  return (
    <input
      aria-label="Canvas name"
      value={draft ?? title}
      placeholder="Untitled canvas"
      onFocus={() => setDraft(title)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          setDraft(title)
          const field = event.currentTarget
          setTimeout(() => field.blur())
        }
      }}
      className="-mx-1 block w-[calc(100%+0.5rem)] min-w-0 truncate rounded-sm bg-transparent px-1 text-sm leading-tight font-semibold text-ink outline-none placeholder:text-ink-faint hover:bg-hover/70 focus-visible:bg-sheet focus-visible:ring-1 focus-visible:ring-focus"
    />
  )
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
  const patch = useStore(store, (state) => state.view?.patch)
  const statusMap = useStore(store, (state) => state.view?.status)
  const lastRunMap = useStore(store, (state) => state.lastRun)
  const pendingPrograms = useStore(store, (state) => state.pendingPrograms)
  const runningMap = useStore(store, (state) => state.running)
  const starting = useStore(store, (state) => state.starting)
  const shared = useStore(store, (state) => state.view?.published === true)
  const specFor = useStore(store, (state) => state.specFor)
  const selectedIds = useOpenCanvas((state) =>
    state.store === store ? state.selected : [],
  )

  const queryClient = useContext(QueryClientContext)
  const patchId = patch?.id
  const viewId = `patch-view:${patchId ?? ''}`
  const drawn = useScopedCanvasViews((views) => viewId in views.views)
  const asList = useScopedCanvasViews(
    (views) => views.views[viewId]?.outlineMode === true,
  )
  const [sharing, setSharing] = useState(false)

  if (!patch || !patchId) return null

  const title = patch.title ?? ''
  const isSilentPure = (id: string) =>
    patch.nodes.find((n) => n.id === id)?.op === 'compare'
  const visibleRunningIds = Object.keys(runningMap).filter(
    (id) => !isSilentPure(id) && patch.nodes.some((n) => n.id === id),
  )
  const busy = visibleRunningIds.length > 0
  const targets = runTargets(patch, specFor)
  const runnable = targets.length > 0

  const titleOf = (id: string) => {
    const candidate = patch.nodes.find((n) => n.id === id)
    if (!candidate) return id
    return nodeName(
      patch,
      candidate,
      specFor(candidate.op)?.title ?? candidate.op,
    )
  }

  const markOfNode = (nodeId: string): Mark => {
    const silent = isSilentPure(nodeId)
    const mark = nodeLook({
      nodeId,
      patch,
      status: statusMap?.[nodeId],
      lastRun: lastRunMap[nodeId],
      pendingProgram: pendingPrograms[nodeId],
      running: !silent && nodeId in runningMap,
      titleOf,
    }).mark
    if (silent && (mark === 'stale' || mark === 'empty' || mark === 'running'))
      return 'done'
    return mark
  }

  const workingMarks = patch.nodes
    .filter(
      (node) => !node.disabled && doesWork(specFor(node.op), patch, node.id),
    )
    .map((node) => markOfNode(node.id))
  const overallMark = canvasMark(workingMarks)

  // Selected nodes currently present on this canvas.
  const selectedNodes = patch.nodes.filter((n) => selectedIds.includes(n.id))
  const singleSelected =
    selectedNodes.length === 1 ? selectedNodes[0] : undefined

  // Active running or pending-approval block when nothing is selected.
  const activeRunNodeId =
    visibleRunningIds[0] ??
    Object.keys(pendingPrograms).find((id) =>
      patch.nodes.some((n) => n.id === id),
    )

  const runAll = async () => {
    for (const nodeId of runTargets(patch, specFor)) {
      await store.getState().run(nodeId)
    }
  }
  const stopAll = () => {
    for (const nodeId of Object.keys(runningMap)) {
      void store.getState().cancel(nodeId)
    }
  }
  const toggleShare = async () => {
    if (sharing) return
    setSharing(true)
    try {
      await store.getState().share(!shared)
    } finally {
      setSharing(false)
    }
  }
  const toggleOutline = () => {
    useScopedCanvasViews.getState().setOutlineMode(viewId, !asList)
  }

  return (
    <article
      data-slot="canvas-context-header"
      aria-label={`Canvas: ${title || 'Untitled canvas'}`}
      className={cn(
        'mx-1.5 flex shrink-0 flex-col gap-2 rounded-md border border-separator/70 bg-raised px-2.5 py-2',
        className,
      )}
    >
      <header className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-md border border-separator/80 bg-sheet/60"
        >
          <Icon.Canvas className="size-4 text-ink-muted" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <TitleInput
            title={title}
            onRename={(next) =>
              store.getState().edit([{ edit: 'set_title', title: next }])
            }
          />
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-ink-muted">
            {space && (
              <Link
                to="/spaces"
                search={{ space: space.projectId }}
                className="truncate hover:text-ink"
              >
                {space.title}
              </Link>
            )}
            {overallMark && (
              <Badge
                role="status"
                size="sm"
                variant={STATUS_BADGE[overallMark].variant}
                className="text-[10px]"
              >
                {STATUS_BADGE[overallMark].label}
              </Badge>
            )}
          </div>
        </div>
      </header>

      {selectedNodes.length > 0 ? (
        <section
          data-slot="canvas-context-selection"
          aria-label="Selected block"
          className="flex flex-col gap-1.5 rounded-md border border-separator/80 bg-sheet p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs font-medium text-ink">
              {singleSelected
                ? titleOf(singleSelected.id)
                : `${selectedNodes.length} blocks selected`}
            </span>
            {singleSelected && (
              <Badge
                size="sm"
                variant={STATUS_BADGE[markOfNode(singleSelected.id)].variant}
                className="shrink-0 text-[10px]"
              >
                {STATUS_BADGE[markOfNode(singleSelected.id)].label}
              </Badge>
            )}
          </div>
          {singleSelected && (
            <p className="truncate text-[11px] text-ink-muted">
              {[
                specFor(singleSelected.op)?.title ?? singleSelected.op,
                typeof singleSelected.params?.model === 'string'
                  ? singleSelected.params.model
                  : undefined,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {singleSelected &&
              (hasRunGoing(
                { running: runningMap, pendingPrograms, starting },
                singleSelected.id,
                store.getState().specFor(singleSelected.op)?.effect,
              ) ? (
                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  className="min-h-8 gap-1.5 px-3.5 text-[11px]"
                  onClick={() =>
                    void cancelBlockRun(store, singleSelected.id, queryClient)
                  }
                >
                  Cancel run
                </Button>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="default"
                  className="min-h-8 gap-1.5 px-3.5 text-[11px]"
                  onClick={() => void store.getState().run(singleSelected.id)}
                >
                  <Play aria-hidden="true" className="size-3" />
                  Run through block
                </Button>
              ))}
            {singleSelected && tools?.openInspector && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="min-h-8 gap-1.5 px-3.5 text-[11px]"
                onClick={() => tools.openInspector?.(singleSelected.id)}
              >
                <SlidersHorizontal aria-hidden="true" className="size-3" />
                Inspect
              </Button>
            )}
            {singleSelected && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                aria-pressed={singleSelected.disabled === true}
                className="min-h-8 gap-1.5 px-3.5 text-[11px]"
                onClick={() =>
                  store.getState().edit([
                    {
                      edit: 'set_disabled',
                      node_id: singleSelected.id,
                      disabled: !singleSelected.disabled,
                    },
                  ])
                }
              >
                <Power aria-hidden="true" className="size-3" />
                Bypass
              </Button>
            )}
          </div>
        </section>
      ) : activeRunNodeId ? (
        <section
          data-slot="canvas-context-active-run"
          aria-label="Active block run"
          className="flex items-center justify-between gap-2 rounded-md border border-separator/80 bg-sheet px-2.5 py-2"
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-xs font-medium text-ink">
              {titleOf(activeRunNodeId)}
            </span>
            <Badge
              size="sm"
              variant={STATUS_BADGE[markOfNode(activeRunNodeId)].variant}
              className="w-fit text-[10px]"
            >
              {STATUS_BADGE[markOfNode(activeRunNodeId)].label}
            </Badge>
          </div>
          {tools?.focusNode && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="min-h-8 shrink-0 gap-1.5 px-3.5 text-[11px]"
              onClick={() => tools.focusNode?.(activeRunNodeId)}
            >
              <Crosshair aria-hidden="true" className="size-3" />
              Focus block
            </Button>
          )}
        </section>
      ) : null}

      <footer className="flex min-w-0 items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!tools}
          className="min-h-8 gap-1 px-2.5 text-[11px]"
          onClick={() => tools?.openNodeList()}
        >
          <Plus aria-hidden="true" className="size-3" />
          Add block
        </Button>
        {busy ? (
          <Button
            type="button"
            size="xs"
            variant="default"
            className="min-h-8 gap-1 px-2.5 text-[11px]"
            onClick={stopAll}
          >
            <Square aria-hidden="true" className="size-3" />
            Stop
          </Button>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="default"
            disabled={!runnable}
            title={
              runnable
                ? 'Run every block on this canvas that is out of date.'
                : 'Add a block that does work before running.'
            }
            className="min-h-8 gap-1 px-2.5 text-[11px]"
            onClick={() => void runAll()}
          >
            <Play aria-hidden="true" className="size-3" />
            Run
          </Button>
        )}

        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="More canvas actions"
                title="More canvas actions"
                className="ms-auto min-h-8 min-w-8"
              />
            }
          >
            <MoreHorizontal aria-hidden="true" className="size-3.5" />
          </MenuTrigger>
          <MenuPopup align="end" className="min-w-48">
            <MenuItem disabled={sharing} onClick={() => void toggleShare()}>
              <Package aria-hidden="true" className="size-3.5" />
              {shared
                ? 'Unpublish reusable block'
                : 'Package as reusable block'}
            </MenuItem>
            {drawn && (
              <>
                <MenuSeparator />
                <MenuItem onClick={toggleOutline}>
                  <ListTree aria-hidden="true" className="size-3.5" />
                  {asList ? 'Show as canvas' : 'Show as outline'}
                </MenuItem>
              </>
            )}
          </MenuPopup>
        </Menu>
      </footer>
    </article>
  )
}
