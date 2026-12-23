// SOURCING: @xyflow/react Panel, coss ui Popover & Dialog, @tanstack/react-query,
// modeled after ComfyUI's floating SelectionToolbox (SelectionToolbox.vue + AlignButton.vue):
// contextual actions for 1+ selected nodes (Inspect, Bypass, Mute, Duplicate, Delete)
// and multi-node alignment/distribution, framing (Group), and subgraph publishing.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Panel } from '@xyflow/react'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceBetween,
  Ban,
  Copy,
  Frame,
  PackagePlus,
  RedoDot,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/coss/input'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { extractSubgraph, programKeys, publishProgram } from '@/lib/program/api'
import type { ProgramPort } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import { cn } from '@/lib/utils'
import { ToolError } from './section'
import { useWorkbenchUi } from './workbench-ui'

type AlignKind =
  | 'left'
  | 'centerX'
  | 'right'
  | 'top'
  | 'centerY'
  | 'bottom'
  | 'distributeX'
  | 'distributeY'

function Ports({ title, ports }: { title: string; ports: Array<ProgramPort> }) {
  return (
    <div className="min-w-0 flex-1">
      <h4 className="mb-1 text-xs font-medium text-ink">{title}</h4>
      <ul className="flex flex-col gap-0.5 text-xs text-ink-muted">
        {ports.map((port) => (
          <li key={port.id} className="truncate" title={port.shape_id}>
            {port.id}
          </li>
        ))}
        {ports.length === 0 && <li>None</li>}
      </ul>
    </div>
  )
}

function PublishDialog({
  nodeIds,
  onClose,
}: {
  nodeIds: Array<string>
  onClose: () => void
}) {
  const program = useProgramDoc((doc) => doc.program)!
  const graph = useProgramDoc((doc) => doc.nodeId)
  const revision = useProgramDoc((doc) => doc.definitionRevision)
  const client = useQueryClient()
  const [name, setName] = useState(`${program.name} block`)
  // Keyed by the definition it was cut from: after an edit, an older answer is never what Publish sends.
  const extract = useQuery({
    queryKey: [...programKeys.all, 'subgraph', graph, revision, nodeIds, name],
    queryFn: () => extractSubgraph(program, nodeIds, name),
    enabled: name.trim().length > 0,
    retry: false,
  })
  const publish = useMutation({
    mutationFn: () => publishProgram(extract.data!.program),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: programKeys.catalog() })
      onClose()
    },
  })
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Publish {nodeIds.length} nodes as a block</DialogTitle>
      </DialogHeader>
      <Input
        size="sm"
        aria-label="Block name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <ToolError error={extract.error} />
      {extract.data && (
        <div className="flex gap-4">
          <Ports title="Inputs" ports={extract.data.boundary.inputs} />
          <Ports title="Outputs" ports={extract.data.boundary.outputs} />
        </div>
      )}
      <ToolError error={publish.error} />
      <Button
        className="self-end"
        size="sm"
        disabled={!extract.data || publish.isPending}
        onClick={() => publish.mutate()}
      >
        {publish.isPending ? 'Publishing' : 'Publish'}
      </Button>
    </DialogContent>
  )
}

