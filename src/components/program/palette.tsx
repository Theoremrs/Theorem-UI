// SOURCING: cmdk (the command list the composer's model palette already uses) over
// Theorem's valid_next & capability graph, in a Base UI Popover (placement, collision,
// dismissal). Unified authoring browser covering all 4 pillars of a Spaces canvas:
// Objects (Records & data), Documents (Editable blocks), Programs (Computation),
// and Artifacts (Live outputs & apps), plus non-executing Reference items. The one
// satisfaction function is the server's: this list shows what it answers, and nothing
// is filtered here beyond the search. What can run is listed first, and what never
// will after all the rest; among equals the server's order, or cmdk's match score,
// stands.
import { Popover } from '@base-ui/react/popover'
import { useQuery } from '@tanstack/react-query'
import { Command, defaultFilter } from 'cmdk'
import { useReactFlow } from '@xyflow/react'
import {
  Cpu,
  Database,
  FileText,
  Image,
  Kanban,
  LayoutGrid,
  Link2,
  ListChecks,
  MessageSquare,
  Sparkles,
  StickyNote,
  Table2,
} from 'lucide-react'
import { Fragment, useState } from 'react'
import { create } from 'zustand'
import { Icon } from '@/components/icons'
import type { BlockRequest } from '@/components/notes/kinds/pickers'
import { Button } from '@/components/ui/button'
import type { CatalogEntry } from '@/lib/program/contracts'
import { blockedBy, runRank } from '@/lib/program/media-contracts'
import type { OperationDescriptor } from '@/lib/program/media-contracts'
import { loadCatalog, programKeys, validNext } from '@/lib/program/api'
import {
  capabilityNodeToCatalogEntry,
  fetchCapabilityGraphPalette,
} from '@/lib/program/capability-graph'
import type { CapabilityGraphNode } from '@/lib/program/capability-graph'
import { insertNode, useProgramDoc, wireEnds } from '@/lib/program/store'
import type { Placement } from '@/lib/program/store'
import { formatDisplayLabel } from '@/lib/program/parameters'
import { describeError } from '@/lib/theorem/client'
import { starterFor } from '@/lib/theorem/note-kinds'
import { describeMismatch, refuseAt } from './connection-toast'
import { usePlaceNote } from './program-annotations'
import { useWorkbenchUi } from './workbench-ui'

type Anchor = { x: number; y: number }

export const placementsKey = (at: Placement) =>
  [...programKeys.catalog(), at.from?.port, at.to?.port] as const

export const placementsOn = (at: Placement): Promise<Array<CatalogEntry>> =>
  validNext({
    inputs: at.to ? [at.to.port] : [],
    outputs: at.from ? [at.from.port] : [],
  })

const SECTION_ORDER = [
  'Programs · Media & images',
  'Programs · 3D & spatial (GPU)',
  'Artifacts · Pipeline publishers',
  'Programs · Compute & data',
  'Objects · Workspace sources',
  'Programs · Checks & approvals',
  'Programs · Other operators',
] as const

function outcomeSectionFor(entry: CatalogEntry): string {
  const id = entry.id.toLowerCase()
  const group = entry.group.toLowerCase()
  if (id.includes('.spatial.') || group.includes('spatial')) {
    return 'Programs · 3D & spatial (GPU)'
  }
  if (id.includes('.media.') || id.includes('image') || group.includes('media')) {
    return 'Programs · Media & images'
  }
  if (
    id.includes('.artifact.') ||
    id.includes('html') ||
    id.includes('mixed') ||
    id.includes('observable') ||
    id.includes('openui') ||
    group.includes('artifact')
  ) {
    return 'Artifacts · Pipeline publishers'
  }
  if (
    id.includes('.compute.') ||
    id.includes('.code.') ||
    entry.node_kind === 'rule' ||
    entry.node_kind === 'fold'
  ) {
    return 'Programs · Compute & data'
  }
  if (entry.node_kind === 'source') {
    return 'Objects · Workspace sources'
  }
  if (
    entry.node_kind === 'verify' ||
    entry.node_kind === 'human_input' ||
    entry.node_kind === 'sentinel'
  ) {
    return 'Programs · Checks & approvals'
  }
  return 'Programs · Other operators'
}

