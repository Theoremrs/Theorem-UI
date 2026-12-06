// SOURCING: coss Input and ui Button, the preset colours in canvas-colors, and the frame Op in lib/theorem/canvas-ops; the same controls as EdgeEditor, for the selected frame's JSON Canvas 1.0 color, background and backgroundStyle. The frame list after Obsidian's canvas groups and Capacities' whiteboard frames, jumping with xyflow's fitBounds.
import { useState } from 'react'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import type { Theorem } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'
import { PRESET_COLORS, colorOf } from './canvas-colors'

const FILLS = [
  ['cover', 'Cover'],
  ['ratio', 'Fit'],
  ['repeat', 'Tile'],
] as const satisfies readonly [Theorem.SpaceGroup.BackgroundStyle, string][]

/** Recolours the selected frame and sets the image behind its cards. */
export function FrameEditor({
  group,
  onChange,
}: {
  group: Theorem.SpaceGroup
  onChange: (next: Theorem.SpaceGroup) => void
}) {
  const [background, setBackground] = useState(group.background ?? '')
  const [shown, setShown] = useState(group.background)
  if (shown !== group.background) {
    setShown(group.background)
    setBackground(group.background ?? '')
  }
  const fill = group.background_style ?? 'cover'
  return (
    <div
      role="group"
      aria-label="Frame"
      className="flex items-center gap-1.5 rounded-lg border border-separator bg-raised p-1.5"
    >
      {PRESET_COLORS.map((preset) => (
        <button
          key={preset.id}
          type="button"
          aria-label={preset.name}
          aria-pressed={group.color === preset.id}
          className="size-4 rounded-full border border-separator outline-none aria-pressed:ring-2 aria-pressed:ring-focus focus-visible:ring-2 focus-visible:ring-focus"
          style={{ background: preset.token }}
          onClick={() =>
            onChange({
              ...group,
              color: group.color === preset.id ? undefined : preset.id,
            })
          }
        />
      ))}
      <Input
        aria-label="Frame background"
        placeholder="Background image"
        className="w-44 [&_input]:text-xs"
        value={background}
        onChange={(event) => setBackground(event.target.value)}
        onBlur={() => {
          const next = background.trim() || undefined
          if (next !== group.background)
            onChange({ ...group, background: next })
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      {FILLS.map(([id, label]) => (
        <Button
          key={id}
          size="xs"
          variant={fill === id ? 'secondary' : 'ghost'}
          aria-pressed={fill === id}
          disabled={!group.background}
          onClick={() => onChange({ ...group, background_style: id })}
        >
          {label}
        </Button>
      ))}
    </div>
  )
}

/** The board's frames by name: choosing one brings it into view and selects it. */
export function FrameList({
  groups,
  selected,
  onJump,
}: {
  groups: readonly Theorem.SpaceGroup[]
  selected: ReadonlySet<string>
  onJump: (group: Theorem.SpaceGroup) => void
}) {
  return (
    <ul
      aria-label="Frames"
      className="flex max-h-80 w-44 flex-col gap-0.5 overflow-y-auto rounded-lg border border-separator bg-raised p-1.5"
    >
      {groups.map((group) => {
        const swatch = colorOf(group.color)
        return (
          <li key={group.id}>
            <button
              type="button"
              aria-current={selected.has(group.id) ? 'true' : undefined}
              onClick={() => onJump(group)}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1 text-start text-xs outline-hidden hover:bg-muted focus-visible:ring-2 focus-visible:ring-focus',
                selected.has(group.id) && 'bg-muted font-medium',
              )}
            >
              {swatch && (
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: swatch }}
                />
              )}
              <span className="truncate">{group.label || 'Group'}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
