// SOURCING: the theme's existing tokens (palettes.css). JSON Canvas 1.0 names six preset colours by number; each takes the nearest token, so no palette is added. Any other value is a hex colour and is drawn as written.
export const PRESET_COLORS = [
  { id: '1', name: 'Red', token: 'var(--series-4)' },
  { id: '2', name: 'Orange', token: 'var(--attention)' },
  { id: '3', name: 'Yellow', token: 'var(--series-3)' },
  { id: '4', name: 'Green', token: 'var(--teal)' },
  { id: '5', name: 'Cyan', token: 'var(--redwood)' },
  { id: '6', name: 'Purple', token: 'var(--graph-agent)' },
] as const

/** The CSS colour for a JSON Canvas `color`, or undefined for the default. */
export function colorOf(color: string | undefined) {
  if (!color) return undefined
  return PRESET_COLORS.find((preset) => preset.id === color)?.token ?? color
}
