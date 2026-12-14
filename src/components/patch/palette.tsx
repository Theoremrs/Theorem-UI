// SOURCING: React, lucide-react, and glass/menu-glass, so it wears the composer's glass as
// the composer's own menus do (raised panel, separator rules and hover rows otherwise). Built only from catalog data: every
// entry, group and label comes from an OperatorSpec. Opened with nothing typed it is a
// short list: what makes something new, then one line per group to open. Typing
// searches everything. A wire dropped on empty canvas narrows it to what could take
// that wire's output. A source that brings many groups (every tool the system has, for
// one) is a single line that opens to its groups, so the first thing seen stays short.
import { ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMenuGlass } from '@/components/glass/menu-glass'
import { couldTake } from '@/lib/patch/connect'
import { familyOfSpec } from '@/lib/patch/look'
import { heldField } from '@/lib/patch/role'
import { humanize } from '@/lib/patch/schema'
import type { OperatorSpec } from '@/lib/patch/types'
import { cn } from '@/lib/utils'

/** Family names people read. "patches" is the engine's family for saved canvases. */
export function familyLabel(family: string | undefined): string {
  if (!family) return 'Other'
  if (family === 'patches') return 'Your canvases'
  return humanize(family)
}

export type PaletteGroup = {
  /** Unique among groups: the source and the family. */
  key: string
  source: string
  family: string
  label: string
  operators: Array<OperatorSpec>
}

/** Every group of one source behind a single line. */
export type PaletteShelf = {
  source: string
  label: string
  count: number
  groups: Array<PaletteGroup>
}

// A source with more groups than this is shown as one line that opens to them.
const SHELF_AT = 4

/** Split groups into those listed outright and the sources big enough to shelve. Pure. */
export function paletteShelves(groups: ReadonlyArray<PaletteGroup>): {
  loose: Array<PaletteGroup>
  shelves: Array<PaletteShelf>
} {
  const bySource = new Map<string, Array<PaletteGroup>>()
  for (const group of groups)
    bySource.set(group.source, [...(bySource.get(group.source) ?? []), group])
  const loose: Array<PaletteGroup> = []
  const shelves: Array<PaletteShelf> = []
  for (const [source, held] of bySource) {
    if (source === '' || held.length <= SHELF_AT) loose.push(...held)
    else
      shelves.push({
        source,
        label: humanize(source),
        count: held.reduce((sum, group) => sum + group.operators.length, 0),
        groups: held,
      })
  }
  return {
    loose: loose.sort((a, b) => a.label.localeCompare(b.label)),
    shelves: shelves.sort((a, b) => a.label.localeCompare(b.label)),
  }
}

/** How well an operator answers a search: its name first, then what it says it does. */
function rank(spec: OperatorSpec, words: ReadonlyArray<string>): number {
  const title = spec.title.toLowerCase()
  const rest = [spec.summary ?? '', spec.family ?? '', spec.id]
    .join(' ')
    .toLowerCase()
  let score = 0
  for (const word of words) {
    if (title.startsWith(word)) score += 4
    else if (title.split(/\s+/).some((part) => part.startsWith(word)))
      score += 3
    else if (title.includes(word)) score += 2
    else if (rest.includes(word)) score += 1
    else return 0
  }
  return score
}

/** Group and narrow the catalog. Pure, for testing. */
export function paletteGroups(
  operators: ReadonlyArray<OperatorSpec>,
  query: string,
  takes?: ReadonlyArray<string>,
): Array<PaletteGroup> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const groups = new Map<string, PaletteGroup>()
  for (const spec of operators) {
    if (takes && !couldTake(spec, takes)) continue
    if (words.length > 0 && rank(spec, words) === 0) continue
    const family = spec.family ?? ''
    const source = spec.source ?? ''
    const key = `${source}/${family}`
    let group = groups.get(key)
    if (!group) {
      group = { key, source, family, label: familyLabel(family), operators: [] }
      groups.set(key, group)
    }
    group.operators.push(spec)
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label))
}

