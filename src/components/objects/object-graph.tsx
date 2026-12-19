// SOURCING: the `follow` variant is the Paper reference's contextual graph pane (docs/plans/notes-redesign/PAPER-REFERENCE-2026-11-28.md, artboard 02: tone squares, a haloed centre, a Follow toggle and React Flow's own zoom in the footer). After Capacities' graph view (the owner's reference: objects as dots in their type's colour, a local graph around one object, a filter by type) and Craft web's collection pages for the chrome; @xyflow/react 12 (custom nodes, straight edges, Controls, dotted Background, fitView; the data model diagram uses it too) laid out by d3-force as React Flow's own force-layout example does (links, charge, collision; settled before it is shown, then live while a node is dragged, so the graph gives around the hand as Capacities' does); the edges are connections.ts's typed and directed connections; the list view is the same graph as a table for keyboard and screen reader use
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getStraightPath,
  useReactFlow,
  useStore,
} from '@xyflow/react'
import type { Edge, EdgeProps, Node, NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
} from 'd3-force'
import type {
  Simulation,
  SimulationLinkDatum,
  SimulationNodeDatum,
} from 'd3-force'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import {
  contextMenuHandlers,
  useContextMenu,
} from '@/components/context-actions/context-actions'
import { Icon } from '@/components/icons'
import { GraphCanvas as CosmosGraph } from '@/components/inspector/graph-panel'
import {
  exportGraphPng,
  resolveColour,
} from '@/components/notes/explore/graph-export'
import type { GraphScene } from '@/components/notes/explore/graph-export'
import {
  cosmosModel,
  dropOrphans,
  tagNodes,
  tagsByRef,
} from '@/components/notes/explore/graph-scene'
import type { TagNode } from '@/components/notes/explore/graph-scene'
import { Segmented } from '@/components/records/field-form'
import { Button } from '@/components/ui/button'
import type { ObjectClass } from '@/lib/objects/classes'
import { useCollections } from '@/lib/objects/collections'
import type { Connection } from '@/lib/objects/connections'
import {
  useObjectEntry,
  useObjectGraph,
  useVaultConnections,
} from '@/lib/objects/graph'
import type { ObjectEntry, ObjectRef } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
import { useCollectionObjects, useEveryObject } from '@/lib/objects/scoped'
import { describeError } from '@/lib/theorem/client'
import { useFilesGraph } from '@/lib/theorem/notes-index/links'
import { useNotePaths, useNotesVault } from '@/lib/theorem/notes-index/paths'
import { cn } from '@/lib/utils'
import { ClassGlyph, ClassIcon, toneFill } from './class-icon'
import { openPane, useOpenObject } from './object-actions'
import {
  KIND_LABEL,
  KIND_TONE,
  useLoadedMarkdown,
  useLocalSeeds,
} from './object-inspector'

const KINDS: Connection['kind'][] = ['explicit', 'provenance', 'inferred']
/** Past this many objects the global graph draws the most connected ones. */
const MOST = 300

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

type Scope =
  | { kind: 'global' }
  | { kind: 'local'; ref: ObjectRef }
  | { kind: 'collection'; id: string }

const scopeOf = (key: string): Scope => {
  if (key.startsWith('local:')) return { kind: 'local', ref: key.slice(6) }
  if (key.startsWith('collection:'))
    return { kind: 'collection', id: key.slice(11) }
  return { kind: 'global' }
}

/** The objects within `depth` hops of `ref`, over connections either way. */
function neighbourhood(
  ref: ObjectRef,
  connections: Connection[],
  depth: number,
) {
  const seen = new Set([ref])
  let edge = [ref]
  for (let hop = 0; hop < depth; hop++) {
    const next: ObjectRef[] = []
    for (const c of connections)
      for (const [a, b] of [
        [c.from, c.to],
        [c.to, c.from],
      ] as const)
        if (edge.includes(a) && !seen.has(b)) {
          seen.add(b)
          next.push(b)
        }
    edge = next
  }
  return seen
}

type ObjectNode = Node<
  { entry: ObjectEntry; centre: boolean; selected: boolean },
  'object' | 'paper'
>
type TagFlowNode = Node<{ name: string }, 'tag'>
type KindEdge = Edge<
  {
    kind: Connection['kind']
    label: string
    paper?: boolean
    /** The frontmatter key of a property link, written on the edge. */
    property?: string
  },
  'kind'
>

// Names show once the graph is near its natural size, or for the object in
// hand; zoomed out, the dots and their class colours carry it.
const LABEL_ZOOM = 0.85
const centreHandle =
  '!top-1/2 !left-1/2 !size-1 !min-h-0 !min-w-0 !-translate-1/2 !border-0 !bg-transparent'

