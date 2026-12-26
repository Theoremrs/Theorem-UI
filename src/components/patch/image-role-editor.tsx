// SOURCING: @dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities, coss SegmentedControl /
// Badge / Menu, ui Button, lib/patch/assets (thumbnail URLs), and lib/patch/role
// (inferred creative roles). Lets users see, drag-reorder, promote to Original, remove,
// and switch Combine together vs Edit independently without disconnecting wires.
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowUpLeft, GripVertical, Image as ImageIcon, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from '@/components/coss/menu'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@/components/coss/segmented-control'
import { Button } from '@/components/ui/button'
import { assetUrl } from '@/lib/patch/assets'
import { outputKinds } from '@/lib/patch/connect'
import { itemsOf } from '@/lib/patch/kinds'
import { nodeName } from '@/lib/patch/look'
import {
  hasImageRolePorts,
  inferConnectionRole,
} from '@/lib/patch/role'
import type { ConnectionRoleChoice } from '@/lib/patch/role'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type {
  Item,
  Node,
  NodeStatus,
  OperatorSpec,
  Patch,
  PatchEdit,
  Wire,
} from '@/lib/patch/types'
import { cn } from '@/lib/utils'

export type ConnectedImageWire = {
  wire: Wire
  sourceNodeId: string
  sourceName: string
  thumbnailUrl?: string
  imageCount: number
  isOriginal: boolean
}

function thumbnailForItem(item: Item): string | undefined {
  if (!item.kind.toLowerCase().startsWith('image/')) return undefined
  const contentUrl = item.meta?.contentUrl
  if (typeof contentUrl === 'string' && contentUrl) return contentUrl
  if (item.body.at === 'ref') return assetUrl(item.body.uri, { preview: 256 })
  return undefined
}

function itemsFromUpstream(
  patch: Patch,
  status: Record<string, NodeStatus> | undefined,
  wire: Wire,
): Array<Item> {
  const fromNode = patch.nodes.find((n) => n.id === wire.from.node)
  if (!fromNode) return []
  const outputs = status?.[fromNode.id]?.outputs
  if (outputs) {
    const port = wire.from.port || Object.keys(outputs)[0] || 'out'
    const found = outputs[port]
    if (found && found.length > 0) return found
  }
  return itemsOf(fromNode.params?.items)
}

/** Resolve all image-carrying wires feeding `nodeId`, ordered with Original first, then References. */
export function resolveConnectedImageWires(args: {
  patch: Patch
  status: Record<string, NodeStatus> | undefined
  nodeId: string
  spec: OperatorSpec | undefined
  specFor: (op: string) => OperatorSpec | undefined
}): Array<ConnectedImageWire> {
  const { patch, status, nodeId, spec, specFor } = args
  const sourcePort =
    spec?.inputs.find((p) => p.role === 'source')?.name ?? 'image'
  const refPort =
    spec?.inputs.find((p) => p.role === 'reference')?.name ?? 'references'
  const supportsSource = hasImageRolePorts(spec)

  const wires = patch.wires
    .filter((wire) => wire.to.node === nodeId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))

  const entries: Array<ConnectedImageWire> = []
  for (const wire of wires) {
    const fromNode = patch.nodes.find((n) => n.id === wire.from.node)
    if (!fromNode) continue
    const fromSpec = specFor(fromNode.op)
    const items = itemsFromUpstream(patch, status, wire)
    const imageItems = items.filter((i) =>
      i.kind.toLowerCase().startsWith('image/'),
    )
    const kinds =
      items.length > 0
        ? [...new Set(items.map((i) => i.kind))]
        : outputKinds(patch, fromNode.id, wire.from.port ?? '', fromSpec)
    const isImageWire =
      imageItems.length > 0 ||
      kinds.some((k) => k.toLowerCase().startsWith('image/')) ||
      wire.role === 'source' ||
      wire.role === 'reference' ||
      wire.to.port === sourcePort ||
      wire.to.port === refPort
    if (!isImageWire) continue

    const thumb = imageItems.map(thumbnailForItem).find(Boolean)
    const label = nodeName(patch, fromNode, fromSpec?.title ?? fromNode.op)
    const explicitSource =
      supportsSource &&
      (wire.role === 'source' || (!wire.role && wire.to.port === sourcePort))
    entries.push({
      wire,
      sourceNodeId: fromNode.id,
      sourceName: label,
      thumbnailUrl: thumb,
      imageCount: Math.max(1, imageItems.length),
      isOriginal: explicitSource,
    })
  }

  if (supportsSource && entries.length > 0) {
    const originalIndex = entries.findIndex((entry) => entry.isOriginal)
    if (originalIndex > 0) {
      const [promoted] = entries.splice(originalIndex, 1)
      entries.unshift(promoted!)
    } else if (originalIndex === -1) {
      entries[0] = { ...entries[0]!, isOriginal: true }
    }
    return entries.map((entry, idx) => ({ ...entry, isOriginal: idx === 0 }))
  }
  return entries.map((entry) => ({ ...entry, isOriginal: false }))
}

