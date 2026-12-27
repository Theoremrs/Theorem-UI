// SOURCING: coss ui Command (Base UI Autocomplete inline), ScrollArea, Badge, and
// glass/menu-glass. Capability-driven creation palette over the live operator catalog
// (built-ins + ~378 native tools + published sub-canvases). Suggests relevant creative &
// analytical actions across all effects when pulling a wire, groups capabilities into
// clear domain categories without nested shelves, and supports instant search across all
// operations.
import { useMemo, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import {
  Command,
  CommandCollection,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/coss/command'
import { ScrollArea } from '@/components/coss/scroll-area'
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

export type PaletteCategory =
  | 'Media & images'
  | '3D & spatial'
  | 'Language & analysis'
  | 'Documents & artifacts'
  | 'Search & web'
  | 'Code & data'
  | 'Flow & blocks'
  | 'Your canvases'

const CATEGORY_ORDER: ReadonlyArray<PaletteCategory> = [
  'Media & images',
  '3D & spatial',
  'Language & analysis',
  'Documents & artifacts',
  'Search & web',
  'Code & data',
  'Flow & blocks',
  'Your canvases',
]

/** Map any built-in or capability-registry OperatorSpec into one scannable domain category. */
export function paletteCategory(spec: OperatorSpec): PaletteCategory {
  const family = (spec.family ?? '').toLowerCase()
  const text = `${spec.id} ${spec.title} ${spec.summary ?? ''} ${family}`.toLowerCase()
  if (family === 'patches' || spec.id.startsWith('patch:')) return 'Your canvases'
  if (
    family === 'spatial' ||
    family === 'cad' ||
    family === '3d' ||
    /\b(3d|spatial|depth|reconstruct|mesh|gltf|stl|cad|rig|scene|inquiry|investigat|motif|atlas|chisel|splat|rerun)\b/.test(
      text,
    )
  ) {
    return '3D & spatial'
  }
  if (
    family === 'media' ||
    family === 'make' ||
    family === 'image' ||
    family === 'video' ||
    family === 'audio' ||
    /\b(image|photo|picture|video|audio|animate|background|crop|compare|upscale|mask|render)\b/.test(
      text,
    )
  ) {
    return 'Media & images'
  }
  if (
    family === 'language' ||
    family === 'chat' ||
    family === 'text' ||
    spec.id === 'generate.text' ||
    /\b(describe|summarize|analyze|translate|write|llm|language|vision|caption)\b/.test(
      text,
    )
  ) {
    return 'Language & analysis'
  }
  if (
    family === 'documents' ||
    family === 'artifacts' ||
    family === 'notes' ||
    /\b(artifact|document|note|markdown|slide|deck|pdf|report|compose_mixed)\b/.test(
      text,
    )
  ) {
    return 'Documents & artifacts'
  }
  if (
    family === 'search' ||
    family === 'web' ||
    /\b(search|web|fetch|browse|crawl|url|http|lookup)\b/.test(text)
  ) {
    return 'Search & web'
  }
  if (
    family === 'code' ||
    family === 'data' ||
    family === 'records' ||
    /\b(json|sql|csv|table|record|script|code|python|query|schema|database|git)\b/.test(
      text,
    )
  ) {
    return 'Code & data'
  }
  return 'Flow & blocks'
}

export type PaletteGroup = {
  /** Unique among groups: the domain category key. */
  key: string
  source: string
  family: string
  label: string
  operators: Array<OperatorSpec>
}

/** Kept for API compatibility; categories are listed directly without nested shelves. */
export type PaletteShelf = {
  source: string
  label: string
  count: number
  groups: Array<PaletteGroup>
}

export function paletteShelves(groups: ReadonlyArray<PaletteGroup>): {
  loose: Array<PaletteGroup>
  shelves: Array<PaletteShelf>
} {
  return {
    loose: [...groups].sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a.label as PaletteCategory)
      const ib = CATEGORY_ORDER.indexOf(b.label as PaletteCategory)
      if (ia >= 0 && ib >= 0) return ia - ib
      if (ia >= 0) return -1
      if (ib >= 0) return 1
      return a.label.localeCompare(b.label)
    }),
    shelves: [],
  }
}

