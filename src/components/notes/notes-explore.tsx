// SOURCING: the Paper reference's Explore pane (docs/plans/notes-redesign/PAPER-REFERENCE-2026-11-28.md, artboard 03: a 3x3 grid of surfaces, then Related content). Every tile is a surface Notes already has: the Graph and Info tools (notes-tools' show), the one-hop graph read (lib/objects useObjectGraph with object-inspector's useLocalSeeds, connections' connectionsAt) for Backlinks, Objects inside and Related content, the canvas composer (canvas/composer-state, noteSource, canvas-agent's recordSourceOf) for Ask Theorem, Evidence and Find more, the command palette for Search, page-style's margin for Marginalia, and Info's History tab (useInspectorTab). lucide-react for the tile glyphs, as the context menu's defaults use.
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownLeft,
  Boxes,
  ChevronRight,
  History,
  Layers,
  MessageSquareText,
  ScanSearch,
  Search,
  Sparkles,
  Waypoints,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { MouseEvent } from 'react'
import { useComposer, noteSource } from '@/components/canvas/composer-state'
import { ToneMark } from '@/components/objects/class-icon'
import { useOpenObject } from '@/components/objects/object-actions'
import {
  useInspectorTab,
  useLoadedMarkdown,
  useLocalSeeds,
} from '@/components/objects/object-inspector'
import { useCommandPalette } from '@/components/shell/command-palette'
import { useCollections } from '@/lib/objects/collections'
import { connectionsAt } from '@/lib/objects/connections'
import { useObjectEntry, useObjectGraph } from '@/lib/objects/graph'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
import { recordSourceOf } from '@/lib/theorem/canvas-agent'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { describeError } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'
import { useClosedTools } from './notes-tools'
import type { ToolSubject } from './notes-tools'
import { usePageStyle, usePageStyles } from './page-style'

export type ListKind = 'related' | 'backlinks' | 'inside'

/** One object and its one-hop graph, as Info's Connections reads them. */
export function useLocalGraph(key: string) {
  const { registry } = useClassRegistry()
  const collections = useCollections(registry)
  const markdown = useLoadedMarkdown()
  const one = useObjectEntry(registry, key)
  const seeds = useLocalSeeds(one.entry, collections, registry)
  const graph = useObjectGraph({
    registry,
    seeds,
    depth: 1,
    collections: collections.collections,
    markdown,
    local: true,
  })
  return { one, graph }
}

/** The objects one hop from `key`: what links to it, what it holds, or both. */
export function connectedEntries(
  graph: Pick<ReturnType<typeof useObjectGraph>, 'entries' | 'connections'>,
  key: string,
  list: ListKind,
  /** Leave out where things came from (a run, a promotion), keeping what they are about. */
  concepts = false,
) {
  const byRef = new Map(graph.entries.map((e) => [e.ref, e]))
  const { incoming, outgoing } = connectionsAt(
    concepts
      ? graph.connections.filter((c) => c.kind !== 'provenance')
      : graph.connections,
    key,
  )
  const refs =
    list === 'backlinks'
      ? incoming.map((c) => c.from)
      : list === 'inside'
        ? outgoing.map((c) => c.to)
        : [...outgoing.map((c) => c.to), ...incoming.map((c) => c.from)]
  return [...new Set(refs)]
    .filter((ref) => ref !== key)
    .map((ref) => byRef.get(ref))
    .filter((e): e is ObjectEntry => !!e)
}

const LIST_LABEL: Record<ListKind, string> = {
  related: 'Related content',
  backlinks: 'Backlinks',
  inside: 'Objects inside',
}

/** Where a request from a tile opens the composer: under the tile. */
const anchorOf = (event: MouseEvent<HTMLElement>) => {
  const rect = event.currentTarget.getBoundingClientRect()
  return { x: rect.left, y: rect.bottom + 6 }
}