function ObjectNodeView({ data }: NodeProps<ObjectNode>) {
  const near = useStore((s) => s.transform[2] >= LABEL_ZOOM)
  const named = near || data.centre || data.selected
  return (
    <div className="relative size-6">
      <Handle type="target" position={Position.Top} className={centreHandle} />
      <ClassIcon
        cls={data.entry.cls}
        size="md"
        className={cn(
          'rounded-full! shadow-sm ring-(--notes-pane) ring-2',
          data.centre && 'ring-ink',
          data.selected && 'ring-ink',
        )}
      />
      {named && (
        <span
          className={cn(
            'absolute top-full left-1/2 mt-1 max-w-40 -translate-x-1/2 truncate rounded-sm bg-(--notes-pane)/85 px-1 text-[11px] leading-4 whitespace-nowrap',
            data.centre || data.selected ? 'font-medium' : 'text-ink-muted',
          )}
        >
          {data.entry.title}
        </span>
      )}
      <Handle
        type="source"
        position={Position.Bottom}
        className={centreHandle}
      />
    </div>
  )
}

/**
 * An object as the Paper graph pane draws it: an 18px square in its class's
 * tone, named beneath; the object in hand a larger tile with its glyph in
 * white on a halo.
 */
function PaperNodeView({ data }: NodeProps<ObjectNode>) {
  const fill = toneFill(data.entry.cls.tone)
  return (
    <div
      className={cn(
        'relative flex items-center justify-center',
        data.centre ? 'size-[26px]' : 'size-[18px]',
      )}
    >
      <Handle type="target" position={Position.Top} className={centreHandle} />
      {data.centre && (
        <span
          aria-hidden
          className="absolute -inset-[13px] rounded-full bg-(--notes-halo)"
        />
      )}
      <span
        className={cn(
          'relative flex size-full items-center justify-center text-white',
          data.centre ? 'rounded-[7px]' : 'rounded-[5px]',
          data.selected &&
            'ring-2 ring-(--notes-ink) ring-offset-2 ring-offset-(--notes-paper)',
        )}
        style={{ background: fill }}
      >
        {data.centre && (
          <ClassGlyph
            icon={data.entry.cls.icon}
            className="size-[15px]"
            strokeWidth={1.4}
          />
        )}
      </span>
      <span
        className={cn(
          'absolute top-full left-1/2 max-w-44 -translate-x-1/2 truncate font-(family-name:--font-notes-body) whitespace-nowrap',
          data.centre
            ? 'mt-4 text-xs leading-4 font-semibold text-(--notes-body)'
            : 'mt-1.5 text-[11px] leading-[14px] text-(--notes-label)',
        )}
      >
        {data.entry.title}
      </span>
      <Handle
        type="source"
        position={Position.Bottom}
        className={centreHandle}
      />
    </div>
  )
}

function TagNodeView({ data }: NodeProps<TagFlowNode>) {
  return (
    <div className="relative size-3">
      <Handle type="target" position={Position.Top} className={centreHandle} />
      <span
        aria-hidden
        className="block size-3 rotate-45 rounded-[3px] bg-(--notes-muted)"
      />
      <span className="absolute top-full left-1/2 mt-1 max-w-32 -translate-x-1/2 truncate text-[11px] leading-4 whitespace-nowrap text-(--notes-muted)">
        #{data.name}
      </span>
      <Handle
        type="source"
        position={Position.Bottom}
        className={centreHandle}
      />
    </div>
  )
}

const EDGE_STYLE: Record<
  Connection['kind'],
  { strokeDasharray?: string; opacity: number }
> = {
  explicit: { opacity: 0.7 },
  provenance: { strokeDasharray: '6 4', opacity: 0.7 },
  inferred: { strokeDasharray: '1 4', opacity: 0.55 },
}

function KindEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  markerEnd,
}: EdgeProps<KindEdge>) {
  const [path, labelX, labelY] = getStraightPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
  })
  const style = EDGE_STYLE[data?.kind ?? 'explicit']
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={
          data?.paper
            ? {
                stroke: 'var(--notes-edge)',
                strokeWidth: 1.2,
                strokeDasharray: style.strokeDasharray,
              }
            : {
                stroke: 'var(--color-ink-muted, currentColor)',
                strokeWidth: 1.25,
                ...style,
              }
        }
      />
      {data?.property && (
        <EdgeLabelRenderer>
          <span
            data-edge-property={data.property}
            className="pointer-events-none absolute rounded-sm bg-(--notes-pane)/85 px-1 text-[10px] leading-4 text-(--notes-muted)"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            {data.property}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

const nodeTypes = {
  object: ObjectNodeView,
  paper: PaperNodeView,
  tag: TagNodeView,
}
const edgeTypes = { kind: KindEdgeView }

/** React Flow's zoom, read and stepped from outside the canvas. */
function ZoomControl() {
  const zoom = useStore((s) => Math.round(s.transform[2] * 100))
  const flow = useReactFlow()
  const duration = reducedMotion() ? 0 : 160
  const step =
    'flex size-6 items-center justify-center rounded-md outline-hidden hover:bg-(--notes-tile) hover:text-(--notes-ink) focus-visible:outline-2 focus-visible:outline-focus'
  return (
    <div role="group" aria-label="Zoom" className="flex items-center gap-1.5">
      <button
        type="button"
        aria-label="Zoom out"
        className={step}
        onClick={() => void flow.zoomOut({ duration })}
      >
        −
      </button>
      <span className="min-w-9 text-center tabular-nums">{zoom}%</span>
      <button
        type="button"
        aria-label="Zoom in"
        className={step}
        onClick={() => void flow.zoomIn({ duration })}
      >
        +
      </button>
    </div>
  )
}

/**
 * Objects and their connections: around one object, inside a collection, or
 * everything. `follow` is the tools group's pane: the focused document's one
 * hop, which follows focus until it is pinned.
 */
export function ObjectGraph({
  scope: key,
  variant = 'page',
}: {
  scope: string
  variant?: 'page' | 'follow'
}) {
  const follow = variant === 'follow'
  const [pinned, setPinned] = useState<string>()
  const scope = scopeOf((follow && pinned) || key)
  const { registry } = useClassRegistry()
  const collections = useCollections(registry)
  const markdown = useLoadedMarkdown()
  const open = useOpenObject()
  const [view, setView] = useState<'graph' | 'list'>('graph')
  const [depth, setDepth] = useState<'1' | '2'>('1')
  const [hiddenClasses, setHiddenClasses] = useState<string[]>([])
  const [kinds, setKinds] = useState<Connection['kind'][]>([
    'explicit',
    'provenance',
  ])
  const [selected, setSelected] = useState<ObjectRef>()
  // Obsidian's graph filters: orphans shown, tags not.
  const [showTags, setShowTags] = useState(false)
  const [orphans, setOrphans] = useState(true)
  const vault = useNotesVault()
  const paths = useNotePaths(vault)
  const filesGraph = useFilesGraph(showTags)
  const tags = useMemo(
    () => tagsByRef(filesGraph.data, paths.byPath),
    [filesGraph.data, paths.byPath],
  )

  const collection =
    scope.kind === 'collection'
      ? collections.collections.find((c) => c.id === scope.id)
      : undefined

  // Where the graph starts: one object and the collections holding it, a
  // collection's members, or a page of everything, which the graph read
  // then walks out from on the server.
  const local = useObjectEntry(
    registry,
    scope.kind === 'local' ? scope.ref : undefined,
  )
  const localSeeds = useLocalSeeds(local.entry, collections, registry)
  const members = useCollectionObjects(registry, collection)
  const every = useEveryObject(registry, '', 'updated', scope.kind === 'global')
  const seeds =
    scope.kind === 'local'
      ? localSeeds
      : scope.kind === 'collection'
        ? members.entries
        : every.entries
  const seeding =
    scope.kind === 'local'
      ? local
      : scope.kind === 'collection'
        ? members
        : every
  const files = useVaultConnections()
  const graph = useObjectGraph({
    registry,
    seeds,
    depth: scope.kind === 'local' ? Number(depth) : 0,
    collections: collections.collections,
    files,
    markdown,
    local: scope.kind === 'local',
  })
  const connections = graph.connections

  // The objects in scope, before the class filter.
  const inScope = useMemo(() => {
    const typed = connections.filter((c) => kinds.includes(c.kind))
    if (scope.kind === 'local')
      return { refs: neighbourhood(scope.ref, typed, Number(depth)), typed }
    if (scope.kind === 'collection') {
      const refs = new Set(collection?.members ?? [])
      // A collection's own "Contains" edges would make it the hub of its own graph.
      return {
        refs,
        typed: typed.filter(
          (c) =>
            c.from !== collection?.row.id &&
            !c.from.endsWith(`/${collection?.id}`),
        ),
      }
    }
    return { refs: new Set(graph.entries.map((e) => e.ref)), typed }
  }, [scope, connections, kinds, depth, collection, graph.entries])

  const classesInScope = useMemo(() => {
    const seen = new Map<string, ObjectClass>()
    for (const entry of graph.entries)
      if (inScope.refs.has(entry.ref)) seen.set(entry.cls.id, entry.cls)
    return [...seen.values()].sort((a, b) => a.plural.localeCompare(b.plural))
  }, [graph.entries, inScope.refs])

  const { entries, edges, total } = useMemo(() => {
    const byRef = new Map(graph.entries.map((e) => [e.ref, e]))
    let shown = [...inScope.refs]
      .map((ref) => byRef.get(ref))
      .filter(
        (e): e is ObjectEntry =>
          !!e &&
          (!hiddenClasses.includes(e.cls.id) ||
            (scope.kind === 'local' && e.ref === scope.ref)),
      )
    const refs = () => new Set(shown.map((e) => e.ref))
    if (!orphans)
      shown = dropOrphans(
        shown,
        inScope.typed.filter((c) => refs().has(c.from) && refs().has(c.to)),
        scope.kind === 'local' ? scope.ref : undefined,
      )
    const count = shown.length
    let present = refs()
    // A large global graph is drawn whole by cosmos.gl; elsewhere the most connected are kept.
    if (shown.length > MOST && scope.kind !== 'global') {
      const degree = new Map<string, number>()
      for (const c of inScope.typed)
        if (present.has(c.from) && present.has(c.to)) {
          degree.set(c.from, (degree.get(c.from) ?? 0) + 1)
          degree.set(c.to, (degree.get(c.to) ?? 0) + 1)
        }
      shown = shown
        .sort((a, b) => (degree.get(b.ref) ?? 0) - (degree.get(a.ref) ?? 0))
        .slice(0, MOST)
      present = refs()
    }
    return {
      entries: shown,
      edges: inScope.typed.filter(
        (c) => present.has(c.from) && present.has(c.to),
      ),
      total: count,
    }
  }, [graph.entries, inScope, hiddenClasses, scope, orphans])

  const large = scope.kind === 'global' && entries.length > MOST
  const tagged = useMemo(
    () =>
      showTags
        ? tagNodes(
            entries.map((e) => e.ref),
            tags,
          )
        : [],
    [showTags, entries, tags],
  )
  const bigModel = useMemo(
    () => (large ? cosmosModel(entries, edges, tagged) : undefined),
    [large, entries, edges, tagged],
  )

  const centre = scope.kind === 'local' ? scope.ref : undefined
  const title =
    scope.kind === 'local'
      ? `${graph.entries.find((e) => e.ref === scope.ref)?.title ?? 'Object'} graph`
      : scope.kind === 'collection'
        ? `${collection?.name ?? 'Collection'} graph`
        : 'Graph'
  const selectedEntry = entries.find((e) => e.ref === selected)

  const status =
    (seeding.isPending || graph.isPending) && !graph.entries.length ? (
      <p role="status" className="m-auto text-sm text-ink-muted">
        Loading…
      </p>
    ) : seeding.error != null || graph.error != null ? (
      <p role="alert" className="m-auto truncate text-sm text-error-ink">
        {describeError(seeding.error ?? graph.error)}
      </p>
    ) : !entries.length ? (
      <p role="status" className="m-auto text-sm text-ink-muted">
        Nothing to draw.
      </p>
    ) : undefined

  const selection = selectedEntry && (
    <aside
      aria-label={selectedEntry.title}
      className="absolute end-3 top-3 flex w-64 flex-col gap-2 rounded-xl border border-separator bg-(--notes-pane) p-3 shadow-lg"
    >
      <div className="flex items-center gap-2">
        <ClassIcon cls={selectedEntry.cls} size="md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{selectedEntry.title}</p>
          <p className="text-xs text-ink-faint">{selectedEntry.cls.label}</p>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={() => setSelected(undefined)}
          className="flex size-6 items-center justify-center rounded-full text-ink-muted hover:bg-hover"
        >
          <Icon.Close className="size-3.5" />
        </button>
      </div>
      <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-xs">
        {edges
          .filter(
            (c) => c.from === selectedEntry.ref || c.to === selectedEntry.ref,
          )
          .map((c) => {
            const out = c.from === selectedEntry.ref
            const other = entries.find((e) => e.ref === (out ? c.to : c.from))
            return (
              <li key={c.id} className="flex items-center gap-1.5">
                <span className={cn('shrink-0', KIND_TONE[c.kind])}>
                  {out ? c.label : `${c.label} ←`}
                </span>
                <button
                  type="button"
                  onClick={() => other && setSelected(other.ref)}
                  className="min-w-0 truncate text-start hover:underline"
                >
                  {other?.title}
                </button>
              </li>
            )
          })}
      </ul>
      <div className="flex gap-1.5">
        <Button size="xs" onClick={() => open(selectedEntry, true)}>
          Open
        </Button>
        {centre !== selectedEntry.ref && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              openPane({
                kind: 'graph',
                key: `local:${selectedEntry.ref}`,
              })
            }
          >
            Its graph
          </Button>
        )}
      </div>
    </aside>
  )

  if (follow)
    return (
      <ReactFlowProvider>
        <div className="flex h-full min-h-0 flex-col font-(family-name:--font-notes-body)">
          <header className="flex flex-col gap-2 px-5 py-[22px]">
            <h2 className="truncate font-(family-name:--font-notes-display) text-lg leading-[22px] font-bold text-(--notes-strong)">
              Document connections
            </h2>
            <p className="truncate text-xs leading-4 text-(--notes-muted)">
              {pinned
                ? `Pinned to ${graph.entries.find((e) => e.ref === centre)?.title ?? 'this object'} · 1 hop`
                : 'Following active document · 1 hop'}
            </p>
          </header>
          <div className="relative flex min-h-0 flex-1">
            {status ?? (
              <GraphCanvas
                variant="follow"
                entries={entries}
                edges={edges}
                centre={centre}
                selected={selected}
                onSelect={setSelected}
                onOpen={(entry) => open(entry, true)}
              />
            )}
            {selection}
          </div>
          <footer className="flex shrink-0 items-center justify-between border-t border-(--notes-rule) px-5 py-[14px] text-xs leading-4 text-(--notes-muted)">
            <button
              type="button"
              aria-pressed={!pinned}
              onClick={() => setPinned(pinned ? undefined : key)}
              className={cn(
                'rounded-md py-1 font-[650] outline-hidden focus-visible:outline-2 focus-visible:outline-focus',
                pinned
                  ? 'text-(--notes-muted) hover:text-(--notes-ink)'
                  : 'text-(--notes-agent)',
              )}
            >
              Follow active document
            </button>
            <ZoomControl />
          </footer>
        </div>
      </ReactFlowProvider>
    )

  return (
    <ReactFlowProvider>
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex flex-wrap items-center gap-2 px-6 pt-14 pb-3">
          <h1 className="min-w-0 flex-1 truncate font-heading text-2xl font-semibold tracking-tight">
            {title}
          </h1>
          {scope.kind === 'local' && (
            <Segmented
              label="Depth"
              value={depth}
              onChange={setDepth}
              options={[
                { value: '1', label: '1 step' },
                { value: '2', label: '2 steps' },
              ]}
            />
          )}
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: 'graph', label: 'Graph' },
              { value: 'list', label: 'List' },
            ]}
          />
        </header>
        <div
          className="flex flex-wrap items-center gap-1.5 px-6 pb-3"
          role="group"
          aria-label="Filters"
        >
          {classesInScope.map((cls) => {
            const on = !hiddenClasses.includes(cls.id)
            return (
              <button
                key={cls.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  setHiddenClasses(
                    on
                      ? [...hiddenClasses, cls.id]
                      : hiddenClasses.filter((id) => id !== cls.id),
                  )
                }
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-full border border-separator ps-1 pe-2.5 text-xs outline-hidden focus-visible:outline-2 focus-visible:outline-focus',
                  on ? 'bg-pill text-ink' : 'text-ink-faint',
                )}
              >
                <ClassIcon
                  cls={cls}
                  className={on ? undefined : 'opacity-40'}
                />
                {cls.plural}
              </button>
            )
          })}
          <span aria-hidden className="mx-1 h-4 w-px bg-separator" />
          {KINDS.map((kind) => {
            const on = kinds.includes(kind)
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  setKinds(
                    on ? kinds.filter((k) => k !== kind) : [...kinds, kind],
                  )
                }
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-full border border-separator px-2.5 text-xs outline-hidden focus-visible:outline-2 focus-visible:outline-focus',
                  on ? cn('bg-pill', KIND_TONE[kind]) : 'text-ink-faint',
                )}
              >
                <svg aria-hidden width="18" height="6" className="shrink-0">
                  <line
                    x1="1"
                    y1="3"
                    x2="17"
                    y2="3"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeDasharray={EDGE_STYLE[kind].strokeDasharray}
                  />
                </svg>
                {KIND_LABEL[kind]}
              </button>
            )
          })}
          <span aria-hidden className="mx-1 h-4 w-px bg-separator" />
          {(
            [
              ['Tags', showTags, setShowTags],
              ['Orphans', orphans, setOrphans],
            ] as const
          ).map(([label, on, set]) => (
            <button
              key={label}
              type="button"
              aria-pressed={on}
              onClick={() => set(!on)}
              className={cn(
                'flex h-7 items-center rounded-full border border-separator px-2.5 text-xs outline-hidden focus-visible:outline-2 focus-visible:outline-focus',
                on ? 'bg-pill text-ink' : 'text-ink-faint',
              )}
            >
              {label}
            </button>
          ))}
          {(total > entries.length || graph.truncated) && (
            <span role="status" className="ms-auto text-xs text-ink-faint">
              {total > entries.length
                ? `${entries.length} of ${total}, most connected first`
                : `${entries.length} nearest`}
            </span>
          )}
          {scope.kind === 'global' && every.hasMore && (
            <Button
              variant="ghost"
              size="xs"
              className={
                total > entries.length || graph.truncated
                  ? undefined
                  : 'ms-auto'
              }
              disabled={every.isFetchingMore}
              onClick={every.loadMore}
            >
              More
            </Button>
          )}
        </div>
        <div className="relative flex min-h-0 flex-1">
          {status ??
            (view === 'graph' ? (
              bigModel ? (
                <LargeGraph
                  model={bigModel}
                  entries={entries}
                  selected={selected}
                  onSelect={setSelected}
                />
              ) : (
                <GraphCanvas
                  entries={entries}
                  edges={edges}
                  tags={tagged}
                  centre={centre}
                  selected={selected}
                  onSelect={setSelected}
                  onOpen={(entry) => open(entry, true)}
                />
              )
            ) : (
              <ConnectionList
                entries={entries}
                edges={edges}
                onOpen={(entry) => open(entry, true)}
              />
            ))}
          {view === 'graph' && selection}
        </div>
      </div>
    </ReactFlowProvider>
  )
}

