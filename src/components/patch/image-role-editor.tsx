// SOURCING: @dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities, coss SegmentedControl /
// Badge / Menu, ui Button, lib/patch/assets (thumbnail URLs), lib/patch/kinds (itemName),
// and lib/patch/role (inferred creative roles). Lets users inspect every connected image
// per-asset (including multiple images stacked in one input block), drag-reorder, promote
// any image to Original via `image_order`, exclude/restore individual images via
// `excluded_images` without disconnecting wires, and switch Combine together vs Edit
// independently.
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
import {
  ArrowUpLeft,
  GripVertical,
  Image as ImageIcon,
  RotateCcw,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Menu, MenuItem, MenuPopup, MenuTrigger } from '@/components/coss/menu'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@/components/coss/segmented-control'
import { Button } from '@/components/ui/button'
import { assetUrl } from '@/lib/patch/assets'
import { outputKinds } from '@/lib/patch/connect'
import { itemName, itemsOf } from '@/lib/patch/kinds'
import { nodeName } from '@/lib/patch/look'
import { hasImageRolePorts, inferConnectionRole } from '@/lib/patch/role'
import type { ConnectionRoleChoice } from '@/lib/patch/role'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type {
  Item,
  JsonValue,
  Node,
  NodeStatus,
  OperatorSpec,
  Patch,
  PatchEdit,
  Wire,
} from '@/lib/patch/types'
import { cn } from '@/lib/utils'

export type ConnectedImageAsset = {
  /** Deterministic occurrence key matching `patch_host/models.rs` (`uri` or `${uri}#${count}` or `pending:${wire.id}`). */
  key: string
  /** Base ref URI when item is a stored ref. */
  uri?: string
  wire: Wire
  sourceNodeId: string
  blockName: string
  /** Primary human-readable label for this specific image. */
  displayName: string
  /** Stack caption such as `Monochrome guides (2/2)` when a wire holds multiple images. */
  sourceCaption?: string
  indexInWire: number
  itemsInWire: number
  thumbnailUrl?: string
  isOriginal: boolean
  isPending: boolean
}

export type ResolvedConnectedImages = {
  active: Array<ConnectedImageAsset>
  excluded: Array<ConnectedImageAsset>
  wireIds: Set<string>
  distinctActiveAssetCount: number
}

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

function stringListParam(value: JsonValue | undefined): Array<string> {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string')
}

function cleanItemLabel(item: Item): string | undefined {
  const metaName = item.meta?.name
  if (typeof metaName === 'string' && metaName.trim()) return metaName.trim()
  const raw = itemName(item).trim()
  if (
    !raw ||
    raw === 'image' ||
    raw.startsWith('asset:sha256:') ||
    raw.startsWith('data:')
  ) {
    return undefined
  }
  return raw
}

type RawImageCandidate = {
  wire: Wire
  sourceNodeId: string
  blockName: string
  displayName: string
  sourceCaption?: string
  indexInWire: number
  itemsInWire: number
  thumbnailUrl?: string
  item?: Item
  isPending: boolean
}

/**
 * Resolve every connected image per-asset for `node`, mirroring `route.rs` explicit-source
 * displacement and overflow plus `patch_host/models.rs` `excluded_images` and `image_order`.
 */