/** Everything that matches a search, best first. Pure, for testing. */
export function paletteMatches(
  operators: ReadonlyArray<OperatorSpec>,
  query: string,
  takes?: ReadonlyArray<string>,
): Array<OperatorSpec> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return operators
    .filter((spec) => !takes || couldTake(spec, takes))
    .map((spec, index) => ({ spec, index, score: rank(spec, words) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.spec)
}

const MAX_SUGGESTED = 8

/**
 * What to offer before anything is typed: an input (when starting from nothing), then
 * whatever makes something new. Read from each operator's spec, not from a list of names.
 */
export function paletteSuggested(
  operators: ReadonlyArray<OperatorSpec>,
  takes?: ReadonlyArray<string>,
): Array<OperatorSpec> {
  const fits = operators.filter((spec) => !takes || couldTake(spec, takes))
  const input = takes ? [] : fits.filter((spec) => heldField(spec)).slice(0, 1)
  const makers = fits.filter(
    (spec) => spec.effect === 'generates' && !input.includes(spec),
  )
  return [...input, ...makers].slice(0, MAX_SUGGESTED)
}

/** Something to start with that is not an operator: a node already holding a new thing. */
export type PaletteStart = { key: string; title: string; spec: OperatorSpec; onPick: () => void }

type Row =
  | { row: 'operator'; key: string; spec: OperatorSpec; aside?: string; start?: PaletteStart }
  | {
      row: 'group'
      key: string
      /** What opening or closing it toggles. */
      toggles: string
      label: string
      count: number
      open: boolean
      /** Inside a shelf. */
      nested?: boolean
    }

export function Palette({
  operators,
  at,
  takes,
  starts = [],
  onPick,
  onClose,
}: {
  operators: ReadonlyArray<OperatorSpec>
  /** Where to open, relative to the canvas. */
  at: { x: number; y: number }
  /** Kinds the new node should be able to take, when opened from a wire. */
  takes?: ReadonlyArray<string>
  /** Offered beside the operators when nothing narrows the list to a wire's output. */
  starts?: ReadonlyArray<PaletteStart>
  onPick: (spec: OperatorSpec) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const glass = useMenuGlass('composer')
  const searching = query.trim() !== ''

  const rows = useMemo<Array<Row>>(() => {
    const started: Array<Row> = (takes ? [] : starts)
      .filter((start) => !searching || start.title.toLowerCase().includes(query.trim().toLowerCase()))
      .map((start) => ({ row: 'operator', key: `start:${start.key}`, spec: start.spec, start }))
    if (searching)
      return [
        ...started,
        ...paletteMatches(operators, query, takes).map((spec): Row => ({
          row: 'operator',
          key: spec.id,
          spec,
          aside: familyLabel(spec.family),
        })),
      ]
    const suggested: Array<Row> = paletteSuggested(operators, takes).map((spec) => ({
      row: 'operator',
      key: `suggested:${spec.id}`,
      spec,
    }))
    // A new thing to hold goes after the empty input it is held in.
    const out = [...suggested.slice(0, 1), ...started, ...suggested.slice(1)]
    const pushGroup = (group: PaletteGroup, nested: boolean) => {
      const toggles = `group:${group.key}`
      const open = opened.has(toggles)
      out.push({
        row: 'group',
        key: toggles,
        toggles,
        label: group.label,
        count: group.operators.length,
        open,
        nested,
      })
      if (open)
        for (const spec of group.operators)
          out.push({ row: 'operator', key: `${group.key}:${spec.id}`, spec })
    }
    const { loose, shelves } = paletteShelves(paletteGroups(operators, '', takes))
    for (const group of loose) pushGroup(group, false)
    for (const shelf of shelves) {
      const toggles = `shelf:${shelf.source}`
      const open = opened.has(toggles)
      out.push({
        row: 'group',
        key: toggles,
        toggles,
        label: shelf.label,
        count: shelf.count,
        open,
      })
      if (open) for (const group of shelf.groups) pushGroup(group, true)
    }
    return out
  }, [operators, query, searching, takes, opened, starts])

  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const toggle = (key: string) =>
    setOpened((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const pick = (row: Extract<Row, { row: 'operator' }>) =>
    row.start ? row.start.onPick() : onPick(row.spec)
  const choose = (row: Row | undefined) => {
    if (!row) return
    if (row.row === 'operator') pick(row)
    else toggle(row.toggles)
  }

  return (
    <div
      role="dialog"
      aria-label="Add a node"
      data-slot="patch-palette"
      ref={glass.attach}
      className={cn(
        'nodrag nowheel absolute z-50 w-72 overflow-hidden rounded-[2px] border border-separator bg-raised text-ink shadow-xl',
        glass.className,
      )}
      style={{ left: at.x, top: at.y }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        } else if (event.key === 'ArrowDown') {
          event.preventDefault()
          setActive((current) => Math.min(current + 1, rows.length - 1))
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          setActive((current) => Math.max(current - 1, 0))
        } else if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          choose(rows[active])
        }
      }}
    >
      <input
        ref={input}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setActive(0)
        }}
        onBlur={(event) => {
          if (!event.currentTarget.parentElement?.contains(event.relatedTarget))
            onClose()
        }}
        placeholder={takes ? 'What should happen to this?' : 'Add a node'}
        aria-label="Search nodes"
        className={cn(
          'h-8 w-full border-b border-separator px-2.5 text-xs outline-none placeholder:text-ink-faint',
          glass.className ? 'bg-transparent' : 'bg-sheet',
        )}
      />
      <div
        ref={list}
        role="listbox"
        aria-label="Nodes"
        className="max-h-80 overflow-y-auto p-1"
      >
        {rows.length === 0 && (
          <p className="px-2.5 py-2 text-xs text-ink-muted">Nothing matches</p>
        )}
        {rows.map((row, index) =>
          row.row === 'group' ? (
            <button
              key={row.key}
              type="button"
              role="option"
              aria-selected={index === active}
              aria-expanded={row.open}
              tabIndex={-1}
              onMouseEnter={() => setActive(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => toggle(row.toggles)}
              className={cn(
                'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-ink-muted',
                row.nested && 'ps-5',
                index === active && 'bg-hover text-ink',
              )}
            >
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  'size-3 shrink-0 transition-transform',
                  row.open && 'rotate-90',
                )}
              />
              <span className="min-w-0 flex-1 truncate font-medium">
                {row.label}
              </span>
              <span className="shrink-0 text-ink-faint tabular-nums">
                {row.count}
              </span>
            </button>
          ) : (
            <button
              key={row.key}
              type="button"
              role="option"
              aria-selected={index === active}
              tabIndex={-1}
              onMouseEnter={() => setActive(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(row)}
              className={cn(
                'flex w-full flex-col items-start gap-0.5 rounded-md px-2.5 py-1.5 text-left',
                index === active && 'bg-hover',
              )}
            >
              <span
                className="flex w-full items-baseline gap-2"
                data-family={familyOfSpec(row.spec)}
              >
                {/* The colour the node will wear, as TouchDesigner's own list shows. */}
                <span aria-hidden="true" className="td-swatch self-center" />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  {row.start?.title ?? row.spec.title}
                </span>
                {row.aside && (
                  <span className="shrink-0 text-[11px] text-ink-faint">
                    {row.aside}
                  </span>
                )}
              </span>
              {!row.start && row.spec.summary && (
                <span className="line-clamp-1 ps-[15px] text-[11px] text-ink-muted">
                  {row.spec.summary}
                </span>
              )}
            </button>
          ),
        )}
      </div>
    </div>
  )
}