type XY = { x: number; y: number }
type Body = SimulationNodeDatum & { id: string }
/** A node's box is 24px square, laid out by its centre. */
const HALF = 12

/**
 * Where each object sits, by d3-force: links pull connected objects to
 * `edgeLength`, every object pushes the others off, and none overlap. It is
 * settled before it is first shown; dragging an object holds it under the
 * pointer while the rest give way, and letting go lets it settle again. With
 * reduced motion only the dragged object moves, and it stays where it is put.
 */
function useForceLayout(
  ids: string[],
  edges: Array<{ from: string; to: string }>,
  shape: string,
  edgeLength: number,
) {
  const [positions, setPositions] = useState<Record<string, XY>>()
  const run = useRef<{
    simulation: Simulation<Body, SimulationLinkDatum<Body>>
    bodies: Map<string, Body>
  }>(undefined)

  useEffect(() => {
    const bodies = new Map<string, Body>(ids.map((id) => [id, { id }]))
    const links = edges
      .filter((c) => bodies.has(c.from) && bodies.has(c.to))
      .map((c) => ({ source: c.from, target: c.to }))
    const simulation = forceSimulation([...bodies.values()])
      .force(
        'link',
        forceLink<Body, SimulationLinkDatum<Body>>(links)
          .id((body) => body.id)
          .distance(edgeLength)
          .strength(0.5),
      )
      .force('charge', forceManyBody<Body>().strength(-edgeLength * 2.5))
      .force('collide', forceCollide<Body>(HALF * 4))
      // A weak pull to the middle keeps unconnected objects in view.
      .force('x', forceX<Body>(0).strength(0.05))
      .force('y', forceY<Body>(0).strength(0.05))
      .stop()
    simulation.tick(300)
    const read = () =>
      setPositions(
        Object.fromEntries(
          [...bodies.values()].map((b) => [
            b.id,
            { x: (b.x ?? 0) - HALF, y: (b.y ?? 0) - HALF },
          ]),
        ),
      )
    read()
    simulation.on('tick', read)
    run.current = { simulation, bodies }
    return () => {
      simulation.stop()
      simulation.on('tick', null)
      run.current = undefined
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shape` names the graph
  }, [shape, edgeLength])

  const hold = (id: string, at: XY) => {
    const body = run.current?.bodies.get(id)
    if (!body) return
    body.fx = body.x = at.x + HALF
    body.fy = body.y = at.y + HALF
    // The held object follows the pointer at once; the others move as the
    // simulation runs.
    setPositions((now) => now && { ...now, [id]: at })
  }
  const drag = {
    start: (id: string, at: XY) => {
      hold(id, at)
      if (!reducedMotion()) run.current?.simulation.alphaTarget(0.3).restart()
    },
    move: hold,
    stop: (id: string, at: XY) => {
      hold(id, at)
      if (reducedMotion()) return
      const body = run.current?.bodies.get(id)
      if (body) body.fx = body.fy = null
      run.current?.simulation.alphaTarget(0)
    },
  }
  return { positions, drag }
}

function GraphCanvas({
  variant = 'page',
  entries,
  edges,
  tags = [],
  centre,
  selected,
  onSelect,
  onOpen,
}: {
  variant?: 'page' | 'follow'
  entries: ObjectEntry[]
  edges: Connection[]
  tags?: TagNode[]
  centre?: ObjectRef
  selected?: ObjectRef
  onSelect: (ref: ObjectRef | undefined) => void
  onOpen: (entry: ObjectEntry) => void
}) {
  const shape = `${entries.map((e) => e.ref).join(',')}|${edges.map((e) => e.id).join(',')}|${tags.map((t) => t.id).join(',')}`
  const tagLinks = useMemo(
    () => tags.flatMap((t) => t.refs.map((ref) => ({ from: t.id, to: ref }))),
    [tags],
  )
  const { positions, drag } = useForceLayout(
    [...entries.map((e) => e.ref), ...tags.map((t) => t.id)],
    [...edges, ...tagLinks],
    shape,
    // The pane's names are always shown, so its objects stand further apart.
    variant === 'follow' ? 160 : 120,
  )

  const nodes: Array<ObjectNode | TagFlowNode> = useMemo(
    () => [
      ...entries.map((entry): ObjectNode => ({
        id: entry.ref,
        type: variant === 'follow' ? 'paper' : 'object',
        position: positions?.[entry.ref] ?? { x: 0, y: 0 },
        data: {
          entry,
          centre: entry.ref === centre,
          selected: entry.ref === selected,
        },
        ariaLabel: `${entry.cls.label}: ${entry.title}`,
      })),
      ...tags.map((tag): TagFlowNode => ({
        id: tag.id,
        type: 'tag',
        position: positions?.[tag.id] ?? { x: 0, y: 0 },
        data: { name: tag.name },
        ariaLabel: `Tag: ${tag.name}`,
      })),
    ],
    [entries, tags, positions, centre, selected, variant],
  )
  const flowEdges: KindEdge[] = useMemo(
    () => [
      ...edges.map((c): KindEdge => ({
        id: c.id,
        source: c.from,
        target: c.to,
        type: 'kind',
        data: {
          kind: c.kind,
          label: c.label,
          paper: variant === 'follow',
          property: c.property,
        },
        ariaLabel: `${c.label} (${KIND_LABEL[c.kind]})`,
      })),
      ...tagLinks.map((l): KindEdge => ({
        id: `${l.from}>${l.to}`,
        source: l.from,
        target: l.to,
        type: 'kind',
        data: {
          kind: 'inferred',
          label: 'Tagged',
          paper: variant === 'follow',
        },
      })),
    ],
    [edges, tagLinks, variant],
  )

  // A node's own menu: Open, Open beside and Copy reference, as every object has.
  const menu = contextMenuHandlers((element) => {
    const id = element.closest<HTMLElement>('[data-id]')?.dataset.id
    const entry = entries.find((e) => e.ref === id)
    return entry && { origin: 'library', sources: [], records: [], entry }
  })
  if (!positions)
    return (
      <p role="status" className="m-auto text-sm text-ink-muted">
        Laying out…
      </p>
    )
  const exportPng = (host: HTMLElement) => {
    const at = positions
    const labelled = [
      ...entries.map((e) => ({
        id: e.ref,
        label: e.title,
        color: toneFill(e.cls.tone),
      })),
      ...tags.map((t) => ({
        id: t.id,
        label: `#${t.name}`,
        color: 'var(--notes-muted)',
      })),
    ]
    const index = new Map(labelled.map((n, i) => [n.id, i]))
    const scene: GraphScene = {
      nodes: labelled.map((n) => ({
        x: (at[n.id]?.x ?? 0) + HALF,
        y: (at[n.id]?.y ?? 0) + HALF,
        label: n.label,
        color: resolveColour(host, n.color),
        radius: 6,
      })),
      links: [...edges, ...tagLinks].flatMap(({ from, to }) => {
        const a = index.get(from)
        const b = index.get(to)
        return a === undefined || b === undefined
          ? []
          : [[a, b] as [number, number]]
      }),
      background: resolveColour(host, 'var(--notes-pane, white)'),
      ink: resolveColour(host, 'var(--notes-body, black)'),
    }
    exportGraphPng(scene, 'graph')
  }
  return (
    <div className="contents" {...(variant === 'page' ? menu : {})}>
      <ReactFlow<ObjectNode | TagFlowNode, KindEdge>
        key={shape}
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={{
          padding: 0.2,
          maxZoom: 1,
          duration: reducedMotion() ? 0 : 200,
        }}
        minZoom={0.1}
        nodesConnectable={false}
        onNodeDragStart={(_, node) => drag.start(node.id, node.position)}
        // A drag's positions arrive as node changes; the layout places the node.
        onNodesChange={(changes) => {
          for (const change of changes)
            if (change.type === 'position' && change.position)
              drag.move(change.id, change.position)
        }}
        onNodeDragStop={(_, node) => drag.stop(node.id, node.position)}
        onNodeClick={(_, node) =>
          onSelect(node.type === 'tag' ? undefined : node.id)
        }
        onNodeDoubleClick={(_, node) => {
          if (node.type !== 'tag') onOpen(node.data.entry)
        }}
        onPaneClick={() => onSelect(undefined)}
        onKeyDown={(event) => {
          const target = event.target as HTMLElement
          const id = target.closest<HTMLElement>('[data-id]')?.dataset.id
          if (event.key === 'Enter' && id) {
            const entry = entries.find((e) => e.ref === id)
            if (entry) onOpen(entry)
          }
        }}
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
      >
        {variant === 'page' && (
          <>
            <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
            <Controls position="bottom-left" showInteractive={false} />
            <Panel position="top-left">
              <ExportButton onExport={exportPng} />
            </Panel>
          </>
        )}
      </ReactFlow>
    </div>
  )
}

