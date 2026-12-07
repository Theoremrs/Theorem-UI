// SOURCING: coss Input and ui Button, the preset colours in canvas-colors, the edge Ops in lib/theorem/canvas-ops. xyflow draws the edge, its label and its arrowheads; this is only the controls for the selected one.
import { useState } from 'react'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import type { Theorem } from '@/lib/theorem/client'
import { PRESET_COLORS } from './canvas-colors'

/** Restyles, labels and disconnects the selected edge. */
export function EdgeEditor({
  connection,
  onStyle,
  onLabel,
  onDisconnect,
}: {
  connection: Theorem.SpaceConnection
  onStyle: (next: Theorem.SpaceConnection) => void
  onLabel: (label: string) => void
  onDisconnect: () => void
}) {
  const [label, setLabel] = useState(connection.label ?? '')
  const [shown, setShown] = useState(connection.label)
  if (shown !== connection.label) {
    setShown(connection.label)
    setLabel(connection.label ?? '')
  }
  const startArrow = connection.from_end === 'arrow'
  // An edge without an end has the arrow at its target, as JSON Canvas does.
  const endArrow = connection.to_end !== 'none'
  return (
    <div
      role="group"
      aria-label="Edge"
      className="flex items-center gap-1.5 rounded-lg border border-separator bg-raised p-1.5"
    >
      <Input
        aria-label="Edge label"
        placeholder="Label"
        className="w-32 [&_input]:text-xs"
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        onBlur={() => {
          if (label !== (connection.label ?? '')) onLabel(label)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      {PRESET_COLORS.map((preset) => (
        <button
          key={preset.id}
          type="button"
          aria-label={preset.name}
          aria-pressed={connection.color === preset.id}
          className="size-4 rounded-full border border-separator outline-none aria-pressed:ring-2 aria-pressed:ring-focus focus-visible:ring-2 focus-visible:ring-focus"
          style={{ background: preset.token }}
          onClick={() =>
            onStyle({
              ...connection,
              color: connection.color === preset.id ? undefined : preset.id,
            })
          }
        />
      ))}
      <Button
        size="xs"
        variant={startArrow ? 'secondary' : 'ghost'}
        aria-label="Arrow at start"
        aria-pressed={startArrow}
        onClick={() =>
          onStyle({ ...connection, from_end: startArrow ? 'none' : 'arrow' })
        }
      >
        {'<'}
      </Button>
      <Button
        size="xs"
        variant={endArrow ? 'secondary' : 'ghost'}
        aria-label="Arrow at end"
        aria-pressed={endArrow}
        onClick={() =>
          onStyle({ ...connection, to_end: endArrow ? 'none' : 'arrow' })
        }
      >
        {'>'}
      </Button>
      <Button size="xs" variant="ghost" onClick={onDisconnect}>
        Disconnect
      </Button>
    </div>
  )
}