export function resolveConnectedImages(args: {
  patch: Patch
  status: Record<string, NodeStatus> | undefined
  node: Node
  spec: OperatorSpec | undefined
  specFor: (op: string) => OperatorSpec | undefined
}): ResolvedConnectedImages {
  const { patch, status, node, spec, specFor } = args
  const sourcePort = spec?.inputs.find((p) => !p.many && p.role === 'source')
  const refPort = spec?.inputs.find(
    (p) => p.many && (p.role === 'reference' || p.name === 'references'),
  )
  const supportsSource = hasImageRolePorts(spec)

  const wires = patch.wires
    .filter((wire) => wire.to.node === node.id)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))

  const wireIds = new Set<string>()
  const sourceBucket: Array<RawImageCandidate> = []
  const refBucket: Array<RawImageCandidate> = []
  let sourceAutoPlaced = false
  let sourceAutoRefPos = 0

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
      (sourcePort !== undefined && wire.to.port === sourcePort.name) ||
      (refPort !== undefined && wire.to.port === refPort.name)
    if (!isImageWire) continue

    wireIds.add(wire.id)
    const blockName = nodeName(patch, fromNode, fromSpec?.title ?? fromNode.op)
    const hasExplicitBlockLabel = Boolean(fromNode.label?.trim())

    const candidates: Array<RawImageCandidate> = []
    if (imageItems.length > 0) {
      const itemsInWire = imageItems.length
      const rawLabels = imageItems.map(cleanItemLabel)
      const labelCounts = new Map<string, number>()
      for (const lbl of rawLabels) {
        if (lbl) labelCounts.set(lbl, (labelCounts.get(lbl) ?? 0) + 1)
      }
      for (let indexInWire = 0; indexInWire < itemsInWire; indexInWire++) {
        const item = imageItems[indexInWire]!
        const itemLbl = rawLabels[indexInWire]
        let displayName: string
        if (itemsInWire === 1) {
          displayName = hasExplicitBlockLabel
            ? blockName
            : (itemLbl ?? blockName)
        } else if (itemLbl) {
          displayName =
            (labelCounts.get(itemLbl) ?? 0) > 1
              ? `${itemLbl} #${indexInWire + 1}`
              : itemLbl
        } else {
          displayName = `${blockName} #${indexInWire + 1}`
        }
        const sourceCaption =
          itemsInWire > 1 && displayName !== blockName
            ? `${blockName} (${indexInWire + 1}/${itemsInWire})`
            : undefined
        candidates.push({
          wire,
          sourceNodeId: fromNode.id,
          blockName,
          displayName,
          sourceCaption,
          indexInWire,
          itemsInWire,
          thumbnailUrl: thumbnailForItem(item),
          item,
          isPending: false,
        })
      }
    } else {
      // Upstream generator (or explicit missing source input) hasn't produced items yet.
      candidates.push({
        wire,
        sourceNodeId: fromNode.id,
        blockName,
        displayName: blockName,
        indexInWire: 0,
        itemsInWire: 1,
        isPending: true,
      })
    }

    if (!supportsSource) {
      refBucket.push(...candidates)
      continue
    }

    const toPort = wire.to.port ?? ''
    const isExplicitSource = Boolean(
      sourcePort &&
      (toPort === sourcePort.name || (!toPort && wire.role === 'source')),
    )
    const isExplicitRef = Boolean(
      refPort &&
      (toPort === refPort.name || (!toPort && wire.role === 'reference')),
    )

    for (const candidate of candidates) {
      if (isExplicitSource) {
        if (sourceBucket.length === 0) {
          sourceBucket.push(candidate)
          sourceAutoPlaced = false
        } else if (sourceAutoPlaced) {
          const displaced = sourceBucket.splice(0, sourceBucket.length)
          refBucket.splice(
            Math.min(sourceAutoRefPos, refBucket.length),
            0,
            ...displaced,
          )
          sourceBucket.push(candidate)
          sourceAutoPlaced = false
        } else {
          refBucket.push(candidate)
        }
      } else if (isExplicitRef) {
        refBucket.push(candidate)
      } else {
        if (sourceBucket.length === 0) {
          sourceBucket.push(candidate)
          sourceAutoPlaced = true
          sourceAutoRefPos = refBucket.length
        } else {
          refBucket.push(candidate)
        }
      }
    }
  }

  const baseline = [...sourceBucket, ...refBucket]
  const seenCounts = new Map<string, number>()
  const keyed: Array<ConnectedImageAsset> = baseline.map((candidate) => {
    let key: string
    let uri: string | undefined
    if (candidate.isPending || !candidate.item) {
      key = `pending:${candidate.wire.id}`
    } else {
      const base =
        candidate.item.body.at === 'ref'
          ? candidate.item.body.uri
          : `inline:${JSON.stringify(candidate.item.body.value)}`
      uri =
        candidate.item.body.at === 'ref' ? candidate.item.body.uri : undefined
      const count = (seenCounts.get(base) ?? 0) + 1
      seenCounts.set(base, count)
      key = count === 1 ? base : `${base}#${count}`
    }
    return {
      key,
      uri,
      wire: candidate.wire,
      sourceNodeId: candidate.sourceNodeId,
      blockName: candidate.blockName,
      displayName: candidate.displayName,
      sourceCaption: candidate.sourceCaption,
      indexInWire: candidate.indexInWire,
      itemsInWire: candidate.itemsInWire,
      thumbnailUrl: candidate.thumbnailUrl,
      isOriginal: false,
      isPending: candidate.isPending,
    }
  })

  const excludedSet = new Set(stringListParam(node.params?.excluded_images))
  const activeUnsorted: Array<ConnectedImageAsset> = []
  const excluded: Array<ConnectedImageAsset> = []
  for (const entry of keyed) {
    if (excludedSet.has(entry.key)) excluded.push(entry)
    else activeUnsorted.push(entry)
  }

  const orderIndex = new Map<string, number>()
  for (const key of stringListParam(node.params?.image_order)) {
    if (!orderIndex.has(key)) orderIndex.set(key, orderIndex.size)
  }
  // Mirrors the engine: a picture the order does not name keeps the slot it has in the
  // baseline (a remade picture has a new name); named ones fill the other slots by rank.
  const named = activeUnsorted
    .filter((entry) => orderIndex.has(entry.key))
    .sort((a, b) => orderIndex.get(a.key)! - orderIndex.get(b.key)!)
  const active = activeUnsorted
    .map((entry) => (orderIndex.has(entry.key) ? named.shift()! : entry))
    .map((entry, idx) => ({
      ...entry,
      isOriginal: supportsSource && idx === 0,
    }))

  const distinctActiveAssetCount = new Set(
    active.map((entry) => entry.uri ?? entry.key),
  ).size

  return {
    active,
    excluded,
    wireIds,
    distinctActiveAssetCount,
  }
}