function alignSelectedNodes(nodeIds: Array<string>, kind: AlignKind) {
  const doc = useProgramDoc.getState()
  const items = nodeIds.map((id) => {
    const pos = doc.positions[id] ?? { x: 0, y: 0 }
    const size = doc.sizes[id] ?? { width: 256, height: 140 }
    return { id, x: pos.x, y: pos.y, w: size.width, h: size.height }
  })
  if (items.length < 2) return

  const updates: Record<string, { x: number; y: number }> = {}
  if (kind === 'left') {
    const minX = Math.min(...items.map((n) => n.x))
    for (const n of items) updates[n.id] = { x: minX, y: n.y }
  } else if (kind === 'right') {
    const maxR = Math.max(...items.map((n) => n.x + n.w))
    for (const n of items) updates[n.id] = { x: maxR - n.w, y: n.y }
  } else if (kind === 'centerX') {
    const minX = Math.min(...items.map((n) => n.x))
    const maxR = Math.max(...items.map((n) => n.x + n.w))
    const mid = (minX + maxR) / 2
    for (const n of items) updates[n.id] = { x: Math.round(mid - n.w / 2), y: n.y }
  } else if (kind === 'top') {
    const minY = Math.min(...items.map((n) => n.y))
    for (const n of items) updates[n.id] = { x: n.x, y: minY }
  } else if (kind === 'bottom') {
    const maxB = Math.max(...items.map((n) => n.y + n.h))
    for (const n of items) updates[n.id] = { x: n.x, y: maxB - n.h }
  } else if (kind === 'centerY') {
    const minY = Math.min(...items.map((n) => n.y))
    const maxB = Math.max(...items.map((n) => n.y + n.h))
    const mid = (minY + maxB) / 2
    for (const n of items) updates[n.id] = { x: n.x, y: Math.round(mid - n.h / 2) }
  } else if (kind === 'distributeX' && items.length >= 3) {
    const sorted = [...items].sort((a, b) => a.x - b.x)
    const first = sorted[0]!
    const last = sorted[sorted.length - 1]!
    const totalNodeW = sorted.reduce((acc, n) => acc + n.w, 0)
    const span = last.x + last.w - first.x
    const gap = Math.max(24, (span - totalNodeW) / (sorted.length - 1))
    let cursor = first.x
    for (const n of sorted) {
      updates[n.id] = { x: Math.round(cursor), y: n.y }
      cursor += n.w + gap
    }
  } else if (kind === 'distributeY' && items.length >= 3) {
    const sorted = [...items].sort((a, b) => a.y - b.y)
    const first = sorted[0]!
    const last = sorted[sorted.length - 1]!
    const totalNodeH = sorted.reduce((acc, n) => acc + n.h, 0)
    const span = last.y + last.h - first.y
    const gap = Math.max(24, (span - totalNodeH) / (sorted.length - 1))
    let cursor = first.y
    for (const n of sorted) {
      updates[n.id] = { x: n.x, y: Math.round(cursor) }
      cursor += n.h + gap
    }
  }

  doc.placeMany(updates)
}