function reorderImageWireEdits(
  ordered: ReadonlyArray<ConnectedImageWire>,
  spec: OperatorSpec,
): Array<PatchEdit> {
  const supportsSource = hasImageRolePorts(spec)
  const sourcePort =
    spec.inputs.find((p) => p.role === 'source')?.name ?? 'image'
  const refPort =
    spec.inputs.find((p) => p.role === 'reference')?.name ?? 'references'
  return ordered.map((entry, index): PatchEdit => ({
    edit: 'set_wire',
    wire_id: entry.wire.id,
    to_port: supportsSource && index === 0 ? sourcePort : refPort,
    role: supportsSource && index === 0 ? 'source' : 'reference',
    order: index,
  }))
}

function SortableThumbCard({
  entry,
  index,
  canPromote,
  onPromote,
  onRemove,
}: {
  entry: ConnectedImageWire
  index: number
  canPromote: boolean
  onPromote: () => void
  onRemove: () => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: entry.wire.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      data-slot="image-role-item"
      data-role={entry.isOriginal ? 'source' : 'reference'}
      data-wire-id={entry.wire.id}
      className={cn(
        'group/thumb relative flex w-28 shrink-0 flex-col gap-1 rounded-md border border-separator bg-sheet p-1',
        entry.isOriginal && 'border-focus/80',
        isDragging && 'z-20 scale-[1.03] shadow-md',
      )}
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-sm bg-raised">
        {entry.thumbnailUrl ? (
          <img
            src={entry.thumbnailUrl}
            alt={entry.sourceName}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-ink-faint">
            <ImageIcon aria-hidden="true" className="size-4" />
          </div>
        )}
        <button
          type="button"
          aria-label={`Reorder ${entry.sourceName} (position ${index + 1})`}
          title="Drag or press Space and arrows to reorder"
          className="nodrag absolute top-0.5 left-0.5 inline-flex size-8 cursor-grab touch-none items-center justify-center rounded-sm bg-raised/90 text-ink-muted select-none hover:text-ink focus-visible:outline-2 focus-visible:outline-focus active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical aria-hidden="true" className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`Disconnect ${entry.sourceName}`}
          title={`Remove ${entry.sourceName}`}
          onClick={onRemove}
          className="nodrag absolute top-0.5 right-0.5 inline-flex size-8 items-center justify-center rounded-sm bg-raised/90 text-ink-muted hover:bg-destructive hover:text-white focus-visible:outline-2 focus-visible:outline-focus"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span
          className="truncate text-[10.5px] font-medium text-ink"
          title={entry.sourceName}
        >
          {entry.sourceName}
        </span>
        {entry.isOriginal ? (
          <Badge size="sm" variant="info" className="w-fit text-[9.5px]">
            Original
          </Badge>
        ) : canPromote ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={`Make ${entry.sourceName} the original`}
            title="Make original"
            onClick={onPromote}
            className="min-h-8 w-full justify-start gap-1 px-3 text-[10.5px] text-ink-muted hover:text-ink"
          >
            <ArrowUpLeft aria-hidden="true" className="size-3" />
            Make original
          </Button>
        ) : (
          <Badge size="sm" variant="secondary" className="w-fit text-[9.5px]">
            Ref #{index + 1}
          </Badge>
        )}
      </div>
    </li>
  )
}

/**
 * Interactive image-role thumbnail editor for `edit.image` (Original + References + Combine/Batch)
 * and `generate.image` (connected Reference images).
 */
