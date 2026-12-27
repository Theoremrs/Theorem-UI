// SOURCING: coss ui Toolbar, Tooltip, ui Button, and lucide-react icons. Fixed-screen-size
// floating selection toolbar rendered outside React Flow's scaled viewport so actions remain
// legible and clickable at any zoom tier (MG-P2-01).
import {
  Copy,
  GitBranch,
  Layers,
  Play,
  Power,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react'
import {
  Toolbar,
  ToolbarGroup,
  ToolbarSeparator,
} from '@/components/coss/toolbar'
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from '@/components/coss/tooltip'
import { Button } from '@/components/ui/button'
import { QueryClientContext } from '@tanstack/react-query'
import { useContext } from 'react'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import { cancelBlockRun, hasRunGoing } from './run-control'
import { resultItems } from '@/lib/patch/result'

export function SelectionToolbar({
  selectedIds,
  inspectorOpen,
  onToggleInspector,
  onDuplicate,
  onBranchOutput,
  onCombineOrCompare,
}: {
  selectedIds: ReadonlyArray<string>
  inspectorOpen: boolean
  onToggleInspector: () => void
  onDuplicate: () => void
  onBranchOutput: () => void
  onCombineOrCompare: () => void
}) {
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const running = usePatch((current) => current.running)
  const pendingPrograms = usePatch((current) => current.pendingPrograms)
  const starting = usePatch((current) => current.starting)
  const queryClient = useContext(QueryClientContext)
  const statusMap = usePatch((state) => state.view?.status)

  if (!patch || selectedIds.length === 0) return null

  const selectedNodes = patch.nodes.filter((node) =>
    selectedIds.includes(node.id),
  )
  if (selectedNodes.length === 0) return null

  const primary = selectedNodes[0]!
  const single = selectedNodes.length === 1
  const bypassed = selectedNodes.every((node) => node.disabled === true)
  const hasOutput = single && Boolean(resultItems(statusMap?.[primary.id]))

  const going = selectedNodes.filter((node) =>
    hasRunGoing(
      { running, pendingPrograms, starting },
      node.id,
      store.getState().specFor(node.op)?.effect,
    ),
  )
  const runSelected = (force: 'none' | 'target') => {
    for (const node of selectedNodes)
      if (!hasRunGoing(store.getState(), node.id))
        void store.getState().run(node.id, force)
  }
  const cancelSelected = () => {
    for (const node of going) void cancelBlockRun(store, node.id, queryClient)
  }

  const toggleBypass = () => {
    store.getState().edit(
      selectedNodes.map((node) => ({
        edit: 'set_disabled' as const,
        node_id: node.id,
        disabled: !bypassed,
      })),
    )
  }

  return (
    <div
      data-slot="selection-toolbar"
      className="td-chrome pointer-events-auto absolute top-14 left-1/2 z-30 max-w-[calc(100%-1rem)] -translate-x-1/2 overflow-x-auto sm:top-3 sm:left-3 sm:translate-x-0"
    >
      <Toolbar
        aria-label="Selected block actions"
        className="flex-wrap items-center gap-1 rounded-lg border-separator bg-raised/95 px-1.5 py-1 shadow-lg backdrop-blur-xs sm:flex-nowrap"
      >
        <ToolbarGroup aria-label="Execution">
          {going.length > 0 && (
            <Button
              type="button"
              size="xs"
              variant="destructive"
              className="min-h-8 gap-1.5 px-3.5 text-xs"
              onClick={cancelSelected}
            >
              Cancel run
            </Button>
          )}
          {going.length < selectedNodes.length && (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      className="min-h-8 gap-1.5 px-3.5 text-xs"
                      onClick={() => runSelected('none')}
                    />
                  }
                >
                  <Play aria-hidden="true" className="size-3.5" />
                  Run through block
                </TooltipTrigger>
                <TooltipPopup>
                  Run this block and stale inputs (⌘Enter)
                </TooltipPopup>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label="Rerun"
                      className="min-h-8 gap-1.5 px-3.5 text-xs"
                      onClick={() => runSelected('target')}
                    />
                  }
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" />
                  Rerun
                </TooltipTrigger>
                <TooltipPopup>
                  Generate a fresh output for this block
                </TooltipPopup>
              </Tooltip>
            </>
          )}
        </ToolbarGroup>

        <ToolbarSeparator orientation="vertical" />

        <ToolbarGroup aria-label="Block edits">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant={bypassed ? 'secondary' : 'ghost'}
                  aria-pressed={bypassed}
                  aria-keyshortcuts="B"
                  className="min-h-8 gap-1.5 px-3.5 text-xs"
                  onClick={toggleBypass}
                />
              }
            >
              <Power aria-hidden="true" className="size-3.5" />
              Bypass
            </TooltipTrigger>
            <TooltipPopup>Bypass block (B)</TooltipPopup>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  aria-keyshortcuts="Meta+D"
                  className="min-h-8 gap-1.5 px-3.5 text-xs"
                  onClick={onDuplicate}
                />
              }
            >
              <Copy aria-hidden="true" className="size-3.5" />
              Duplicate
            </TooltipTrigger>
            <TooltipPopup>Duplicate selection (⌘D)</TooltipPopup>
          </Tooltip>

          {hasOutput && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="min-h-8 gap-1.5 px-3.5 text-xs"
                    onClick={onBranchOutput}
                  />
                }
              >
                <GitBranch aria-hidden="true" className="size-3.5" />
                Branch
              </TooltipTrigger>
              <TooltipPopup>
                Branch from output as a new input block
              </TooltipPopup>
            </Tooltip>
          )}

          {selectedNodes.length >= 2 && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="min-h-8 gap-1.5 px-3.5 text-xs"
                    onClick={onCombineOrCompare}
                  />
                }
              >
                <Layers aria-hidden="true" className="size-3.5" />
                {selectedNodes.every((n) => n.op === 'input')
                  ? 'Combine into one'
                  : 'Compare / Group'}
              </TooltipTrigger>
              <TooltipPopup>Compare or combine selected blocks</TooltipPopup>
            </Tooltip>
          )}
        </ToolbarGroup>

        {single && (
          <>
            <ToolbarSeparator orientation="vertical" />
            <ToolbarGroup aria-label="Inspect">
              <Button
                type="button"
                size="xs"
                variant={inspectorOpen ? 'secondary' : 'ghost'}
                aria-pressed={inspectorOpen}
                className="min-h-9 gap-1.5 px-3.5 text-xs sm:min-h-8"
                onClick={onToggleInspector}
              >
                <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                Inspect
              </Button>
            </ToolbarGroup>
          </>
        )}
      </Toolbar>
    </div>
  )
}
