// SOURCING: the class's own `theorem.notes` extension (lib/objects/classes notesExtension) for the setting, and the platform's disclosure pattern (a button with aria-expanded) for the page control; the properties themselves are still drawn by the record page. NP-PROP-04
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { FieldSpec, ObjectType } from '@/components/records/contract'
import { Icon } from '@/components/icons'
import { notesExtension } from '@/lib/objects/classes'
import { isEmpty } from './query'
import { cn } from '@/lib/utils'

/**
 * The properties a class shows on its pages: the ones its editor hides never
 * show, and with "hide when empty" the empty ones wait behind `expanded`.
 */
export function pageProperties(
  type: Pick<ObjectType, 'extensions'>,
  fields: readonly FieldSpec[],
  values: Record<string, unknown>,
  expanded: boolean,
) {
  const { hideEmpty, hiddenFields } = notesExtension(type)
  const open = fields.filter((f) => !hiddenFields?.includes(f.key))
  if (!hideEmpty) return { shown: open, held: 0 }
  const filled = open.filter((f) => !isEmpty(values[f.key]))
  return {
    shown: expanded ? open : filled,
    held: open.length - filled.length,
  }
}

/**
 * The properties of a page under a control that folds them away, and, when a
 * class hides its empty ones, one that brings them back to be filled in.
 */
export function PropertiesSection({
  type,
  fields,
  values,
  startCollapsed = false,
  children,
}: {
  /** Opens with the properties folded away (a card's). */
  startCollapsed?: boolean
  type: Pick<ObjectType, 'extensions'>
  fields: readonly FieldSpec[]
  values: Record<string, unknown>
  children: (shown: readonly FieldSpec[]) => ReactNode
}) {
  const [collapsed, setCollapsed] = useState(startCollapsed)
  const [expanded, setExpanded] = useState(false)
  const { shown, held } = pageProperties(type, fields, values, expanded)
  if (!fields.length) return null
  return (
    <section aria-label="Properties" className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Show properties' : 'Hide properties'}
          onClick={() => setCollapsed((c) => !c)}
          className="flex size-6 items-center justify-center rounded-md text-ink-faint outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon.ChevronDown
            aria-hidden
            className={cn(
              'size-4 transition-transform',
              collapsed && '-rotate-90',
            )}
          />
        </button>
        {!collapsed && held > 0 && (
          <button
            type="button"
            aria-pressed={expanded}
            onClick={() => setExpanded((e) => !e)}
            className="rounded-md px-1.5 py-0.5 text-xs text-ink-muted outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            {expanded ? 'Hide empty' : `${held} empty`}
          </button>
        )}
      </div>
      {!collapsed && children(shown)}
    </section>
  )
}
