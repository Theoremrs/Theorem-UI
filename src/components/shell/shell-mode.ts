import { useMatches } from '@tanstack/react-router'

export type ShellMode =
  | 'chat'
  | 'search'
  | 'index'
  | 'notes'
  | 'pages'
  | 'vault'
  | 'spaces'
  | 'code'

/** Legacy persisted shell mode values accepted by migration and alias helpers. */
export type LegacyShellMode = ShellMode | 'ide'

const CANONICAL_MODES: ReadonlySet<string> = new Set<ShellMode>([
  'chat',
  'search',
  'index',
  'notes',
  'pages',
  'vault',
  'spaces',
  'code',
])

/**
 * Normalizes legacy `'ide'` mode identifiers to canonical `'code'`. The retired
 * `'canvas'` mode has no slot of its own (Spaces absorbed it), so it normalizes
 * to nothing and a saved order that names it keeps only active destinations.
 */
export function normalizeShellMode(value: string): ShellMode | undefined {
  if (value === 'ide') return 'code'
  return CANONICAL_MODES.has(value) ? (value as ShellMode) : undefined
}

/**
 * The mode is the route: /index, /notes, /pages, /vault, /spaces (which absorbs
 * legacy /canvas links) and /code (with /ide aliased to /code), and chat
 * everywhere else. It reads the router's matches, as useParams does, so the
 * mode and the thread id always describe the same navigation.
 */
export function useShellMode(): ShellMode {
  return useMatches({
    select: (matches) => {
      for (const { routeId } of matches) {
        if (routeId === '/_chat/search') return 'search'
        if (routeId === '/_chat/index') return 'index'
        if (
          routeId === '/_chat/notes' ||
          routeId === '/_chat/notes/$documentId'
        )
          return 'notes'
        if (routeId === '/_chat/pages' || routeId === '/_chat/pages/$pageId')
          return 'pages'
        if (routeId === '/_chat/vault') return 'vault'
        if (routeId === '/_chat/spaces' || routeId === '/_chat/canvas')
          return 'spaces'
        if (routeId === '/_chat/code' || routeId === '/_chat/ide') return 'code'
      }
      return 'chat'
    },
  })
}