/** How well an operator answers a search: its name first, then what it says it does. */
function rank(spec: OperatorSpec, words: ReadonlyArray<string>): number {
  const title = spec.title.toLowerCase()
  const rest = [
    spec.summary ?? '',
    spec.family ?? '',
    spec.id,
    paletteCategory(spec),
  ]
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

/** Group and narrow the catalog by domain category. Pure, for testing. */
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
    const category = paletteCategory(spec)
    const key = category
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        source: spec.source ?? '',
        family: category,
        label: category,
        operators: [],
      }
      groups.set(key, group)
    }
    group.operators.push(spec)
  }
  return paletteShelves([...groups.values()]).loose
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

const MAX_SUGGESTED = 10

function imageSuggestionScore(spec: OperatorSpec): number {
  const id = spec.id.toLowerCase()
  const text = `${id} ${spec.title} ${spec.summary ?? ''}`.toLowerCase()
  if (id === 'edit.image' || spec.hints?.model_capability === 'image_edit')
    return 100
  if (id === 'generate.text' || id === 'tool:inspect_media_asset') return 92
  if (id === 'compare') return 88
  if (id === 'generate.image' || spec.hints?.model_capability === 'image_generate')
    return 84
  if (/\b(remove.?background|matting|cutout|segment)\b/.test(text)) return 80
  if (/\b(depth|normal|canny|pose|edge)\b/.test(text)) return 76
  if (/\b(observe_spatial|reconstruct|3d|mesh|spatial)\b/.test(text)) return 74
  if (/\b(animate|video|motion)\b/.test(text)) return 72
  if (/\b(crop|resize|transform|filter|upscale|artifact)\b/.test(text))
    return 68
  if (spec.inputs.some((p) => p.kinds.some((k) => k.startsWith('image/'))))
    return 60
  if (spec.effect === 'generates') return 40
  return 0
}

/**
 * Contextual block suggestions read dynamically from the live operator catalog
 * across ALL effects (pure, reads, generates, acts) — never hardcoding missing ops.
 */
