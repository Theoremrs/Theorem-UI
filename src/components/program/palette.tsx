// SOURCING: cmdk (the command list the composer's model palette already uses) over
// Theorem's valid_next, in a Base UI Popover (placement, collision, dismissal). The
// one satisfaction function is the server's: this list shows what it answers, in its
// order, and nothing is filtered here beyond the search.
import { Popover } from '@base-ui/react/popover'
import { useQuery } from '@tanstack/react-query'
import { Command } from 'cmdk'
import { useReactFlow } from '@xyflow/react'
import { Fragment, useState } from 'react'
import { create } from 'zustand'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import type { CatalogEntry } from '@/lib/program/contracts'
import { loadCatalog, programKeys, validNext } from '@/lib/program/api'
import {
  capabilityNodeToCatalogEntry,
  fetchCapabilityGraphPalette,
  type CapabilityGraphNode,
} from '@/lib/program/capability-graph'
import { insertNode, useProgramDoc, wireEnds } from '@/lib/program/store'
import type { Placement } from '@/lib/program/store'
import { formatDisplayLabel } from '@/lib/program/parameters'
import { describeError } from '@/lib/theorem/client'
import { describeMismatch, refuseAt } from './connection-toast'

type Anchor = { x: number; y: number }

/**
 * Theorem's answer for a place on the canvas; the wire's button and this list share it.
 * The key holds the whole ports Theorem is asked about, columns and contracts included,
 * so two wires of one shape with different columns get answers of their own.
 */
export const placementsKey = (at: Placement) =>
  [...programKeys.catalog(), at.from?.port, at.to?.port] as const

export const placementsOn = (at: Placement): Promise<Array<CatalogEntry>> =>
  validNext({
    inputs: at.to ? [at.to.port] : [],
    outputs: at.from ? [at.from.port] : [],
  })

const bySection = (entries: Array<CatalogEntry>) => {
  const sections = new Map<string, Array<CatalogEntry>>()
  for (const entry of entries) {
    sections.set(entry.group, [...(sections.get(entry.group) ?? []), entry])
  }
  return [...sections]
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

export function Palette() {
  const { anchor, screen, boundary, close } = usePalette()
  const flow = useReactFlow()
  const scoped = Boolean(boundary.from || boundary.to)
  const entries = useQuery({
    enabled: Boolean(anchor),
    queryKey: placementsKey(boundary),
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
  if (!anchor) {
    if (search) setSearch('')
    if (nonExecNotice) setNonExecNotice(null)
    return null
  }
  const at = screen ?? flow.flowToScreenPosition(anchor)

  // Merge registry-derived executable operators & published compositions from
  // `/api/spaces/v1/capability-graph` ahead of legacy catalog rows (zero duplicates).
  const mergedEntries: Array<CatalogEntry> = (() => {
    const base = entries.data ?? []
    if (scoped || !capabilityGraph.data) return base
    const byId = new Map<string, CatalogEntry>()
    for (const capNode of capabilityGraph.data.nodes) {
      const converted = capabilityNodeToCatalogEntry(capNode)
      if (converted) byId.set(converted.id, converted)
    }
    for (const entry of base) {
      if (!byId.has(entry.id)) byId.set(entry.id, entry)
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
  const item = (entry: CatalogEntry) => (
    <Command.Item
      key={entry.id}
      value={`${entry.class_name ?? entry.id} ${entry.group}`}
      className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm data-[selected=true]:bg-hover"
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
      <span className="min-w-0 flex-1 truncate">
        {entry.class_name ?? formatDisplayLabel(entry.id)}
      </span>
      <span className="shrink-0 text-xs text-ink-muted">
        {formatDisplayLabel(entry.group)}
      </span>
    </Command.Item>
  )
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
          side="bottom"
          align="start"
          collisionPadding={8}
        >
          <Popover.Popup className="w-80 overflow-hidden rounded-lg border border-separator bg-raised text-ink shadow-lg">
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
            <Command label="Add a block" loop>
              <Command.Input
                autoFocus
                placeholder="Add a block"
                value={search}
                onValueChange={setSearch}
                className="h-9 w-full border-b border-separator bg-transparent px-3 text-sm outline-none"
              />
              <Command.List className="max-h-72 overflow-y-auto p-1">
                {entries.isPending && (
                  <Command.Loading className="px-2 py-1.5 text-xs text-ink-muted">
                    Asking Theorem
                  </Command.Loading>
                )}
                {entries.isError && mergedEntries.length === 0 && (
                  <p
                    role="alert"
                    className="px-2 py-1.5 text-xs text-destructive"
                  >
                    {describeError(entries.error)}
                  </p>
                )}
                {!entries.isPending && (
                  <Command.Empty className="px-2 py-1.5 text-xs text-ink-muted">
                    No block fits here
                  </Command.Empty>
                )}
                {nonExecNotice ? (
                  <p
                    role="status"
                    className="mx-1 mb-1 rounded bg-amber-500/12 px-2 py-1 text-[11px] text-ink"
                  >
                    {nonExecNotice}
                  </p>
                ) : null}
                {/* Searching ranks across sections, so the best match comes first. */}
                {scoped || search
                  ? mergedEntries.map(item)
                  : bySection(mergedEntries).map(([group, members]) => (
                      <Command.Group
                        key={group}
                        heading={formatDisplayLabel(group)}
                        className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:font-sans [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-faint"
                      >
                        {members.map(item)}
                      </Command.Group>
                    ))}
                {!scoped && nonExecutingNodes.length > 0 ? (
                  <Command.Group
                    heading="Reference only (non-executing)"
                    className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:font-sans [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-faint"
                  >
                    {nonExecutingNodes.slice(0, 12).map((capNode) => (
                      <Command.Item
                        key={capNode.id}
                        value={`${capNode.title} ${capNode.id} ${capNode.role}`}
                        className="flex cursor-not-allowed items-center gap-2 rounded-md px-2 py-1.5 text-xs text-ink-muted opacity-75 data-[selected=true]:bg-hover"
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
                          {capNode.availability === 'authorable_only'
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
