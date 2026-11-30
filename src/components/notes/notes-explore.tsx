// SOURCING: the Paper reference's Explore pane (docs/plans/notes-redesign/PAPER-REFERENCE-2026-11-28.md, artboard 03: a 3x3 grid of surfaces, then Related content). Every tile is a surface Notes already has: the Graph and Info tools (notes-tools' show), the one-hop graph read (lib/objects useObjectGraph with object-inspector's useLocalSeeds, connections' connectionsAt) for Backlinks, Objects inside and Related content, the canvas composer (canvas/composer-state, noteSource, canvas-agent's recordSourceOf) for Ask Theorem, Evidence and Find more, the command palette for Search, page-style's margin for Marginalia, and Info's History tab (useInspectorTab). lucide-react for the tile glyphs, as the context menu's defaults use.
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownLeft,
  Boxes,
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
import { describeError } from '@/lib/theorem/client'
import type { MouseEvent } from 'react'
import { useComposer, noteSource } from '@/components/canvas/composer-state'
import { useInspectorTab } from '@/components/objects/object-inspector'
import { useCommandPalette } from '@/components/shell/command-palette'
import { recordSourceOf } from '@/lib/theorem/canvas-agent'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { cn } from '@/lib/utils'
import {
  EntryRow,
  ListSection,
  MentionsList,
  OutgoingList,
  RelatedList,
} from './explore/link-lists'
import { BacklinksView } from './explore/link-panes'
import { connectedEntries, useLocalGraph } from './explore/local-graph'
import type { ListKind } from './explore/local-graph'
import { useClosedTools } from './notes-tools'
import type { ToolSubject } from './notes-tools'
import { usePageStyle, usePageStyles } from './page-style'

export { connectedEntries, useLocalGraph }
export type { ListKind }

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
  const { one, graph } = useLocalGraph(subject.key)
  const [list, setList] = useState<ListKind>('related')
  const page = subject.kind === 'note' && subject.documentKind !== undefined
  const style = usePageStyle(subject.key)
  const setStyle = usePageStyles((s) => s.set)

  const rows = useMemo(
    // What the document holds, leaving out where things came from.
    () => connectedEntries(graph, subject.key, 'inside', true),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the graph's parts, not its object
    [graph.entries, graph.connections, subject.key],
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
      <ListSection
        title={LIST_LABEL[list]}
        action={
          <button
            type="button"
            disabled={!one.entry}
            onClick={(event) => ask(event, 'connections')}
            className="rounded text-xs leading-4 text-(--notes-agent) outline-hidden hover:underline focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-45"
          >
            Find more
          </button>
        }
      >
        {list === 'backlinks' ? (
          <BacklinksView subject={subject} />
        ) : list === 'related' ? (
          <RelatedList subject={subject} />
        ) : graph.error != null ? (
          <p role="alert" className="truncate text-xs text-error-ink">
            {describeError(graph.error)}
          </p>
        ) : graph.isPending && !rows.length ? (
          <p role="status" className="text-xs text-(--notes-muted)">
            Loading…
          </p>
        ) : !rows.length ? (
          <p role="status" className="text-xs text-(--notes-muted)">
            Nothing inside yet.
          </p>
        ) : (
          <ul className="flex flex-col">
            {rows.map((entry) => (
              <EntryRow key={entry.ref} entry={entry} />
            ))}
          </ul>
        )}
      </ListSection>
      <ListSection title="Outgoing">
        <OutgoingList subject={subject} />
      </ListSection>
      <ListSection title="Unlinked mentions">
        <MentionsList subject={subject} />
      </ListSection>
    </div>
  )
}
