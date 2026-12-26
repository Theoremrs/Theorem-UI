// SOURCING: coss SegmentedControl & Badge, ui Button & Slider, lib/patch/assets (URLs),
// and components/patch/canvas-actions. Interactive face for the built-in `compare` block:
// supports Split curtain wipe (Shadcn Slider), Side by side, and A/B Toggle views, lets
// the user pick the winning output (`params.selected`), and offers 1-click "Continue from
// selected" to branch downstream.
import {
  ArrowRight,
  Check,
  Columns2,
  Layers,
  SplitSquareHorizontal,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@/components/coss/segmented-control'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { assetUrl } from '@/lib/patch/assets'
import { itemsOf } from '@/lib/patch/kinds'
import { nodeName } from '@/lib/patch/look'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type {
  Item,
  Node,
  NodeStatus,
  OperatorSpec,
  Patch,
} from '@/lib/patch/types'
import type { ZoomTier } from '@/lib/patch/zoom'
import { cn } from '@/lib/utils'
import { useCanvasActions } from './canvas-actions'

export type CompareViewMode = 'slider' | 'side_by_side' | 'toggle'

type Candidate = {
  index: number
  label: string
  item: Item
  imageUrl?: string
  textPreview?: string
}

function itemImageUrl(item: Item): string | undefined {
  if (!item.kind.toLowerCase().startsWith('image/')) return undefined
  const contentUrl = item.meta?.contentUrl
  if (typeof contentUrl === 'string' && contentUrl) return contentUrl
  if (item.body.at === 'ref') return assetUrl(item.body.uri, { preview: 512 })
  return undefined
}

function itemTextPreview(item: Item): string {
  if (item.body.at === 'inline') {
    return typeof item.body.value === 'string'
      ? item.body.value
      : JSON.stringify(item.body.value)
  }
  return typeof item.meta?.name === 'string' ? item.meta.name : item.body.uri
}

function resolveCompareCandidates(
  patch: Patch,
  status: Record<string, NodeStatus> | undefined,
  nodeId: string,
  specFor: (op: string) => OperatorSpec | undefined,
): Array<Candidate> {
  const wires = patch.wires
    .filter((wire) => wire.to.node === nodeId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))

  // The engine's one `items` port: every item in wire order, then item order.
  const candidates: Array<Candidate> = []
  for (const wire of wires) {
    const source = patch.nodes.find((n) => n.id === wire.from.node)
    if (!source) continue
    const sourceSpec = specFor(source.op)
    const sourceLabel = nodeName(patch, source, sourceSpec?.title ?? source.op)
    const outputs = status?.[source.id]?.outputs
    let items: Array<Item> = []
    if (outputs) {
      const port = wire.from.port || Object.keys(outputs)[0] || 'out'
      items = outputs[port] ?? []
    }
    if (items.length === 0) items = itemsOf(source.params?.items)
    items.forEach((item, subIndex) => {
      const label =
        items.length > 1 ? `${sourceLabel} #${subIndex + 1}` : sourceLabel
      candidates.push({
        index: candidates.length,
        label,
        item,
        imageUrl: itemImageUrl(item),
        textPreview: itemTextPreview(item),
      })
    })
  }
  return candidates
}

