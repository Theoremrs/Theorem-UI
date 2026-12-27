// SOURCING: coss ui Tabs, Badge, ScrollArea, ui Button, and existing ParamControl,
// ImageRoleEditor, and NodeProgramApproval. Fixed-screen-size contextual inspector
// rendered outside React Flow's scaled viewport so controls stay readable at any zoom
// level, plus a reusable OutputHistoryStrip for focused blocks and the inspector History tab.
import {
  AlertTriangle,
  ArrowUpRight,
  Columns2,
  Eye,
  EyeOff,
  GitBranch,
  Image as ImageIcon,
  Layers,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { ScrollArea } from '@/components/coss/scroll-area'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/coss/tabs'
import { Button } from '@/components/ui/button'
import { assetUrl } from '@/lib/patch/assets'
import { freshId } from '@/lib/patch/edit'
import { itemsOf } from '@/lib/patch/kinds'
import { nodeName } from '@/lib/patch/look'
import { positionOf } from '@/lib/patch/place'
import { hasImageRolePorts } from '@/lib/patch/role'
import { paramFields, shownValue } from '@/lib/patch/schema'
import {
  readInvestigationState,
  readProvenance,
} from '@/lib/patch/spatial-discovery'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type { OutputHistoryEntry } from '@/lib/patch/store'
import type { Item, JsonValue, Node, OperatorSpec } from '@/lib/patch/types'
import { ImageRoleEditor, resolveConnectedImages } from './image-role-editor'
import { InvestigationPanel } from './investigation-face'
import { MotifPanel } from './motif-face'
import { NodeProgramApproval } from './node-program-approval'
import { ParamControl } from './param-widgets'

const EMPTY_HISTORY: ReadonlyArray<OutputHistoryEntry> = []

function previewThumb(
  items: ReadonlyArray<Item>,
  preview = 256,
): string | undefined {
  for (const item of items) {
    if (!item.kind.toLowerCase().startsWith('image/')) continue
    const contentUrl = item.meta?.contentUrl
    if (typeof contentUrl === 'string' && contentUrl) return contentUrl
    if (item.body.at === 'ref') return assetUrl(item.body.uri, { preview })
  }
  return undefined
}

/**
 * Per-block output history strip: lists up to 8 recorded output snapshots across
 * runs/model switches with 1-click Preview, Branch as input, and Compare with current.
 */
export function OutputHistoryStrip({
  nodeId,
  compact = false,
}: {
  nodeId: string
  compact?: boolean
}) {
  const store = usePatchStore()
  const history = usePatch(
    (state) => state.outputHistory[nodeId] ?? EMPTY_HISTORY,
  )
  const patch = usePatch((state) => state.view?.patch)
  // Preview only enlarges the old picture here; the block keeps showing what it made.
  const [previewing, setPreviewing] = useState<string>()

  if (history.length === 0) {
    return compact ? null : (
      <p className="py-4 text-center text-xs text-ink-muted">
        No previous outputs recorded yet. Run this block to build history.
      </p>
    )
  }

  const branchSnapshot = (entry: OutputHistoryEntry) => {
    if (!patch) return
    const owner = patch.nodes.find((n) => n.id === nodeId)
    const base = owner
      ? positionOf(owner, patch.nodes.indexOf(owner))
      : { x: 0, y: 0 }
    const id = freshId('n', (candidate) =>
      patch.nodes.some((n) => n.id === candidate),
    )
    store.getState().edit([
      {
        edit: 'add_node',
        node: {
          id,
          op: 'input',
          label: entry.modelId ? `Snapshot (${entry.modelId})` : 'Snapshot',
          params: {
            items: structuredClone(entry.items) as unknown as JsonValue,
          },
          ui: { x: Math.round(base.x), y: Math.round(base.y + 180) },
        },
      },
    ])
  }

  const compareWithCurrent = (entry: OutputHistoryEntry) => {
    if (!patch) return
    const owner = patch.nodes.find((n) => n.id === nodeId)
    const base = owner
      ? positionOf(owner, patch.nodes.indexOf(owner))
      : { x: 0, y: 0 }
    const takenNodes = new Set(patch.nodes.map((n) => n.id))
    const takenWires = new Set(patch.wires.map((w) => w.id))
    const nextNodeId = (prefix: string) => {
      const id = freshId(prefix, (c) => takenNodes.has(c))
      takenNodes.add(id)
      return id
    }
    const nextWireId = () => {
      const id = freshId('w', (c) => takenWires.has(c))
      takenWires.add(id)
      return id
    }
    const snapId = nextNodeId('n')
    const cmpId = nextNodeId('n')
    store.getState().edit([
      {
        edit: 'add_node',
        node: {
          id: snapId,
          op: 'input',
          label: entry.modelId ? `Prior (${entry.modelId})` : 'Prior output',
          params: {
            items: structuredClone(entry.items) as unknown as JsonValue,
          },
          ui: { x: Math.round(base.x), y: Math.round(base.y + 190) },
        },
      },
      {
        edit: 'add_node',
        node: {
          id: cmpId,
          op: 'compare',
          params: { selected: 0, view: 'slider' },
          ui: { x: Math.round(base.x + 340), y: Math.round(base.y + 60) },
        },
      },
      {
        edit: 'connect',
        wire: {
          id: nextWireId(),
          from: { node: nodeId },
          to: { node: cmpId, port: 'items' },
          order: 0,
        },
      },
      {
        edit: 'connect',
        wire: {
          id: nextWireId(),
          from: { node: snapId },
          to: { node: cmpId, port: 'items' },
          order: 1,
        },
      },
    ])
  }

  return (
    <ul
      data-slot="output-history"
      aria-label="Output history"
      className={cnList(compact)}
    >
      {history.map((entry, index) => {
        const thumb = previewThumb(entry.items)
        const large =
          previewing === entry.id ? previewThumb(entry.items, 768) : undefined
        return (
          <li
            key={entry.id}
            className="flex items-center gap-2 rounded-md border border-separator bg-sheet p-1.5 text-xs"
          >
            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-raised">
              {thumb ? (
                <img
                  src={thumb}
                  alt={`Output #${history.length - index}`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <ImageIcon
                  aria-hidden="true"
                  className="size-4 text-ink-faint"
                />
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-ink">
                  {index === 0 ? 'Latest' : `Run #${history.length - index}`}
                </span>
                {entry.modelId && (
                  <Badge
                    size="sm"
                    variant="secondary"
                    className="truncate text-[10px]"
                  >
                    {entry.modelId}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="min-h-6 gap-1 px-1.5 text-[11px]"
                  aria-pressed={previewing === entry.id}
                  onClick={() =>
                    setPreviewing((held) =>
                      held === entry.id ? undefined : entry.id,
                    )
                  }
                >
                  <Eye aria-hidden="true" className="size-3" />
                  {previewing === entry.id ? 'Hide preview' : 'Preview'}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="min-h-6 gap-1 px-1.5 text-[11px]"
                  onClick={() => branchSnapshot(entry)}
                >
                  <GitBranch aria-hidden="true" className="size-3" />
                  Branch
                </Button>
                {index > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="min-h-6 gap-1 px-1.5 text-[11px]"
                    onClick={() => compareWithCurrent(entry)}
                  >
                    <Columns2 aria-hidden="true" className="size-3" />
                    Compare with current
                  </Button>
                )}
              </div>
              {previewing === entry.id && large && (
                <img
                  src={large}
                  alt={`Preview of ${index === 0 ? 'latest output' : `run #${history.length - index}`}`}
                  className="mt-1 w-full rounded-sm object-contain"
                />
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function cnList(compact: boolean) {
  return compact ? 'flex flex-col gap-1.5' : 'flex flex-col gap-2'
}

export function BlockInspector({
  nodeId,
  onClose,
  onJump,
}: {
  nodeId: string
  onClose: () => void
  onJump?: (target: {
    kind: 'time' | 'operation' | 'claim' | 'source'
    ref: string
  }) => void
}) {
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const statusMap = usePatch((state) => state.view?.status)
  const pendingProgram = usePatch((state) => state.pendingPrograms[nodeId])
  const historyCount = usePatch(
    (state) => state.outputHistory[nodeId]?.length ?? 0,
  )
  const [lastJump, setLastJump] = useState<string | null>(null)

  const node: Node | undefined = patch?.nodes.find((n) => n.id === nodeId)
  const spec: OperatorSpec | undefined = node
    ? store.getState().specFor(node.op)
    : undefined

  const fields = useMemo(() => paramFields(spec), [spec])
  const nodeItems = useMemo(() => {
    const outItems: Array<Item> = Object.values(
      statusMap?.[nodeId]?.outputs ?? {},
    ).flat()
    const heldItems = itemsOf(node?.params?.items)
    return [...outItems, ...heldItems]
  }, [statusMap, nodeId, node?.params?.items])
  const provenance = useMemo(
    () => readProvenance({ node, items: nodeItems }),
    [node, nodeItems],
  )
  const isInvestigation =
    spec?.id === 'spatial.investigate' ||
    spec?.id === 'tool:inquiry_next_observation' ||
    spec?.hints?.face === 'investigation'
  const isMotif =
    spec?.id === 'spatial.motif' ||
    spec?.id === 'tool:motif_derive' ||
    spec?.id === 'tool:motif_evaluate' ||
    spec?.hints?.face === 'motif'
  const investigationState = useMemo(
    () =>
      isInvestigation
        ? readInvestigationState({
            params: node?.params,
            outputs: nodeItems,
            freshness: statusMap?.[nodeId]?.freshness,
          })
        : undefined,
    [isInvestigation, node?.params, nodeItems, statusMap, nodeId],
  )
  const resolvedImages = useMemo(() => {
    if (!patch || !spec || !node) {
      return {
        active: [],
        excluded: [],
        wireIds: new Set<string>(),
        distinctActiveAssetCount: 0,
      }
    }
    const show =
      hasImageRolePorts(spec) ||
      spec.id === 'generate.image' ||
      spec.hints?.model_capability === 'image_generate'
    if (!show) {
      return {
        active: [],
        excluded: [],
        wireIds: new Set<string>(),
        distinctActiveAssetCount: 0,
      }
    }
    return resolveConnectedImages({
      patch,
      status: statusMap,
      node,
      spec,
      specFor: (op) => store.getState().specFor(op),
    })
  }, [patch, statusMap, node, spec, store])

  if (!patch || !node) return null

  const title = nodeName(patch, node, spec?.title ?? node.op)
  const totalConnectedWithExcluded =
    resolvedImages.active.length + resolvedImages.excluded.length
  const hideModeWidget =
    hasImageRolePorts(spec) &&
    (resolvedImages.active.length >= 2 || totalConnectedWithExcluded >= 2)
  const visibleFields = fields.filter(
    (field) => !(hideModeWidget && field.name === 'mode'),
  )
  const modelImageCount =
    node.params?.mode === 'batch'
      ? Math.min(1, resolvedImages.distinctActiveAssetCount)
      : resolvedImages.distinctActiveAssetCount
  const setParam = (name: string, value: JsonValue) =>
    store
      .getState()
      .edit([{ edit: 'set_param', node_id: node.id, name, value }])

  return (
    <aside
      data-slot="block-inspector"
      aria-label={`Inspect ${title}`}
      className="td-chrome pointer-events-auto absolute top-14 right-3 bottom-3 z-30 flex w-80 flex-col overflow-hidden rounded-xl border border-separator bg-raised/98 text-ink shadow-xl backdrop-blur-xs"
    >
      <header className="flex items-center justify-between gap-2 border-b border-separator px-3 py-2">
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate text-sm font-semibold text-ink">{title}</h2>
          <span className="truncate text-[11px] text-ink-muted">
            {spec?.title ?? node.op}
          </span>
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="Close inspector"
          className="min-h-7 min-w-7"
          onClick={onClose}
        >
          <X aria-hidden="true" className="size-4" />
        </Button>
      </header>

      <Tabs defaultValue="parameters" className="flex min-h-0 flex-1 flex-col">
        <div className="border-b border-separator px-3 py-1.5">
          <TabsList className="w-full">
            <TabsTab value="parameters" className="flex-1 text-xs">
              Parameters
            </TabsTab>
            <TabsTab value="provenance" className="flex-1 text-xs">
              Provenance
            </TabsTab>
            <TabsTab value="history" className="flex-1 text-xs">
              History{historyCount > 0 ? ` (${historyCount})` : ''}
            </TabsTab>
          </TabsList>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <TabsPanel value="parameters" className="flex flex-col gap-3 p-3">
            {pendingProgram && (
              <NodeProgramApproval
                patchNodeId={node.id}
                pending={pendingProgram}
              />
            )}

            {isInvestigation && investigationState && (
              <InvestigationPanel
                compact
                baselineMm={investigationState.baselineMm}
                pixelX={investigationState.pixelX}
                origin={investigationState.origin}
                visible={investigationState.visible}
                serverBacked={investigationState.serverBacked}
                serverSummary={investigationState.serverSummary}
                onChange={(patchUpdate) => {
                  const edits = Object.entries(patchUpdate).map(
                    ([name, value]) => ({
                      edit: 'set_param' as const,
                      node_id: node.id,
                      name,
                      value,
                    }),
                  )
                  if (edits.length > 0) store.getState().edit(edits)
                }}
              />
            )}

            {isMotif && (
              <MotifPanel
                compact
                initialRevision={
                  typeof node.params?.revision === 'string'
                    ? node.params.revision
                    : 'rev1'
                }
                initialSettling={
                  node.params?.settling === 'margins_50_550' ||
                  node.params?.settling === 'centred_150_450'
                    ? node.params.settling
                    : 'unsettled'
                }
                onPersistState={(patchUpdate) => {
                  const edits = Object.entries(patchUpdate).map(
                    ([name, value]) => ({
                      edit: 'set_param' as const,
                      node_id: node.id,
                      name,
                      value,
                    }),
                  )
                  if (edits.length > 0) store.getState().edit(edits)
                }}
              />
            )}

            {spec && totalConnectedWithExcluded > 0 && (
              <ImageRoleEditor node={node} spec={spec} />
            )}

            {visibleFields.length > 0 ? (
              <div className="flex flex-col gap-2.5">
                {visibleFields.map((field) => (
                  <ParamControl
                    key={field.name}
                    field={field}
                    value={shownValue(field, node.params)}
                    spec={spec}
                    params={node.params}
                    connectedImageCount={modelImageCount}
                    onChange={(value) => setParam(field.name, value)}
                    onSetParam={setParam}
                  />
                ))}
              </div>
            ) : !isInvestigation && !isMotif ? (
              <p className="text-xs text-ink-muted">
                This block has no editable parameters.
              </p>
            ) : null}
          </TabsPanel>

          <TabsPanel
            value="provenance"
            data-slot="provenance-panel"
            className="flex flex-col gap-3 p-3 text-xs"
          >
            <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-sheet p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                  <Layers aria-hidden="true" className="size-3.5 text-ink-muted" />
                  What is this based on?
                </span>
                <Badge size="sm" variant="secondary" className="text-xs">
                  {provenance.reviewState}
                </Badge>
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-ink-muted">Layer</dt>
                <dd className="text-right font-medium text-ink">
                  {provenance.layer}
                </dd>
                <dt className="text-ink-muted">Derivation</dt>
                <dd className="text-right font-mono text-ink">
                  {provenance.derivation}
                </dd>
                {provenance.basisRevision && (
                  <>
                    <dt className="text-ink-muted">Basis</dt>
                    <dd className="truncate text-right font-mono text-ink">
                      {provenance.basisRevision}
                    </dd>
                  </>
                )}
              </dl>
              <p
                aria-label="Provenance summary"
                className="border-t border-separator pt-1.5 text-xs leading-snug text-ink-muted"
              >
                {provenance.layer} ({provenance.derivation},{' '}
                {provenance.reviewState}). Generated outputs never become
                captured evidence.
              </p>
            </div>

            {provenance.sourceLocator && (
              <div className="flex flex-col gap-1 rounded-md border border-separator bg-sheet p-2.5">
                <span className="text-xs font-medium text-ink">
                  Source locator
                </span>
                <p className="font-mono text-xs break-all text-ink-muted">
                  {provenance.sourceLocator.label}
                  {provenance.sourceLocator.span
                    ? ` · ${provenance.sourceLocator.span}`
                    : ''}
                  {provenance.sourceLocator.revision
                    ? ` @ ${provenance.sourceLocator.revision}`
                    : ''}
                </p>
              </div>
            )}

            <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-sheet p-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                <EyeOff aria-hidden="true" className="size-3.5 text-ink-muted" />
                Unobserved sides
              </span>
              {provenance.unobservedSides.length > 0 ? (
                <ul className="flex flex-col gap-1 text-xs text-ink-muted">
                  {provenance.unobservedSides.map((side, idx) => (
                    <li key={idx} className="rounded-sm bg-raised px-2 py-1">
                      {side}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-muted">
                  No unobserved faces explicitly disclosed.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-sheet p-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                <AlertTriangle
                  aria-hidden="true"
                  className="size-3.5 text-warning-foreground"
                />
                Contrary evidence ({provenance.contraryEvidence.length})
              </span>
              {provenance.contraryEvidence.length > 0 ? (
                <ul className="flex flex-col gap-1.5">
                  {provenance.contraryEvidence.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-col gap-1 rounded-sm bg-raised p-2 text-xs"
                    >
                      <span className="font-medium text-ink">{item.label}</span>
                      <span className="text-ink-muted">{item.summary}</span>
                      {item.jumpTarget && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="min-h-8 self-start gap-1 text-xs"
                          onClick={() => {
                            setLastJump(
                              `${item.jumpTarget!.kind}:${item.jumpTarget!.ref}`,
                            )
                            onJump?.(item.jumpTarget!)
                          }}
                        >
                          Jump to contrary evidence
                          <ArrowUpRight aria-hidden="true" className="size-3" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-muted">
                  No contrary observations attached.
                </p>
              )}
            </div>

            {provenance.jumpLinks.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {provenance.jumpLinks.map((link) => (
                  <Button
                    key={`${link.kind}:${link.ref}`}
                    type="button"
                    size="xs"
                    variant="outline"
                    className="min-h-8 gap-1 text-xs"
                    onClick={() => {
                      setLastJump(`${link.kind}:${link.ref}`)
                      onJump?.({ kind: link.kind, ref: link.ref })
                    }}
                  >
                    {link.label}
                    <ArrowUpRight aria-hidden="true" className="size-3" />
                  </Button>
                ))}
              </div>
            )}

            {lastJump && (
              <p role="status" className="font-mono text-xs text-ink-muted">
                Focused provenance target: {lastJump}
              </p>
            )}
          </TabsPanel>

          <TabsPanel value="history" className="p-3">
            <OutputHistoryStrip nodeId={node.id} />
          </TabsPanel>
        </ScrollArea>
      </Tabs>
    </aside>
  )
}