export function ImageRoleEditor({
  node,
  spec,
}: {
  node: Node
  spec: OperatorSpec
}) {
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const status = usePatch((state) => state.view?.status)
  const [announcement, setAnnouncement] = useState('')

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  const connected = useMemo(() => {
    if (!patch) return []
    return resolveConnectedImageWires({
      patch,
      status,
      nodeId: node.id,
      spec,
      specFor: (op) => store.getState().specFor(op),
    })
  }, [patch, status, node.id, spec, store])

  const supportsSource = hasImageRolePorts(spec)
  const supportsMode = Boolean(spec.params.properties?.mode)
  const totalImages = connected.reduce((sum, entry) => sum + entry.imageCount, 0)
  const mode = node.params?.mode === 'batch' ? 'batch' : 'combined'

  if (connected.length === 0) return null

  const original = supportsSource ? connected[0] : undefined
  const references = supportsSource ? connected.slice(1) : connected

  const commitOrder = (next: Array<ConnectedImageWire>, summary: string) => {
    store.getState().edit(reorderImageWireEdits(next, spec))
    setAnnouncement(summary)
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = connected.findIndex((c) => c.wire.id === active.id)
    const newIndex = connected.findIndex((c) => c.wire.id === over.id)
    if (oldIndex < 0 || newIndex < 0) return
    const next = arrayMove(connected, oldIndex, newIndex)
    const moved = connected[oldIndex]!
    commitOrder(
      next,
      `Moved ${moved.sourceName} to position ${newIndex + 1}${supportsSource && newIndex === 0 ? ' as Original' : ''}.`,
    )
  }

  const promoteToOriginal = (index: number) => {
    if (index <= 0 || index >= connected.length) return
    const next = arrayMove(connected, index, 0)
    commitOrder(next, `${connected[index]!.sourceName} is now Original.`)
  }

  const removeWire = (wireId: string, name: string) => {
    store.getState().edit([{ edit: 'disconnect', wire_id: wireId }])
    setAnnouncement(`Disconnected ${name}.`)
  }

  const setMode = (nextMode: 'combined' | 'batch') => {
    if (nextMode === mode) return
    store.getState().edit([
      { edit: 'set_param', node_id: node.id, name: 'mode', value: nextMode },
    ])
  }

  return (
    <div
      data-slot="image-role-editor"
      className="nodrag nowheel td-part flex flex-col gap-2 px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
        <span className="font-medium text-ink">
          {supportsSource ? 'Original & References' : 'References'}
        </span>
        <span className="tabular-nums">
          {totalImages} {totalImages === 1 ? 'image' : 'images'}
        </span>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={connected.map((entry) => entry.wire.id)}
          strategy={horizontalListSortingStrategy}
        >
          <div className="flex flex-col gap-1.5">
            {original && (
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-medium tracking-wide text-ink-faint uppercase">
                  Original
                </span>
                <ul
                  aria-label="Original image"
                  className="flex flex-wrap gap-1.5"
                >
                  <SortableThumbCard
                    entry={original}
                    index={0}
                    canPromote={false}
                    onPromote={() => {}}
                    onRemove={() =>
                      removeWire(original.wire.id, original.sourceName)
                    }
                  />
                </ul>
              </div>
            )}

            {references.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-medium tracking-wide text-ink-faint uppercase">
                  References ({references.length})
                </span>
                <ul
                  aria-label="Reference images"
                  className="flex flex-wrap gap-1.5"
                >
                  {references.map((entry, idx) => {
                    const globalIdx = supportsSource ? idx + 1 : idx
                    return (
                      <SortableThumbCard
                        key={entry.wire.id}
                        entry={entry}
                        index={globalIdx}
                        canPromote={supportsSource}
                        onPromote={() => promoteToOriginal(globalIdx)}
                        onRemove={() =>
                          removeWire(entry.wire.id, entry.sourceName)
                        }
                      />
                    )
                  })}
                </ul>
              </div>
            )}
          </div>
        </SortableContext>
      </DndContext>

      {supportsMode && totalImages >= 2 && (
        <div
          data-slot="edit-mode-control"
          className="flex flex-col gap-1 border-t border-separator/70 pt-2"
        >
          <span className="text-[10.5px] font-medium text-ink-muted">
            Multi-image mode
          </span>
          <SegmentedControl
            size="sm"
            role="radiogroup"
            aria-label="Multi-image editing mode"
            className="w-full"
          >
            <SegmentedControlItem
              role="radio"
              aria-checked={mode === 'combined'}
              data-checked={mode === 'combined' ? '' : undefined}
              className="min-h-8 min-w-0 flex-1 truncate px-2 text-[11px]"
              onClick={() => setMode('combined')}
            >
              Combine together
            </SegmentedControlItem>
            <SegmentedControlItem
              role="radio"
              aria-checked={mode === 'batch'}
              data-checked={mode === 'batch' ? '' : undefined}
              className="min-h-8 min-w-0 flex-1 truncate px-2 text-[11px]"
              onClick={() => setMode('batch')}
            >
              Edit independently
            </SegmentedControlItem>
          </SegmentedControl>
          <p className="text-[10.5px] text-ink-faint">
            {mode === 'combined'
              ? `1 output · Original + ${Math.max(1, totalImages - 1)} ${totalImages - 1 === 1 ? 'ref' : 'refs'}`
              : `${totalImages} outputs · 1 per image`}
          </p>
        </div>
      )}

      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </div>
  )
}