/** The surfaces around the document in focus, and what it is connected to. */
export function NotesExplore({ subject }: { subject: ToolSubject }) {
  const client = useQueryClient()
  const open = useOpenObject()
  const { one, graph } = useLocalGraph(subject.key)
  const [list, setList] = useState<ListKind>('related')
  const page = subject.kind === 'note' && subject.documentKind !== undefined
  const style = usePageStyle(subject.key)
  const setStyle = usePageStyles((s) => s.set)

  const rows = useMemo(
    // Related content is what it is about; Info's Connections keeps where it came from.
    () => connectedEntries(graph, subject.key, list, list === 'related'),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the graph's parts, not its object
    [graph.entries, graph.connections, subject.key, list],
  )

  /** Opens the composer on this document or record alone. */
  const ask = (event: MouseEvent<HTMLElement>, start?: string) => {
    const note =
      subject.kind === 'note'
        ? client.getQueryData<Note>(noteKey(subject.key))
        : undefined
    useComposer.getState().open({
      anchor: anchorOf(event),
      sources: note ? [noteSource(note, undefined, undefined)] : [],
      records: one.entry ? recordSourceOf(one.entry) : [],
      start,
      place: false,
    })
  }

  const tiles: Array<{
    id: string
    label: string
    icon: LucideIcon
    agent?: boolean
    pressed?: boolean
    disabled?: boolean
    run: (event: MouseEvent<HTMLElement>) => void
  }> = [
    {
      id: 'graph',
      label: 'Graph',
      icon: Waypoints,
      run: () => useClosedTools.getState().show('graph'),
    },
    {
      id: 'backlinks',
      label: 'Backlinks',
      icon: ArrowDownLeft,
      pressed: list === 'backlinks',
      run: () => setList(list === 'backlinks' ? 'related' : 'backlinks'),
    },
    {
      id: 'inside',
      label: 'Objects inside',
      icon: Boxes,
      pressed: list === 'inside',
      run: () => setList(list === 'inside' ? 'related' : 'inside'),
    },
    {
      id: 'related',
      label: 'Related content',
      icon: Layers,
      pressed: list === 'related',
      run: () => setList('related'),
    },
    {
      id: 'ask',
      label: 'Ask Theorem',
      icon: Sparkles,
      agent: true,
      disabled: !one.entry,
      run: (event) => ask(event),
    },
    {
      id: 'search',
      label: 'Search',
      icon: Search,
      run: () => useCommandPalette.getState().setOpen(true),
    },
    {
      id: 'marginalia',
      label: 'Marginalia',
      icon: MessageSquareText,
      pressed: page && style.margin,
      disabled: !page,
      run: () => setStyle(subject.key, { margin: !style.margin }),
    },
    {
      id: 'evidence',
      label: 'Evidence',
      icon: ScanSearch,
      disabled: !one.entry,
      run: (event) => ask(event, 'evidence'),
    },
    {
      id: 'history',
      label: 'History',
      icon: History,
      run: () => {
        useInspectorTab.getState().setTab('history')
        useClosedTools.getState().show('info')
      },
    },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-6 pt-16 pb-6 font-(family-name:--font-notes-body)">
      <div className="flex flex-col gap-1">
        <h2 className="font-(family-name:--font-notes-display) text-[22px] leading-7 font-bold text-(--notes-ink)">
          Explore
        </h2>
        <p className="text-[13px] leading-4 text-(--notes-muted)">
          In the context of your current document
        </p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {tiles.map((tile) => (
          <button
            key={tile.id}
            type="button"
            data-tile={tile.id}
            aria-pressed={tile.pressed}
            disabled={tile.disabled}
            onClick={tile.run}
            className={cn(
              'flex h-[86px] flex-col items-start justify-between rounded-[7px] bg-(--notes-tile) px-2.5 py-3.5 text-start outline-hidden',
              'transition-colors hover:bg-(--notes-row) focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-45',
              tile.pressed && 'ring-1 ring-(--notes-edge) ring-inset',
            )}
          >
            <tile.icon
              aria-hidden="true"
              strokeWidth={1.5}
              className={cn(
                'size-5',
                tile.agent ? 'text-(--notes-agent)' : 'text-(--notes-muted)',
              )}
            />
            <span className="font-(family-name:--font-notes-display) text-xs leading-4 font-semibold text-(--notes-body)">
              {tile.label}
            </span>
          </button>
        ))}
      </div>
      <section aria-label={LIST_LABEL[list]} className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between pt-5 pb-1.5">
          <h3 className="font-(family-name:--font-notes-display) text-sm leading-[18px] font-bold text-(--notes-body)">
            {LIST_LABEL[list]}
          </h3>
          <button
            type="button"
            disabled={!one.entry}
            onClick={(event) => ask(event, 'connections')}
            className="rounded text-xs leading-4 text-(--notes-agent) outline-hidden hover:underline focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-45"
          >
            Find more
          </button>
        </div>
        {graph.error != null ? (
          <p role="alert" className="truncate text-xs text-error-ink">
            {describeError(graph.error)}
          </p>
        ) : graph.isPending && !rows.length ? (
          <p role="status" className="text-xs text-(--notes-muted)">
            Loading…
          </p>
        ) : !rows.length ? (
          <p role="status" className="text-xs text-(--notes-muted)">
            {list === 'backlinks'
              ? 'Nothing links here yet.'
              : list === 'inside'
                ? 'Nothing inside yet.'
                : 'Nothing connected yet.'}
          </p>
        ) : (
          <ul className="flex flex-col">
            {rows.map((entry) => (
              <li key={entry.ref}>
                <button
                  type="button"
                  data-object-ref={entry.ref}
                  onClick={(event) =>
                    open(entry, event.metaKey || event.ctrlKey)
                  }
                  className="flex h-[38px] w-full items-center gap-2.5 rounded-md px-1 text-start outline-hidden hover:bg-(--notes-row) focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <ToneMark cls={entry.cls} size="md" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-(family-name:--font-notes-display) text-[13px] leading-4 font-semibold text-(--notes-body)">
                      {entry.title}
                    </span>
                    <span className="truncate text-[11px] leading-[14px] text-(--notes-muted)">
                      {entry.cls.label}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-[15px] shrink-0 text-(--notes-muted)"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