const EXPORT =
  'pointer-events-auto rounded-md border border-separator bg-(--notes-pane) px-2 py-1 text-xs text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-focus'

function ExportButton({ onExport }: { onExport: (host: HTMLElement) => void }) {
  return (
    <button
      type="button"
      aria-label="Export as PNG"
      className={EXPORT}
      onClick={(event) => onExport(event.currentTarget)}
    >
      PNG
    </button>
  )
}

/**
 * The global graph past MOST objects, which the DOM cannot lay out: cosmos.gl
 * draws every object on the GPU, with the same selection, menu and export.
 */
function LargeGraph({
  model,
  entries,
  selected,
  onSelect,
}: {
  model: ReturnType<typeof cosmosModel>
  entries: ObjectEntry[]
  selected?: ObjectRef
  onSelect: (ref: ObjectRef | undefined) => void
}) {
  const positions: RefObject<(() => ArrayLike<number>) | undefined> =
    useRef(undefined)
  const byRef = useMemo(
    () => new Map(entries.map((e) => [e.ref, e])),
    [entries],
  )
  const exportPng = (host: HTMLElement) => {
    const at = positions.current?.()
    if (!at) return
    const scene: GraphScene = {
      nodes: model.nodes.map((n, i) => ({
        x: at[2 * i] ?? 0,
        y: at[2 * i + 1] ?? 0,
        label: n.label,
        color: resolveColour(
          host,
          n.kind === 'tag'
            ? 'var(--notes-muted)'
            : toneFill(byRef.get(n.id)?.cls.tone ?? 'neutral'),
        ),
        radius: 3 + Math.sqrt(n.degree),
      })),
      links: model.links,
      background: resolveColour(host, 'var(--notes-pane, white)'),
      ink: resolveColour(host, 'var(--notes-body, black)'),
    }
    exportGraphPng(scene, 'graph')
  }
  return (
    <CosmosGraph
      model={model}
      focus={selected}
      positionsRef={positions}
      onPick={(node) => onSelect(byRef.has(node.id) ? node.id : undefined)}
      onContext={(node, anchor) => {
        const entry = byRef.get(node.id)
        if (entry)
          useContextMenu.getState().open({
            anchor,
            target: { origin: 'library', sources: [], records: [], entry },
            restore: null,
          })
      }}
      controls={<ExportButton onExport={exportPng} />}
    />
  )
}