export function paletteSuggested(
  operators: ReadonlyArray<OperatorSpec>,
  takes?: ReadonlyArray<string>,
): Array<OperatorSpec> {
  const fits = operators.filter((spec) => !takes || couldTake(spec, takes))
  const isImageContext = Boolean(
    takes?.some((kind) => kind.toLowerCase().startsWith('image/')),
  )

  if (isImageContext) {
    return fits
      .filter((spec) => !heldField(spec))
      .map((spec, index) => ({
        spec,
        index,
        score: imageSuggestionScore(spec),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, MAX_SUGGESTED)
      .map((entry) => entry.spec)
  }

  if (takes && takes.length > 0) {
    return fits
      .filter((spec) => !heldField(spec))
      .map((spec, index) => {
        const specific = spec.inputs.some((p) =>
          p.kinds.some((k) => k !== '*' && k !== '*/*'),
        )
        const score =
          (specific ? 50 : 10) +
          (spec.effect === 'generates' ? 30 : spec.id === 'compare' ? 25 : 15)
        return { spec, index, score }
      })
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, MAX_SUGGESTED)
      .map((entry) => entry.spec)
  }

  const input = fits.filter((spec) => heldField(spec)).slice(0, 1)
  const priorityIds = [
    'edit.image',
    'generate.image',
    'generate.text',
    'compare',
  ]
  const prioritized = priorityIds
    .map((id) => fits.find((spec) => spec.id === id))
    .filter((spec): spec is OperatorSpec => Boolean(spec))
  const rest = fits.filter(
    (spec) =>
      !input.includes(spec) &&
      !prioritized.includes(spec) &&
      (spec.effect === 'generates' || spec.family === 'media'),
  )
  return [...input, ...prioritized, ...rest].slice(0, MAX_SUGGESTED)
}

/** Something to start with that is not an operator: a block already holding a new thing. */
export type PaletteStart = {
  key: string
  title: string
  spec: OperatorSpec
  onPick: () => void
}

type PaletteEntry = {
  id: string
  label: string
  summary?: string
  aside?: string
  spec: OperatorSpec
  start?: PaletteStart
}

type CommandGroupEntry = {
  label: string
  items: Array<PaletteEntry>
}

function entryForSpec(
  spec: OperatorSpec,
  prefix: string,
  aside?: string,
): PaletteEntry {
  const isInput = Boolean(heldField(spec))
  return {
    id: `${prefix}:${spec.id}`,
    label: isInput ? 'Add media or text' : spec.title,
    summary: spec.summary,
    aside,
    spec,
  }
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
  /** Kinds the new block should be able to take, when opened from a wire. */
  takes?: ReadonlyArray<string>
  /** Offered beside the operators when nothing narrows the list to a wire's output. */
  starts?: ReadonlyArray<PaletteStart>
  onPick: (spec: OperatorSpec) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''

  const groups = useMemo<Array<CommandGroupEntry>>(() => {
    const startItems: Array<PaletteEntry> = (takes ? [] : starts)
      .filter(
        (start) =>
          !searching ||
          start.title.toLowerCase().includes(query.trim().toLowerCase()),
      )
      .map((start) => ({
        id: `start:${start.key}`,
        label: start.title,
        summary: start.spec.summary,
        spec: start.spec,
        start,
      }))

    if (searching) {
      const matched = paletteMatches(operators, query, takes).map((spec) =>
        entryForSpec(spec, 'match', paletteCategory(spec)),
      )
      const items = [...startItems, ...matched]
      return items.length > 0 ? [{ label: 'Matches', items }] : []
    }

    const out: Array<CommandGroupEntry> = []
    const suggestedSpecs = paletteSuggested(operators, takes)
    const suggestedItems = [
      ...suggestedSpecs.slice(0, 1).map((s) => entryForSpec(s, 'suggested')),
      ...startItems,
      ...suggestedSpecs.slice(1).map((s) => entryForSpec(s, 'suggested')),
    ]
    if (suggestedItems.length > 0) {
      out.push({
        label: takes?.some((k) => k.startsWith('image/'))
          ? 'Suggested for image'
          : takes
            ? 'Suggested next'
            : 'Suggested',
        items: suggestedItems,
      })
    }

    const suggestedIds = new Set(suggestedSpecs.map((s) => s.id))
    const categorized = paletteGroups(operators, '', takes)
    for (const group of categorized) {
      const items = group.operators
        .filter((spec) => !suggestedIds.has(spec.id))
        .map((spec) => entryForSpec(spec, group.key))
      if (items.length > 0) {
        out.push({ label: group.label, items })
      }
    }
    return out
  }, [operators, query, searching, takes, starts])

  const pickEntry = (entry: PaletteEntry) => {
    if (entry.start) entry.start.onPick()
    else onPick(entry.spec)
  }

  return (
    <div
      role="dialog"
      aria-label="Add a block"
      data-slot="patch-palette"
      className={cn(
        'nodrag nowheel td-chrome absolute z-50 w-80 overflow-hidden rounded-xl border border-separator bg-popover text-popover-foreground shadow-xl',
      )}
      style={{ left: at.x, top: at.y }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <Command
        items={groups}
        value={query}
        onValueChange={setQuery}
        filter={null}
        itemToStringValue={(raw) => {
          const entry = raw as PaletteEntry
          return `${entry.label} ${entry.spec.id} ${entry.summary ?? ''}`
        }}
      >
        <div className="border-b border-separator">
          <CommandInput
            aria-label="Search blocks"
            placeholder={
              takes
                ? 'What should happen to this?'
                : 'Search blocks and tools…'
            }
          />
        </div>
        <ScrollArea className="max-h-80">
          <CommandEmpty className="px-3 py-4 text-xs text-ink-muted">
            No matching blocks found.
          </CommandEmpty>
          <CommandList>
            {(group: CommandGroupEntry) => (
              <CommandGroup key={group.label} items={group.items}>
                <CommandGroupLabel className="flex items-center justify-between px-2 pt-2 pb-1 text-[11px] font-medium text-ink-muted">
                  <span>{group.label}</span>
                  <Badge size="sm" variant="secondary" className="text-[10px]">
                    {group.items.length}
                  </Badge>
                </CommandGroupLabel>
                <CommandCollection>
                  {(entry: PaletteEntry) => (
                    <CommandItem
                      key={entry.id}
                      value={entry}
                      onClick={() => pickEntry(entry)}
                      className="flex flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left"
                    >
                      <span
                        className="flex w-full items-center gap-2"
                        data-family={familyOfSpec(entry.spec)}
                      >
                        <span
                          aria-hidden="true"
                          className="td-swatch shrink-0"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
                          {entry.label}
                        </span>
                        {entry.aside && (
                          <span className="shrink-0 text-[10px] text-ink-faint">
                            {entry.aside}
                          </span>
                        )}
                      </span>
                      {!entry.start && entry.summary && (
                        <span className="line-clamp-1 ps-[15px] text-[11px] text-ink-muted">
                          {entry.summary}
                        </span>
                      )}
                    </CommandItem>
                  )}
                </CommandCollection>
              </CommandGroup>
            )}
          </CommandList>
        </ScrollArea>
      </Command>
    </div>
  )
}