function byOutcomeSection(entries: Array<CatalogEntry>) {
  const sections = new Map<string, Array<CatalogEntry>>()
  for (const entry of entries) {
    const label = outcomeSectionFor(entry)
    sections.set(label, [...(sections.get(label) ?? []), entry])
  }
  // Within Media & images, put Image input first so starting from an uploaded photo is immediate.
  const mediaPriority = (id: string) => {
    if (id === 'theorem.media.image_input') return 0
    if (id === 'theorem.media.image_transform') return 1
    if (id === 'theorem.media.image_generate') return 2
    if (id === 'theorem.media.image_edit') return 3
    return 4
  }
  for (const [label, members] of sections) {
    if (label === 'Programs · Media & images') {
      members.sort((a, b) => mediaPriority(a.id) - mediaPriority(b.id))
    }
  }
  return [...sections].sort(([a], [b]) => {
    const ai = SECTION_ORDER.indexOf(a as (typeof SECTION_ORDER)[number])
    const bi = SECTION_ORDER.indexOf(b as (typeof SECTION_ORDER)[number])
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
  })
}

export const usePalette = create<{
  anchor: Anchor | undefined
  screen: Anchor | undefined
  boundary: Placement
  openAt: (anchor: Anchor, screen: Anchor, boundary?: Placement) => void
  openOnEdge: (edgeId: string, anchor: Anchor) => void
  close: () => void
}>((set) => ({
  anchor: undefined,
  screen: undefined,
  boundary: {},
  openAt: (anchor, screen, boundary = {}) => set({ anchor, screen, boundary }),
  openOnEdge: (edgeId, anchor) => {
    const { program } = useProgramDoc.getState()
    const edge = program?.edges.find((candidate) => candidate.id === edgeId)
    if (!program || !edge) return
    set({
      anchor,
      screen: undefined,
      boundary: { ...wireEnds(program, edge), replacing: edgeId },
    })
  },
  close: () => set({ anchor: undefined, screen: undefined, boundary: {} }),
}))

const GROUP_HEADING_CLASS =
  '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:font-sans [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-faint'