/** Compatibility helper returning one entry per connected image wire in resolved order. */
export function resolveConnectedImageWires(args: {
  patch: Patch
  status: Record<string, NodeStatus> | undefined
  nodeId: string
  spec: OperatorSpec | undefined
  specFor: (op: string) => OperatorSpec | undefined
}): Array<ConnectedImageWire> {
  const node = args.patch.nodes.find((n) => n.id === args.nodeId)
  if (!node) return []
  const resolved = resolveConnectedImages({
    patch: args.patch,
    status: args.status,
    node,
    spec: args.spec,
    specFor: args.specFor,
  })
  const byWire = new Map<string, ConnectedImageWire>()
  for (const entry of resolved.active) {
    const existing = byWire.get(entry.wire.id)
    if (existing) {
      existing.imageCount += 1
    } else {
      byWire.set(entry.wire.id, {
        wire: entry.wire,
        sourceNodeId: entry.sourceNodeId,
        sourceName: entry.blockName,
        thumbnailUrl: entry.thumbnailUrl,
        imageCount: 1,
        isOriginal: entry.isOriginal,
      })
    }
  }
  return [...byWire.values()]
}

function SortableThumbCard({
  entry,
  index,
  canPromote,
  onPromote,
  onRemove,
}: {
  entry: ConnectedImageAsset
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
  } = useSortable({ id: entry.key, disabled: entry.isPending })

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
      data-asset-key={entry.key}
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
            alt={entry.displayName}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-ink-faint">
            <ImageIcon aria-hidden="true" className="size-4" />
          </div>
        )}
        {!entry.isPending && (
          <button
            type="button"
            aria-label={`Reorder ${entry.displayName} (position ${index + 1})`}
            title="Drag or press Space and arrows to reorder"
            style={{ WebkitUserSelect: 'none' }}
            className="nodrag absolute top-0.5 left-0.5 inline-flex size-9 cursor-grab touch-none items-center justify-center rounded-sm bg-raised/90 text-ink-muted select-none hover:text-ink focus-visible:outline-2 focus-visible:outline-focus active:cursor-grabbing"
            {...attributes}
            {...listeners}
          >
            <GripVertical aria-hidden="true" className="size-3.5" />
          </button>
        )}
        <button
          type="button"
          aria-label={
            entry.isPending
              ? `Disconnect ${entry.displayName} (not made yet)`
              : `Remove ${entry.displayName}`
          }
          title={
            entry.isPending
              ? `Disconnect ${entry.displayName}: it has no picture yet`
              : `Remove ${entry.displayName} from this block`
          }
          onClick={onRemove}
          className="nodrag absolute top-0.5 right-0.5 inline-flex size-9 items-center justify-center rounded-sm bg-raised/90 text-ink-muted hover:bg-destructive hover:text-white focus-visible:outline-2 focus-visible:outline-focus"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span
          className="truncate text-[10.5px] font-medium text-ink"
          title={entry.displayName}
        >
          {entry.displayName}
        </span>
        {entry.sourceCaption && (
          <span
            className="truncate text-[9.5px] text-ink-faint"
            title={entry.sourceCaption}
          >
            {entry.sourceCaption}
          </span>
        )}
        {entry.isOriginal ? (
          <Badge size="sm" variant="info" className="w-fit text-[9.5px]">
            Original
          </Badge>
        ) : canPromote ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={`Make ${entry.displayName} the original`}
            title="Make original"
            onClick={onPromote}
            className="min-h-9 w-full justify-start gap-1 px-2 text-[10.5px] text-ink-muted hover:text-ink"
          >
            <ArrowUpLeft aria-hidden="true" className="size-3 shrink-0" />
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
 * Interactive per-asset image-role thumbnail editor for `edit.image` (Original + References
 * + Exclude/Restore + Combine/Batch) and `generate.image` (connected Reference images).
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

  const resolved = useMemo<ResolvedConnectedImages>(() => {
    if (!patch) {
      return {
        active: [],
        excluded: [],
        wireIds: new Set(),
        distinctActiveAssetCount: 0,
      }
    }
    return resolveConnectedImages({
      patch,
      status,
      node,
      spec,
      specFor: (op) => store.getState().specFor(op),
    })
  }, [patch, status, node, spec, store])

  const { active, excluded } = resolved
  const supportsSource = hasImageRolePorts(spec)
  const supportsMode = Boolean(spec.params.properties?.mode)
  const activeCount = active.length
  const totalConnected = activeCount + excluded.length
  const mode = node.params?.mode === 'batch' ? 'batch' : 'combined'

  if (totalConnected === 0) return null

  const original = supportsSource ? active[0] : undefined
  const references = supportsSource ? active.slice(1) : active

  /**
   * The one way the order changes, by drag or by Make original. A picture that is remade has a
   * new name and drops out of `image_order`, so whoever is first must hold the first place
   * by their wire: it becomes the explicit source, and any other explicit source is
   * demoted to reference (an explicit port wins over a role, so both are set).
   */
  const commitOrder = (
    nextActive: ReadonlyArray<ConnectedImageAsset>,
    summary: string,
  ) => {
    const edits: Array<PatchEdit> = []
    const first = nextActive[0]
    const sourcePort = spec.inputs.find((p) => !p.many && p.role === 'source')
    const refPort = spec.inputs.find((p) => p.many && p.role === 'reference')
    if (
      patch &&
      first &&
      first.key !== active[0]?.key &&
      supportsSource &&
      sourcePort
    ) {
      const holdsSource = (wire: Wire) =>
        wire.role === 'source' || wire.to.port === sourcePort.name
      const firstWire = patch.wires.find((wire) => wire.id === first.wire.id)
      if (
        firstWire &&
        (firstWire.role !== 'source' || firstWire.to.port !== sourcePort.name)
      )
        edits.push({
          edit: 'set_wire',
          wire_id: firstWire.id,
          role: 'source',
          to_port: sourcePort.name,
        })
      for (const wire of patch.wires)
        if (
          wire.to.node === node.id &&
          wire.id !== first.wire.id &&
          holdsSource(wire)
        )
          edits.push({
            edit: 'set_wire',
            wire_id: wire.id,
            role: 'reference',
            ...(refPort ? { to_port: refPort.name } : {}),
          })
    }
    store.getState().edit([
      ...edits,
      {
        edit: 'set_param',
        node_id: node.id,
        name: 'image_order',
        // A picture not made yet has no name the engine knows: it keeps its own slot.
        value: nextActive
          .filter((entry) => !entry.isPending)
          .map((entry) => entry.key),
      },
    ])
    setAnnouncement(summary)
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active: dragged, over } = event
    if (!over || dragged.id === over.id) return
    const oldIndex = active.findIndex((c) => c.key === dragged.id)
    const newIndex = active.findIndex((c) => c.key === over.id)
    if (oldIndex < 0 || newIndex < 0) return
    const next = arrayMove(active, oldIndex, newIndex)
    const moved = active[oldIndex]!
    commitOrder(
      next,
      `Moved ${moved.displayName} to position ${newIndex + 1}${supportsSource && newIndex === 0 ? ' as Original' : ''}.`,
    )
  }

  const promoteToOriginal = (index: number) => {
    if (index <= 0 || index >= active.length) return
    commitOrder(
      arrayMove(active, index, 0),
      `${active[index]!.displayName} is now Original.`,
    )
  }

  const excludeImage = (entry: ConnectedImageAsset) => {
    if (entry.isPending) {
      // Nothing to name yet: the only way to leave it out is to disconnect it.
      store.getState().edit([{ edit: 'disconnect', wire_id: entry.wire.id }])
      setAnnouncement(`Disconnected ${entry.displayName}.`)
      return
    }
    const currentExcluded = stringListParam(node.params?.excluded_images)
    const nextExcluded = currentExcluded.includes(entry.key)
      ? currentExcluded
      : [...currentExcluded, entry.key]
    store.getState().edit([
      {
        edit: 'set_param',
        node_id: node.id,
        name: 'excluded_images',
        value: nextExcluded,
      },
    ])
    setAnnouncement(`Removed ${entry.displayName} from this block.`)
  }

  const restoreImage = (entry: ConnectedImageAsset) => {
    const nextExcluded = stringListParam(node.params?.excluded_images).filter(
      (key) => key !== entry.key,
    )
    store.getState().edit([
      {
        edit: 'set_param',
        node_id: node.id,
        name: 'excluded_images',
        value: nextExcluded,
      },
    ])
    setAnnouncement(`Restored ${entry.displayName}.`)
  }

  const restoreAll = () => {
    store.getState().edit([
      {
        edit: 'set_param',
        node_id: node.id,
        name: 'excluded_images',
        value: [],
      },
    ])
    setAnnouncement(`Restored all ${excluded.length} excluded images.`)
  }

  const setMode = (nextMode: 'combined' | 'batch') => {
    if (nextMode === mode) return
    store
      .getState()
      .edit([
        { edit: 'set_param', node_id: node.id, name: 'mode', value: nextMode },
      ])
  }

  return (
    <div
      data-slot="image-role-editor"
      className="nodrag nowheel td-part flex flex-col gap-2 px-4 py-2.5"
    >
      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
        <span className="font-medium text-ink">
          {supportsSource ? 'Original & References' : 'References'}
        </span>
        <span className="tabular-nums">
          {activeCount} {activeCount === 1 ? 'image' : 'images'}
        </span>
      </div>

      {activeCount > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={active.map((entry) => entry.key)}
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
                      onRemove={() => excludeImage(original)}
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
                          key={entry.key}
                          entry={entry}
                          index={globalIdx}
                          canPromote={supportsSource}
                          onPromote={() => promoteToOriginal(globalIdx)}
                          onRemove={() => excludeImage(entry)}
                        />
                      )
                    })}
                  </ul>
                </div>
              )}
            </div>
          </SortableContext>
        </DndContext>
      )}

      {excluded.length > 0 && (
        <div
          data-slot="excluded-images"
          className="flex flex-col gap-1 border-t border-separator/70 pt-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-medium tracking-wide text-ink-faint uppercase">
              Excluded ({excluded.length})
            </span>
            {excluded.length > 1 && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="min-h-9 px-2 text-[10.5px] text-ink-muted hover:text-ink"
                onClick={restoreAll}
              >
                Restore all
              </Button>
            )}
          </div>
          <ul aria-label="Excluded images" className="flex flex-col gap-1">
            {excluded.map((entry) => (
              <li
                key={entry.key}
                data-slot="excluded-image-item"
                data-asset-key={entry.key}
                className="flex items-center justify-between gap-2 rounded-sm border border-separator/70 bg-sheet/60 px-2 py-1 text-[10.5px]"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {entry.thumbnailUrl ? (
                    <img
                      src={entry.thumbnailUrl}
                      alt={entry.displayName}
                      className="size-5 shrink-0 rounded-xs object-cover opacity-70"
                    />
                  ) : (
                    <ImageIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-ink-faint"
                    />
                  )}
                  <span
                    className="truncate text-ink-muted"
                    title={entry.sourceCaption ?? entry.displayName}
                  >
                    {entry.displayName}
                  </span>
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  aria-label={`Restore ${entry.displayName}`}
                  className="min-h-9 shrink-0 gap-1 px-2 text-[10.5px]"
                  onClick={() => restoreImage(entry)}
                >
                  <RotateCcw aria-hidden="true" className="size-3" />
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {supportsMode && (activeCount >= 2 || totalConnected >= 2) && (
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
              className="min-h-9 min-w-0 flex-1 truncate px-2 text-[11px]"
              onClick={() => setMode('combined')}
            >
              Combine together
            </SegmentedControlItem>
            <SegmentedControlItem
              role="radio"
              aria-checked={mode === 'batch'}
              data-checked={mode === 'batch' ? '' : undefined}
              className="min-h-9 min-w-0 flex-1 truncate px-2 text-[11px]"
              onClick={() => setMode('batch')}
            >
              Edit independently
            </SegmentedControlItem>
          </SegmentedControl>
          <p className="text-[10.5px] text-ink-faint">
            {mode === 'combined'
              ? activeCount <= 1
                ? '1 output · Original only'
                : `1 output · Original + ${activeCount - 1} ${activeCount - 1 === 1 ? 'ref' : 'refs'}`
              : `${activeCount} ${activeCount === 1 ? 'output' : 'outputs'} · 1 per image`}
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