/**
 * Compact summary of inferred creative roles for incoming wires on a block, with an inline
 * Coss Menu switcher whenever a wire can play more than one creative role.
 */
export function IncomingRoleSummary({
  node,
  spec,
  excludeWireIds,
}: {
  node: Node
  spec: OperatorSpec
  excludeWireIds?: ReadonlySet<string>
}) {
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const status = usePatch((state) => state.view?.status)

  const rows = useMemo(() => {
    if (!patch) return []
    const wires = patch.wires
      .filter(
        (wire) => wire.to.node === node.id && !excludeWireIds?.has(wire.id),
      )
      .sort(
        (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id),
      )
    let imageIndex = 0
    return wires.flatMap((wire) => {
      const fromNode = patch.nodes.find((n) => n.id === wire.from.node)
      if (!fromNode) return []
      const fromSpec = store.getState().specFor(fromNode.op)
      const items = itemsFromUpstream(patch, status, wire)
      const kinds =
        items.length > 0
          ? [...new Set(items.map((i) => i.kind))]
          : outputKinds(patch, fromNode.id, wire.from.port ?? '', fromSpec)
      const isImg = kinds.some((k) => k.toLowerCase().startsWith('image/'))
      const role = inferConnectionRole({
        wire,
        targetSpec: spec,
        sourceKinds: kinds,
        imageIndexInTarget: isImg ? imageIndex++ : 0,
      })
      return [
        {
          wire,
          sourceName: nodeName(patch, fromNode, fromSpec?.title ?? fromNode.op),
          role,
        },
      ]
    })
  }, [patch, status, node.id, spec, store, excludeWireIds])

  if (rows.length === 0) return null

  const applyChoice = (wireId: string, choice: ConnectionRoleChoice) => {
    store.getState().edit([
      {
        edit: 'set_wire',
        wire_id: wireId,
        role: choice.role,
        ...(choice.toPort ? { to_port: choice.toPort } : {}),
      },
    ])
  }

  return (
    <ul
      data-slot="incoming-roles"
      aria-label="Connected inputs"
      className="nodrag td-part flex flex-wrap items-center gap-1.5 px-3 py-2 text-[11px]"
    >
      {rows.map(({ wire, sourceName, role }) => (
        <li
          key={wire.id}
          className="inline-flex min-w-0 items-center gap-1 rounded-sm border border-separator/80 bg-sheet px-1.5 py-0.5"
        >
          <span className="max-w-24 truncate text-ink" title={sourceName}>
            {sourceName}
          </span>
          <span aria-hidden="true" className="text-ink-faint">
            →
          </span>
          {role.ambiguousRoles && role.ambiguousRoles.length > 1 ? (
            <Menu>
              <MenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={`Change role for ${sourceName} (currently ${role.label})`}
                    className="inline-flex min-h-6 items-center rounded-sm px-1 text-[10.5px] font-medium text-primary hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
                  />
                }
              >
                {role.label}
              </MenuTrigger>
              <MenuPopup align="start">
                {role.ambiguousRoles.map((choice) => (
                  <MenuItem
                    key={choice.role}
                    onClick={() => applyChoice(wire.id, choice)}
                  >
                    {choice.label}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          ) : (
            <Badge size="sm" variant="secondary" className="text-[10px]">
              {role.label}
            </Badge>
          )}
        </li>
      ))}
    </ul>
  )
}
