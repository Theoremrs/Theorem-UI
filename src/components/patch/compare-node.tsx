// SOURCING: coss SegmentedControl & Badge, ui Button & Slider, lib/patch/assets (URLs),
// and components/patch/canvas-actions. Interactive face for the built-in `compare` block:
// supports Split curtain wipe (Shadcn Slider), Side by side, and A/B Toggle views, lets
// the user pick the winning output (`params.selected`), and offers 1-click "Continue from
// selected" to branch downstream.
import { compareWires } from '@/lib/patch/wire-order'
import {
  ArrowRight,
  Check,
  Columns2,
  Layers,
  Lock,
  SplitSquareHorizontal,
  Unlock,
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
import { wireItems } from '@/lib/patch/kinds'
import { nodeName } from '@/lib/patch/look'
import { uiWith } from '@/lib/patch/place'
import { evaluateDepthResidual } from '@/lib/patch/spatial-discovery'
import type { DepthResidualSummary } from '@/lib/patch/spatial-discovery'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type {
  Item,
  Node,
  NodeStatus,
  OperatorSpec,
  Patch,
} from '@/lib/patch/types'
import type { WorldCamera } from '@/lib/patch/world'
import { PLAN } from '@/lib/patch/world'
import type { ZoomTier } from '@/lib/patch/zoom'
import { cn } from '@/lib/utils'
import { useCanvasActions } from './canvas-actions'

export type CompareViewMode = 'slider' | 'side_by_side' | 'toggle'

export type SpatialCompareLayer =
  | 'geometry'
  | 'predictions'
  | 'source_overlay'
  | 'atlas_interpretation'
  | 'depth_residual'

const SPATIAL_LAYER_TOGGLES: ReadonlyArray<{
  id: SpatialCompareLayer
  label: string
}> = [
  { id: 'geometry', label: 'Geometry' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'source_overlay', label: 'Source Overlay' },
  { id: 'atlas_interpretation', label: 'Atlas Interpretation' },
  { id: 'depth_residual', label: 'Depth Residual' },
]

export type LockedSpatialCamera = {
  camera: WorldCamera
  poseLabel: string
  lightingLabel: string
  timeLabel: string
}

type Candidate = {
  index: number
  label: string
  item: Item
  imageUrl?: string
  textPreview?: string
  spatial: boolean
  residual?: DepthResidualSummary
  camera?: Partial<LockedSpatialCamera>
}

function isSpatialItem(item: Item): boolean {
  const kind = item.kind.toLowerCase()
  if (
    kind.startsWith('model/') ||
    kind.startsWith('spatial/') ||
    kind.includes('rgbd') ||
    kind.includes('spatial') ||
    kind.includes('viewset')
  ) {
    return true
  }
  const meta = item.meta
  if (
    meta &&
    (meta.spatial === true ||
      meta.residual !== undefined ||
      meta.depthResidual !== undefined ||
      meta.camera !== undefined)
  ) {
    return true
  }
  return false
}

function parseResidualFromItem(item: Item): DepthResidualSummary | undefined {
  const raw = (item.meta?.depthResidual ?? item.meta?.residual) as
    | Record<string, unknown>
    | undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const totalPixels =
    typeof raw.totalPixels === 'number'
      ? raw.totalPixels
      : typeof raw.total === 'number'
        ? raw.total
        : 0
  const validPixels =
    typeof raw.validPixels === 'number'
      ? raw.validPixels
      : typeof raw.valid === 'number'
        ? raw.valid
        : 0
  if (totalPixels <= 0) return undefined
  const errorsMm: Array<number> = Array.isArray(raw.errorsMm)
    ? raw.errorsMm.filter((v): v is number => typeof v === 'number')
    : (() => {
        const shifted = typeof raw.shifted === 'number' ? raw.shifted : 0
        const shiftMm = typeof raw.shiftMm === 'number'
          ? raw.shiftMm
          : typeof raw.shift_mm === 'number'
            ? raw.shift_mm
            : 0
        const arr = new Array<number>(validPixels).fill(0)
        for (let i = 0; i < Math.min(shifted, validPixels); i++) {
          arr[i] = shiftMm
        }
        return arr
      })()
  return evaluateDepthResidual({
    totalPixels,
    validPixels,
    errorsMm,
    minCoverage:
      typeof raw.minCoverage === 'number' ? raw.minCoverage : undefined,
    maxP95Mm: typeof raw.maxP95Mm === 'number' ? raw.maxP95Mm : undefined,
  })
}

function parseCameraFromItem(
  item: Item,
): Partial<LockedSpatialCamera> | undefined {
  const raw = item.meta?.camera as Record<string, unknown> | undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const yawDeg = typeof raw.yawDeg === 'number' ? raw.yawDeg : PLAN.yawDeg
  const pitchDeg = typeof raw.pitchDeg === 'number' ? raw.pitchDeg : PLAN.pitchDeg
  const projection =
    raw.projection === 'orthographic' || raw.projection === 'ortho'
      ? 'orthographic'
      : 'perspective'
  const fovDeg = typeof raw.fovDeg === 'number' ? raw.fovDeg : PLAN.fovDeg
  return {
    camera: { yawDeg, pitchDeg, projection, fovDeg },
    ...(typeof raw.poseLabel === 'string' ? { poseLabel: raw.poseLabel } : {}),
    ...(typeof raw.lightingLabel === 'string'
      ? { lightingLabel: raw.lightingLabel }
      : {}),
    ...(typeof raw.timeLabel === 'string' ? { timeLabel: raw.timeLabel } : {}),
  }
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
    .sort(compareWires)

  // The engine's one `items` port: every item in wire order, then item order.
  const candidates: Array<Candidate> = []
  for (const wire of wires) {
    const source = patch.nodes.find((n) => n.id === wire.from.node)
    if (!source) continue
    const sourceSpec = specFor(source.op)
    const sourceLabel = nodeName(patch, source, sourceSpec?.title ?? source.op)
    const items = wireItems(patch, status, wire)
    items.forEach((item, subIndex) => {
      const label =
        items.length > 1 ? `${sourceLabel} #${subIndex + 1}` : sourceLabel
      candidates.push({
        index: candidates.length,
        label,
        item,
        imageUrl: itemImageUrl(item),
        textPreview: itemTextPreview(item),
        spatial: isSpatialItem(item),
        residual: parseResidualFromItem(item),
        camera: parseCameraFromItem(item),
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
  const [cameraLocked, setCameraLocked] = useState(true)
  const [activeLayers, setActiveLayers] = useState<
    Record<SpatialCompareLayer, boolean>
  >({
    geometry: true,
    predictions: true,
    source_overlay: false,
    atlas_interpretation: true,
    depth_residual: true,
  })

  const candidates = useMemo(() => {
    if (!patch) return []
    return resolveCompareCandidates(patch, status, node.id, (op) =>
      store.getState().specFor(op),
    )
  }, [patch, status, node.id, store])

  const isSpatialCompare = candidates.some((c) => c.spatial)
  const sharedCamera = useMemo<LockedSpatialCamera>(() => {
    const firstCam = candidates.find((c) => c.camera)?.camera
    return {
      camera: firstCam?.camera ?? PLAN,
      poseLabel: firstCam?.poseLabel ?? 'Datum aligned · +120 mm baseline',
      lightingLabel: firstCam?.lightingLabel ?? 'Neutral workshop key',
      timeLabel: firstCam?.timeLabel ?? 't = 0.00 s (locked)',
    }
  }, [candidates])
  const residualSummary = useMemo(
    () => candidates.find((c) => c.residual)?.residual,
    [candidates],
  )
  const toggleLayer = (layer: SpatialCompareLayer) => {
    setActiveLayers((prev) => ({ ...prev, [layer]: !prev[layer] }))
  }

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

  const openAndFocus = () => {
    store.getState().edit(
      [
        {
          edit: 'set_ui',
          node_id: node.id,
          ui: uiWith(node, { open: true }),
        },
      ],
      { record: false },
    )
    actions?.focusNode?.(node.id)
  }

  if (zoomTier === 'distant' || zoomTier === 'overview') {
    return (
      <div
        data-slot="compare-face"
        className="nodrag nowheel td-part flex items-center justify-between gap-2 px-3 py-2"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {first.imageUrl && (
            <img
              src={first.imageUrl}
              alt={first.label}
              className="h-10 w-10 shrink-0 rounded-sm object-cover"
            />
          )}
          <span className="truncate text-xs text-ink-muted tabular-nums">
            {candidates.length} outputs · #{selectedIndex + 1}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions?.openInspector && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label="Inspect block"
              className="nodrag min-h-9 shrink-0 px-2 text-xs"
              onClick={() => actions.openInspector?.(node.id)}
            >
              Inspect
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label="Focus block"
            className="nodrag min-h-9 shrink-0 px-2.5 text-xs"
            onClick={openAndFocus}
          >
            Open
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div
      data-slot="compare-face"
      className="nodrag nowheel td-part flex w-full min-w-0 max-w-[min(20rem,calc(100vw-2.5rem))] flex-col gap-2.5 px-2.5 py-2.5"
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
          className="min-h-9 flex-1 gap-1 px-2 text-xs whitespace-nowrap"
          onClick={() => setView('slider')}
        >
          <SplitSquareHorizontal aria-hidden="true" className="size-3 shrink-0" />
          Split
        </SegmentedControlItem>
        <SegmentedControlItem
          role="radio"
          aria-checked={viewMode === 'side_by_side'}
          data-checked={viewMode === 'side_by_side' ? '' : undefined}
          className="min-h-9 flex-1 gap-1 px-2 text-xs whitespace-nowrap"
          onClick={() => setView('side_by_side')}
        >
          <Columns2 aria-hidden="true" className="size-3 shrink-0" />
          Side by side
        </SegmentedControlItem>
        <SegmentedControlItem
          role="radio"
          aria-checked={viewMode === 'toggle'}
          data-checked={viewMode === 'toggle' ? '' : undefined}
          className="min-h-9 flex-1 gap-1 px-2 text-xs whitespace-nowrap"
          onClick={() => setView('toggle')}
        >
          <Layers aria-hidden="true" className="size-3 shrink-0" />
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

      {isSpatialCompare && (
        <div
          data-slot="spatial-compare-controls"
          className="flex flex-col gap-2 rounded-md border border-separator bg-sheet p-2 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={cameraLocked ? 'default' : 'outline'}
              aria-pressed={cameraLocked}
              className="min-h-9 gap-1.5 px-2.5 text-xs"
              onClick={() => setCameraLocked((locked) => !locked)}
            >
              {cameraLocked ? (
                <Lock aria-hidden="true" className="size-3" />
              ) : (
                <Unlock aria-hidden="true" className="size-3" />
              )}
              {cameraLocked
                ? 'Locked A/B camera, pose, lighting & time'
                : 'Unlocked cameras'}
            </Button>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              yaw {sharedCamera.camera.yawDeg}° · pitch{' '}
              {sharedCamera.camera.pitchDeg}° · {sharedCamera.camera.projection}
            </span>
          </div>
          <p className="font-mono text-xs text-ink-muted">
            {sharedCamera.poseLabel} · {sharedCamera.lightingLabel} ·{' '}
            {sharedCamera.timeLabel}
          </p>
          <div
            role="group"
            aria-label="Spatial overlay layers"
            className="flex flex-wrap gap-1"
          >
            {SPATIAL_LAYER_TOGGLES.map((layer) => {
              const on = activeLayers[layer.id]
              return (
                <Button
                  key={layer.id}
                  type="button"
                  size="xs"
                  variant={on ? 'default' : 'outline'}
                  aria-pressed={on}
                  className="min-h-9 px-2.5 text-xs"
                  onClick={() => toggleLayer(layer.id)}
                >
                  {layer.label}
                </Button>
              )
            })}
          </div>
          {activeLayers.depth_residual && residualSummary && (
            <div
              data-slot="depth-residual-summary"
              data-status={residualSummary.status}
              className="flex flex-col gap-1 rounded-sm border border-separator bg-raised p-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-medium text-ink">Depth residual check</span>
                <Badge
                  size="sm"
                  variant={
                    residualSummary.status === 'consistent'
                      ? 'success'
                      : residualSummary.status === 'drift'
                        ? 'error'
                        : 'warning'
                  }
                  className="text-xs"
                >
                  {residualSummary.status}
                </Badge>
              </div>
              <dl className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                <div>
                  <dt className="text-ink-muted">Valid coverage</dt>
                  <dd className="text-ink">
                    {(residualSummary.coverageFraction * 100).toFixed(1)}% (
                    {residualSummary.validPixels}/{residualSummary.totalPixels})
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Excluded</dt>
                  <dd className="text-ink">
                    {(residualSummary.excludedFraction * 100).toFixed(1)}%
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Nearest-rank p95</dt>
                  <dd className="text-ink">
                    {residualSummary.p95AbsErrorMm.toFixed(2)} mm
                  </dd>
                </div>
              </dl>
              <p className="text-xs text-ink-muted">
                {residualSummary.reason}
              </p>
            </div>
          )}
        </div>
      )}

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