export function CompareFace({
  node,
  spec: _spec,
  zoomTier = 'working',
}: {
  node: Node
  spec: OperatorSpec
  zoomTier?: ZoomTier
}) {
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const status = usePatch((state) => state.view?.status)
  const actions = useCanvasActions()
  const [splitPct, setSplitPct] = useState(50)
  const [toggleIndex, setToggleIndex] = useState(0)

  const candidates = useMemo(() => {
    if (!patch) return []
    return resolveCompareCandidates(patch, status, node.id, (op) =>
      store.getState().specFor(op),
    )
  }, [patch, status, node.id, store])

  const viewMode: CompareViewMode =
    node.params?.view === 'side_by_side'
      ? 'side_by_side'
      : node.params?.view === 'toggle'
        ? 'toggle'
        : 'slider'

  const rawSelected =
    typeof node.params?.selected === 'number' &&
    Number.isFinite(node.params.selected)
      ? Math.max(0, Math.floor(node.params.selected))
      : 0
  const selectedIndex =
    candidates.length > 0 ? Math.min(rawSelected, candidates.length - 1) : 0

  const setView = (next: CompareViewMode) => {
    store
      .getState()
      .edit([
        { edit: 'set_param', node_id: node.id, name: 'view', value: next },
      ])
  }

  const selectWinner = (index: number) => {
    store
      .getState()
      .edit([
        { edit: 'set_param', node_id: node.id, name: 'selected', value: index },
      ])
  }

  if (candidates.length === 0) {
    return (
      <div
        data-slot="compare-face"
        className="td-part px-3 py-3 text-center text-xs text-ink-muted"
      >
        Connect two or more results to compare.
      </div>
    )
  }

  // Split sets the selected picture against another one: the first of the others, or the
  // one the Compare with control has moved on to, with the earlier picture on the left.
  const others = candidates.filter((c) => c.index !== selectedIndex)
  const against =
    others[toggleIndex % Math.max(1, others.length)] ??
    candidates[selectedIndex]!
  const selected = candidates[selectedIndex]!
  const [first, second] =
    against.index < selected.index ? [against, selected] : [selected, against]
  const shownToggle = candidates[toggleIndex % candidates.length]!

  if (zoomTier === 'distant') {
    return (
      <div
        data-slot="compare-face"
        className="td-part flex items-center gap-1.5 px-3 py-2"
      >
        {first.imageUrl && (
          <img
            src={first.imageUrl}
            alt={first.label}
            className="h-10 w-10 rounded-sm object-cover"
          />
        )}
        <span className="text-[11px] text-ink-muted tabular-nums">
          {candidates.length} outputs · #{selectedIndex + 1} selected
        </span>
      </div>
    )
  }

  return (
    <div
      data-slot="compare-face"
      className="nodrag nowheel td-part flex w-full min-w-72 flex-col gap-2.5 px-3 py-2.5"
    >
      <SegmentedControl
        size="sm"
        role="radiogroup"
        aria-label="Comparison view mode"
        className="w-full"
      >
        <SegmentedControlItem
          role="radio"
          aria-checked={viewMode === 'slider'}
          data-checked={viewMode === 'slider' ? '' : undefined}
          className="min-h-9 flex-1 gap-1 px-3 text-[11px]"
          onClick={() => setView('slider')}
        >
          <SplitSquareHorizontal aria-hidden="true" className="size-3" />
          Split
        </SegmentedControlItem>
        <SegmentedControlItem
          role="radio"
          aria-checked={viewMode === 'side_by_side'}
          data-checked={viewMode === 'side_by_side' ? '' : undefined}
          className="min-h-9 flex-1 gap-1 px-3 text-[11px]"
          onClick={() => setView('side_by_side')}
        >
          <Columns2 aria-hidden="true" className="size-3" />
          Side by side
        </SegmentedControlItem>
        <SegmentedControlItem
          role="radio"
          aria-checked={viewMode === 'toggle'}
          data-checked={viewMode === 'toggle' ? '' : undefined}
          className="min-h-9 flex-1 gap-1 px-3 text-[11px]"
          onClick={() => setView('toggle')}
        >
          <Layers aria-hidden="true" className="size-3" />
          Toggle
        </SegmentedControlItem>
      </SegmentedControl>

      {viewMode === 'slider' && first.imageUrl && second.imageUrl ? (
        <div className="flex flex-col gap-2">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-md border border-separator bg-sheet">
            <img
              src={second.imageUrl}
              alt={second.label}
              className="h-full w-full object-cover"
            />
            <div
              className="absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            >
              <img
                src={first.imageUrl}
                alt={first.label}
                className="h-full w-full object-cover"
              />
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
              style={{ left: `${splitPct}%` }}
            />
            <Badge
              size="sm"
              variant="secondary"
              className="pointer-events-none absolute bottom-1.5 left-1.5 text-[10px]"
            >
              {first.label}
            </Badge>
            <Badge
              size="sm"
              variant="secondary"
              className="pointer-events-none absolute right-1.5 bottom-1.5 text-[10px]"
            >
              {second.label}
            </Badge>
          </div>
          <div className="overflow-visible py-2">
            <Slider
              min={0}
              max={100}
              step={1}
              value={[splitPct]}
              onValueChange={(next) => {
                const value = Array.isArray(next) ? next[0] : next
                if (typeof value === 'number') setSplitPct(value)
              }}
              aria-label="Comparison split position"
              getAriaValueText={(val) => `${val}% ${first.label}`}
              className="[&_[data-slot=slider-thumb]]:size-9 [&_[data-slot=slider-thumb]]:min-h-9 [&_[data-slot=slider-thumb]]:min-w-9"
            />
          </div>
          {others.length > 1 && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="min-h-9 w-full text-xs"
              onClick={() => setToggleIndex((idx) => (idx + 1) % others.length)}
            >
              Compare with {against.label} ({(toggleIndex % others.length) + 1}{' '}
              / {others.length})
            </Button>
          )}
        </div>
      ) : viewMode === 'toggle' ? (
        <div className="flex flex-col gap-1.5">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-md border border-separator bg-sheet">
            {shownToggle.imageUrl ? (
              <img
                src={shownToggle.imageUrl}
                alt={shownToggle.label}
                className="h-full w-full object-cover"
              />
            ) : (
              <p className="p-2 text-xs text-ink">{shownToggle.textPreview}</p>
            )}
            <Badge
              size="sm"
              variant="secondary"
              className="absolute bottom-1.5 left-1.5 text-[10px]"
            >
              {shownToggle.label}
            </Badge>
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="min-h-9 w-full text-xs"
            onClick={() =>
              setToggleIndex((idx) => (idx + 1) % candidates.length)
            }
          >
            Switch view ({(toggleIndex % candidates.length) + 1} /{' '}
            {candidates.length})
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5">
          {candidates.map((candidate) => (
            <div
              key={candidate.index}
              className={cn(
                'flex flex-col gap-1 overflow-hidden rounded-md border bg-sheet p-1',
                candidate.index === selectedIndex
                  ? 'border-focus ring-1 ring-focus/40'
                  : 'border-separator',
              )}
            >
              {candidate.imageUrl ? (
                <img
                  src={candidate.imageUrl}
                  alt={candidate.label}
                  className="aspect-square w-full rounded-sm object-cover"
                />
              ) : (
                <p className="line-clamp-3 p-1 text-[11px] text-ink">
                  {candidate.textPreview}
                </p>
              )}
              <span className="truncate text-[10.5px] font-medium text-ink">
                {candidate.label}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {candidates.map((candidate) => {
          const active = candidate.index === selectedIndex
          return (
            <Button
              key={candidate.index}
              type="button"
              size="xs"
              variant={active ? 'default' : 'outline'}
              aria-label={`Select ${candidate.label}`}
              aria-pressed={active}
              className="min-h-9 gap-1.5 px-3.5 text-xs"
              onClick={() => selectWinner(candidate.index)}
            >
              {active && <Check aria-hidden="true" className="size-3" />}
              {candidate.label}
            </Button>
          )
        })}
      </div>

      {actions && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="min-h-9 w-full justify-center gap-1.5 px-3.5 text-xs"
          onClick={() => actions.addAfter(node.id)}
        >
          Continue from selected
          <ArrowRight aria-hidden="true" className="size-3.5" />
        </Button>
      )}
    </div>
  )
}