export function SelectionBar({ belowHeader = false }: { belowHeader?: boolean }) {
  const selection = useProgramDoc((doc) => doc.selection)
  const program = useProgramDoc((doc) => doc.program)
  const group = useProgramDoc((doc) => doc.group)
  const patchNode = useProgramDoc((doc) => doc.patchNode)
  const removeNodes = useProgramDoc((doc) => doc.removeNodes)
  const duplicateNodes = useProgramDoc((doc) => doc.duplicateNodes)
  const openInspector = useWorkbenchUi((s) => s.openInspector)
  const [publishing, setPublishing] = useState(false)

  if (!program) return null

  const selectedNodes = program.nodes.filter((node) =>
    selection.includes(node.id),
  )
  const nodeIds = selectedNodes.map((n) => n.id)
  if (nodeIds.length === 0) return null

  const allBypassed = selectedNodes.every((n) => n.bypassed)
  const allMuted = selectedNodes.every((n) => n.muted)
  const multi = nodeIds.length >= 2

  const toggleBypass = () => {
    const next = !allBypassed
    for (const id of nodeIds) patchNode(id, { bypassed: next })
  }

  const toggleMute = () => {
    const next = !allMuted
    for (const id of nodeIds) patchNode(id, { muted: next })
  }

  return (
    <Panel
      position="top-center"
      data-slot="selection-toolbox"
      className="mt-1"
      style={belowHeader ? { marginTop: '3.5rem' } : undefined}
    >
      <div
        role="toolbar"
        aria-label="Selection actions"
        className="flex items-center gap-0.5 rounded-xl border border-separator/90 bg-raised/94 p-1 text-ink shadow-lg backdrop-blur-md"
      >
        {multi && (
          <span className="px-2 text-[11px] font-medium text-ink-muted tabular-nums">
            {nodeIds.length} selected
          </span>
        )}

        {nodeIds.length === 1 && (
          <button
            type="button"
            aria-label="Inspect operator"
            title="Inspect operator (I)"
            onClick={() => openInspector(nodeIds[0])}
            className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            <SlidersHorizontal aria-hidden="true" className="size-3.5" />
            <span>Inspect</span>
          </button>
        )}

        <button
          type="button"
          aria-pressed={allBypassed}
          aria-label={allBypassed ? 'Disable bypass' : 'Bypass selected'}
          title="Bypass (B)"
          onClick={toggleBypass}
          className={cn(
            'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus',
            allBypassed
              ? 'bg-violet-500/18 text-violet-400'
              : 'text-ink-muted hover:bg-hover hover:text-ink',
          )}
        >
          <RedoDot aria-hidden="true" className="size-3.5" />
          <span className="max-sm:sr-only">Bypass</span>
        </button>

        <button
          type="button"
          aria-pressed={allMuted}
          aria-label={allMuted ? 'Unmute selected' : 'Mute selected'}
          title="Mute (M)"
          onClick={toggleMute}
          className={cn(
            'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus',
            allMuted
              ? 'bg-selected text-ink'
              : 'text-ink-muted hover:bg-hover hover:text-ink',
          )}
        >
          <Ban aria-hidden="true" className="size-3.5" />
          <span className="max-sm:sr-only">Mute</span>
        </button>

        <button
          type="button"
          aria-label="Duplicate selected"
          title="Duplicate (⌘D)"
          onClick={() => duplicateNodes(nodeIds)}
          className="inline-flex size-7 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Copy aria-hidden="true" className="size-3.5" />
        </button>

        {multi && (
          <>
            <span
              role="separator"
              aria-orientation="vertical"
              className="mx-0.5 h-4 border-l border-separator"
            />
            <Popover>
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    aria-label="Align and distribute"
                    title="Align & distribute"
                    className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                  />
                }
              >
                <AlignStartVertical aria-hidden="true" className="size-3.5" />
                <span>Align</span>
              </PopoverTrigger>
              <PopoverPopup side="bottom" align="center" sideOffset={6} className="w-fit p-1.5">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { kind: 'left', label: 'Align left', Glyph: AlignStartVertical },
                      { kind: 'centerX', label: 'Align horizontal centers', Glyph: AlignCenterVertical },
                      { kind: 'right', label: 'Align right', Glyph: AlignEndVertical },
                      { kind: 'top', label: 'Align top', Glyph: AlignStartHorizontal },
                      { kind: 'centerY', label: 'Align vertical centers', Glyph: AlignCenterHorizontal },
                      { kind: 'bottom', label: 'Align bottom', Glyph: AlignEndHorizontal },
                    ] as const
                  ).map(({ kind, label, Glyph }) => (
                    <button
                      key={kind}
                      type="button"
                      aria-label={label}
                      title={label}
                      onClick={() => alignSelectedNodes(nodeIds, kind)}
                      className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink"
                    >
                      <Glyph className="size-3.5" />
                    </button>
                  ))}
                  {nodeIds.length >= 3 && (
                    <>
                      <span className="mx-0.5 h-4 border-l border-separator" />
                      <button
                        type="button"
                        aria-label="Distribute horizontally"
                        title="Distribute horizontally"
                        onClick={() => alignSelectedNodes(nodeIds, 'distributeX')}
                        className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink"
                      >
                        <AlignHorizontalSpaceBetween className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Distribute vertically"
                        title="Distribute vertically"
                        onClick={() => alignSelectedNodes(nodeIds, 'distributeY')}
                        className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink"
                      >
                        <AlignVerticalSpaceBetween className="size-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </PopoverPopup>
            </Popover>

            <button
              type="button"
              aria-label="Frame selected nodes in a group"
              title="Group selected nodes"
              onClick={() => group(nodeIds)}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              <Frame aria-hidden="true" className="size-3.5" />
              <span>Group</span>
            </button>

            <button
              type="button"
              aria-label="Publish selected nodes as a reusable block"
              title="Publish as block"
              onClick={() => setPublishing(true)}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              <PackagePlus aria-hidden="true" className="size-3.5" />
              <span>Publish</span>
            </button>
          </>
        )}

        <span
          role="separator"
          aria-orientation="vertical"
          className="mx-0.5 h-4 border-l border-separator"
        />
        <button
          type="button"
          aria-label={`Remove ${nodeIds.length === 1 ? 'operator' : `${nodeIds.length} operators`} from canvas`}
          title="Remove from canvas (keeps saved images)"
          onClick={() => removeNodes(nodeIds)}
          className="inline-flex size-7 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-destructive/12 hover:text-destructive focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Trash2 aria-hidden="true" className="size-3.5" />
        </button>
      </div>

      <Dialog open={publishing} onOpenChange={setPublishing}>
        {publishing && (
          <PublishDialog
            nodeIds={nodeIds}
            onClose={() => setPublishing(false)}
          />
        )}
      </Dialog>
    </Panel>
  )
}