export function Palette() {
  const { anchor, screen, boundary, close } = usePalette()
  const flow = useReactFlow()
  const scoped = Boolean(boundary.from || boundary.to)
  const entries = useQuery({
    enabled: Boolean(anchor),
    queryKey: scoped ? placementsKey(boundary) : programKeys.catalog(),
    queryFn: (): Promise<Array<CatalogEntry>> =>
      scoped ? placementsOn(boundary) : loadCatalog(),
  })
  const capabilityGraph = useQuery({
    enabled: Boolean(anchor) && !scoped,
    queryKey: [...programKeys.catalog(), 'capability-graph'],
    queryFn: fetchCapabilityGraphPalette,
    retry: false,
  })
  const [search, setSearch] = useState('')
  const [nonExecNotice, setNonExecNotice] = useState<string | null>(null)
  // A new note is a page like any other; an empty one is written in as soon as it is selected.
  const placer = usePlaceNote((error) => refuseAt(null, describeError(error)))
  if (!anchor) {
    if (search) setSearch('')
    if (nonExecNotice) setNonExecNotice(null)
    return null
  }
  const at = screen ?? flow.flowToScreenPosition(anchor)

  // Only surface genuinely runnable operators backed by Core runtime adapters
  // when the capability graph has loaded (avoiding ~55 unrunnable catalog stubs).
  const mergedEntries: Array<CatalogEntry> = (() => {
    const base = entries.data ?? []
    const baseById = new Map(base.map((entry) => [entry.id, entry]))
    if (scoped) {
      if (!capabilityGraph.data) return base
      const runnableIds = new Set(
        capabilityGraph.data.nodes.filter((n) => n.executable).map((n) => n.id),
      )
      const filtered = base.filter(
        (entry) => runnableIds.size === 0 || runnableIds.has(entry.id),
      )
      return filtered.length > 0 ? filtered : base
    }
    if (!capabilityGraph.data) {
      // An entry the server states the availability of is its own answer, runnable or not.
      return base.filter(
        (entry) =>
          entry.id.startsWith('theorem.') ||
          (entry as OperationDescriptor).availability !== undefined,
      )
    }
    // A quick capability response may arrive before the richer catalog. Never
    // save a synthesized contract while the authoritative one is still loading.
    if (entries.isPending) return []
    const byId = new Map<string, CatalogEntry>()
    for (const capNode of capabilityGraph.data.nodes) {
      if (!capNode.executable) continue
      // Prefer full catalog entry (richer input_schema / enum / defaults) when available.
      const rich = baseById.get(capNode.id)
      if (rich) {
        byId.set(rich.id, rich)
        continue
      }
      const converted = capabilityNodeToCatalogEntry(capNode)
      if (converted) byId.set(converted.id, converted)
    }
    return [...byId.values()]
  })()

  const nonExecutingNodes: CapabilityGraphNode[] =
    !scoped && capabilityGraph.data
      ? capabilityGraph.data.nodes.filter(
          (node) =>
            !node.executable ||
            node.role === 'authoring_aid' ||
            node.role === 'runtime_renderer',
        )
      : []

  const jumpTo = (nodeId: string) => {
    useProgramDoc.getState().select(nodeId)
    close()
    void flow.fitView({ nodes: [{ id: nodeId }], duration: 300, maxZoom: 1 })
  }
  // What can run is listed first, then what needs something first, and what never will
  // last, under headings of their own. Among equals the server's order stands.
  const ranked = [...mergedEntries].sort((a, b) => runRank(a) - runRank(b))
  const wordsOf = (entry: CatalogEntry) => {
    const rawDesc = entry.contract?.description
    return {
      title: entry.class_name ?? formatDisplayLabel(entry.id),
      description: rawDesc
        ?.replace(/\s*\(never raw base64[^)]*\)/gi, '')
        .replace(/\s*via\s+[a-z0-9_:]+/gi, '')
        .replace(/\s*\(requires both image input and image output\)/gi, '')
        .trim(),
    }
  }
  const valueOf = (entry: CatalogEntry) => {
    const { title, description } = wordsOf(entry)
    // cmdk trims an item's value, and the rank is looked up by the value it is given back.
    return `${title} ${entry.id} ${entry.group} ${description ?? ''}`.trim()
  }
  const ranks = new Map(ranked.map((entry) => [valueOf(entry), runRank(entry)]))
  const sections = [
    ranked.filter((entry) => runRank(entry) < 2),
    ranked.filter((entry) => runRank(entry) === 2),
  ].flatMap((tier, index) =>
    byOutcomeSection(tier).map(([group, members]) => ({
      key: `${group}:${index}`,
      group,
      members,
    })),
  )

  const placeMarkdownBlock = (
    markdown: string,
    width = 300,
    height = 180,
  ) => {
    void placer.place(markdown, { x: anchor.x, y: anchor.y, width, height })
    close()
  }

  const requestPick = (request: BlockRequest) => {
    close()
    useWorkbenchUi.getState().requestBlockPick(request, anchor)
  }

  const item = (entry: CatalogEntry) => {
    const isGpu = entry.id.toLowerCase().includes('.spatial.')
    const { title, description } = wordsOf(entry)
    const blocked = blockedBy(entry)
    const portCount = entry.input_ports.length + entry.output_ports.length
    return (
      <Command.Item
        key={entry.id}
        value={valueOf(entry)}
        className="flex cursor-default flex-col gap-0.5 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
        onSelect={() => {
          close()
          const placed = { ...boundary }
          void insertNode(entry, anchor, placed)
            .then(({ refused }) => {
              if (!refused) return
              const end = placed.from ?? placed.to
              refuseAt(
                end
                  ? document.querySelector(
                      `.react-flow__node[data-id="${CSS.escape(end.node)}"]`,
                    )
                  : null,
                describeMismatch(refused),
              )
            })
            .catch((error: unknown) => refuseAt(null, describeError(error)))
        }}
      >
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-medium text-ink">
            {title}
          </span>
          {blocked && (
            <span
              className="shrink-0 text-[11px] text-destructive"
              title={blocked.reason}
            >
              {blocked.label}
            </span>
          )}
          {isGpu && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-cyan-500/12 px-1.5 py-0.5 text-[10px] font-medium text-cyan-400">
              <Cpu aria-hidden="true" className="size-2.5" />
              GPU
            </span>
          )}
          <span className="shrink-0 text-[11px] text-ink-faint tabular-nums">
            {entry.input_ports.length}→{entry.output_ports.length}
          </span>
        </div>
        {description ? (
          <p className="line-clamp-1 text-[11px] text-ink-muted">
            {description}
          </p>
        ) : portCount > 0 ? (
          <p className="line-clamp-1 text-[11px] text-ink-faint">
            {formatDisplayLabel(entry.group)}
          </p>
        ) : null}
      </Command.Item>
    )
  }

  const openUpward =
    typeof window !== 'undefined' && at.y > window.innerHeight * 0.55

  return (
    <Popover.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          className="z-50"
          anchor={{
            getBoundingClientRect: () =>
              DOMRect.fromRect({ ...at, width: 0, height: 0 }),
          }}
          side={openUpward ? 'top' : 'bottom'}
          align="start"
          sideOffset={8}
          collisionPadding={16}
        >
          <Popover.Popup
            data-slot="operator-browser"
            className="w-[min(380px,calc(100vw-24px))] overflow-hidden rounded-xl border border-separator bg-raised/95 text-ink shadow-xl backdrop-blur-md"
          >
            {boundary.replacing && boundary.from && boundary.to && (
              <div className="flex items-center gap-1 border-b border-separator px-2 py-1 text-xs text-ink-muted">
                {[boundary.from.node, boundary.to.node].map((nodeId, index) => (
                  <Fragment key={nodeId}>
                    {index === 1 && (
                      <Icon.ChevronRight className="size-3 shrink-0" />
                    )}
                    <Button
                      size="xs"
                      variant="ghost"
                      className="min-w-0 shrink truncate font-normal"
                      title={`Go to ${nodeId}`}
                      onClick={() => jumpTo(nodeId)}
                    >
                      {nodeId}
                    </Button>
                  </Fragment>
                ))}
              </div>
            )}
            <Command
              label="Add to canvas"
              loop
              // A score is at most 1, so each rank stands wholly above the next.
              filter={(value, query, keywords) => {
                const score = defaultFilter(value, query, keywords)
                return score && score + 2 - (ranks.get(value) ?? 0)
              }}
            >
              <Command.Input
                autoFocus
                placeholder={
                  scoped
                    ? 'Filter compatible operators…'
                    : 'Add objects, documents, programs, or artifacts…'
                }
                value={search}
                onValueChange={setSearch}
                className="h-10 w-full border-b border-separator bg-transparent px-3 text-sm outline-none placeholder:text-ink-faint"
              />
              <Command.List className="max-h-88 overflow-y-auto p-1.5 [overscroll-behavior:contain]">
                {entries.isPending && mergedEntries.length === 0 && (
                  <Command.Loading className="px-2.5 py-2 text-xs text-ink-muted">
                    Loading operators…
                  </Command.Loading>
                )}
                {entries.isError && mergedEntries.length === 0 && (
                  <p
                    role="alert"
                    className="px-2.5 py-2 text-xs text-destructive"
                  >
                    {describeError(entries.error)}
                  </p>
                )}
                {!entries.isPending && (
                  <Command.Empty className="px-2.5 py-2 text-xs text-ink-muted">
                    Nothing fits here.
                  </Command.Empty>
                )}
                {nonExecNotice ? (
                  <p
                    role="status"
                    className="mx-1 mb-1.5 rounded-md bg-amber-500/12 px-2.5 py-1.5 text-[11px] text-ink"
                  >
                    {nonExecNotice}
                  </p>
                ) : null}

                {/* Programs & Media operators FIRST so Image, Transform, Generate & Edit are 1 click away;
                    searching ranks across sections, so the best match comes first. */}
                {scoped || search
                  ? ranked.map(item)
                  : sections.map(({ key, group, members }) => (
                      <Command.Group
                        key={key}
                        heading={group}
                        className={GROUP_HEADING_CLASS}
                      >
                        {members.map(item)}
                      </Command.Group>
                    ))}

                {/* Unified canvas pillars when placing freely (Objects, Documents, Artifacts) */}
                {!scoped && (
                  <>
                    <Command.Group
                      heading="Objects · Records & data"
                      className={GROUP_HEADING_CLASS}
                    >
                      <Command.Item
                        value="Object table records database collection"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => requestPick('collection:table')}
                      >
                        <Database
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-amber-400"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Object table…
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Live records
                        </span>
                      </Command.Item>
                      <Command.Item
                        value="Object kanban board records status"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => requestPick('collection:kanban')}
                      >
                        <Kanban
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-amber-400"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Object board…
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Kanban
                        </span>
                      </Command.Item>
                      <Command.Item
                        value="Object gallery cards records collection"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => requestPick('collection:gallery')}
                      >
                        <LayoutGrid
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-amber-400"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Object gallery…
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Cards
                        </span>
                      </Command.Item>
                    </Command.Group>

                    <Command.Group
                      heading="Documents · Editable blocks"
                      className={GROUP_HEADING_CLASS}
                    >
                      <Command.Item
                        value="Text card markdown document note sticky"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => placeMarkdownBlock('', 280, 150)}
                      >
                        <StickyNote
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-ink-muted"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Text card
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Markdown
                        </span>
                      </Command.Item>
                      <Command.Item
                        value="Existing document note embed page"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => requestPick('note')}
                      >
                        <FileText
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-ink-muted"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Existing document…
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Notes
                        </span>
                      </Command.Item>
                      <Command.Item
                        value="Checklist tasks todo document block"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() =>
                          placeMarkdownBlock(starterFor('checklist'), 320, 220)
                        }
                      >
                        <ListChecks
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-ink-muted"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Checklist block
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Editable
                        </span>
                      </Command.Item>
                      <Command.Item
                        value="Table spreadsheet markdown document block"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() =>
                          placeMarkdownBlock(starterFor('table'), 380, 220)
                        }
                      >
                        <Table2
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-ink-muted"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Table block
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Editable
                        </span>
                      </Command.Item>
                      <Command.Item
                        value="Upload media image video audio pdf file"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => requestPick('media')}
                      >
                        <Image
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-rose-400"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Upload file or media…
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Image / PDF / AV
                        </span>
                      </Command.Item>
                      <Command.Item
                        value="Web link url bookmark card"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => requestPick('link')}
                      >
                        <Link2
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-ink-muted"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Web link…
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          URL
                        </span>
                      </Command.Item>
                    </Command.Group>

                    <Command.Group
                      heading="Artifacts · Apps & conversations"
                      className={GROUP_HEADING_CLASS}
                    >
                      <Command.Item
                        value="App or artifact live interactive embed output"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => requestPick('artifact')}
                      >
                        <Sparkles
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-sky-400"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          App or artifact…
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Live surface
                        </span>
                      </Command.Item>
                      <Command.Item
                        value="Conversation thread chat embed"
                        className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-hover"
                        onSelect={() => requestPick('thread')}
                      >
                        <MessageSquare
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-violet-400"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">
                          Conversation…
                        </span>
                        <span className="shrink-0 text-[11px] text-ink-faint">
                          Thread
                        </span>
                      </Command.Item>
                    </Command.Group>
                  </>
                )}

                {!scoped && nonExecutingNodes.length > 0 ? (
                  <Command.Group
                    heading="Reference only (non-executing)"
                    className={GROUP_HEADING_CLASS}
                  >
                    {nonExecutingNodes.slice(0, 12).map((capNode) => (
                      <Command.Item
                        key={capNode.id}
                        value={`${capNode.title} ${capNode.id} ${capNode.role}`}
                        className="flex cursor-not-allowed items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-ink-muted opacity-75 data-[selected=true]:bg-hover"
                        onSelect={() => {
                          setNonExecNotice(
                            `${capNode.title} (${formatDisplayLabel(capNode.role).toLowerCase()}) is non-executing and cannot be added as an executable operator.`,
                          )
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {capNode.title}
                        </span>
                        <span className="shrink-0 rounded bg-artifact px-1.5 py-0.5 font-sans text-[10px] font-medium text-ink-faint">
                          {(typeof capNode.availability === 'string'
                            ? capNode.availability
                            : capNode.availability.state) === 'authorable_only'
                            ? 'No adapter'
                            : 'Reference only'}
                        </span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null}
              </Command.List>
            </Command>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
