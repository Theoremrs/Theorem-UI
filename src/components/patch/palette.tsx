// SOURCING: none beyond React; styled like the earlier canvas palette (raised panel,
// separator rules, hover rows). Built only from catalog data: every entry, group and
// label comes from an OperatorSpec. A wire dropped on empty canvas narrows it to what
// could take that wire's output.
import { useEffect, useMemo, useRef, useState } from 'react'
import { couldTake } from '@/lib/patch/connect'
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
  family: string
  label: string
  operators: Array<OperatorSpec>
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
    const haystack = [
      spec.title,
      spec.summary ?? '',
      spec.family ?? '',
      spec.id,
    ]
      .join(' ')
      .toLowerCase()
    if (!words.every((word) => haystack.includes(word))) continue
    const family = spec.family ?? ''
    let group = groups.get(family)
    if (!group) {
      group = { family, label: familyLabel(family), operators: [] }
      groups.set(family, group)
    }
    group.operators.push(spec)
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label))
}

export function Palette({
  operators,
  at,
  takes,
  onPick,
  onClose,
}: {
  operators: ReadonlyArray<OperatorSpec>
  /** Where to open, relative to the canvas. */
  at: { x: number; y: number }
  /** Kinds the new node should be able to take, when opened from a wire. */
  takes?: ReadonlyArray<string>
  onPick: (spec: OperatorSpec) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const groups = useMemo(
    () => paletteGroups(operators, query, takes),
    [operators, query, takes],
  )
  const flat = useMemo(
    () => groups.flatMap((group) => group.operators),
    [groups],
  )

  useEffect(() => {
    input.current?.focus()
  }, [])
  return (
    <div
      role="dialog"
      aria-label="Add a node"
      data-slot="patch-palette"
      className="nodrag nowheel absolute z-50 w-72 overflow-hidden rounded-xl border border-separator bg-raised/95 text-ink shadow-xl backdrop-blur-md"
      style={{ left: at.x, top: at.y }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        } else if (event.key === 'ArrowDown') {
          event.preventDefault()
          setActive((current) => Math.min(current + 1, flat.length - 1))
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          setActive((current) => Math.max(current - 1, 0))
        } else if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          const picked = flat[active]
          if (picked) onPick(picked)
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
        placeholder={takes ? 'Add a node that takes this' : 'Add a node'}
        aria-label="Search nodes"
        className="h-9 w-full border-b border-separator bg-transparent px-3 text-sm outline-none placeholder:text-ink-faint"
      />
      <div
        role="listbox"
        aria-label="Nodes"
        className="max-h-80 overflow-y-auto p-1"
      >
        {flat.length === 0 && (
          <p className="px-2.5 py-2 text-xs text-ink-muted">Nothing matches</p>
        )}
        {groups.map((group) => (
          <div key={group.family} role="group" aria-label={group.label}>
            <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-ink-faint">
              {group.label}
            </div>
            {group.operators.map((spec) => {
              const mine = flat.indexOf(spec)
              return (
                <button
                  key={spec.id}
                  type="button"
                  role="option"
                  aria-selected={mine === active}
                  tabIndex={-1}
                  onMouseEnter={() => setActive(mine)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onPick(spec)}
                  className={cn(
                    'flex w-full flex-col items-start gap-0.5 rounded-md px-2.5 py-1.5 text-left',
                    mine === active && 'bg-hover',
                  )}
                >
                  <span className="text-sm font-medium">{spec.title}</span>
                  {spec.summary && (
                    <span className="line-clamp-1 text-[11px] text-ink-muted">
                      {spec.summary}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