/** The same graph as rows: each object, then what it points to and what points to it. */
function ConnectionList({
  entries,
  edges,
  onOpen,
}: {
  entries: ObjectEntry[]
  edges: Connection[]
  onOpen: (entry: ObjectEntry) => void
}) {
  const byRef = new Map(entries.map((e) => [e.ref, e]))
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
      <table className="w-full text-sm">
        <thead className="text-start text-xs text-ink-faint">
          <tr>
            <th scope="col" className="py-2 text-start font-medium">
              From
            </th>
            <th scope="col" className="py-2 text-start font-medium">
              Connection
            </th>
            <th scope="col" className="py-2 text-start font-medium">
              To
            </th>
            <th scope="col" className="py-2 text-start font-medium">
              Kind
            </th>
          </tr>
        </thead>
        <tbody>
          {edges.map((c) => {
            const from = byRef.get(c.from)
            const to = byRef.get(c.to)
            if (!from || !to) return null
            return (
              <tr key={c.id} className="border-t border-separator">
                <td className="py-1.5 pe-3">
                  <EntryButton entry={from} onOpen={onOpen} />
                </td>
                <td className="py-1.5 pe-3 text-ink-muted">{c.label}</td>
                <td className="py-1.5 pe-3">
                  <EntryButton entry={to} onOpen={onOpen} />
                </td>
                <td className={cn('py-1.5 text-xs', KIND_TONE[c.kind])}>
                  {KIND_LABEL[c.kind]}
                </td>
              </tr>
            )
          })}
          {entries
            .filter(
              (e) => !edges.some((c) => c.from === e.ref || c.to === e.ref),
            )
            .map((e) => (
              <tr key={e.ref} className="border-t border-separator">
                <td className="py-1.5 pe-3">
                  <EntryButton entry={e} onOpen={onOpen} />
                </td>
                <td className="py-1.5 text-ink-faint" colSpan={3}>
                  No connections
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  )
}

const EntryButton = ({
  entry,
  onOpen,
}: {
  entry: ObjectEntry
  onOpen: (entry: ObjectEntry) => void
}) => (
  <button
    type="button"
    onClick={() => onOpen(entry)}
    className="flex max-w-full items-center gap-1.5 rounded text-start outline-hidden hover:underline focus-visible:outline-2 focus-visible:outline-focus"
  >
    <ClassIcon cls={entry.cls} />
    <span className="truncate">{entry.title}</span>
  </button>
)
