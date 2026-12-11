// SOURCING: Pure pane-aware source collection, bounded disclosure, visibility
// acquisition window, and trusted preview-media origin admission
// (SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 S-03, S-04, S-06, M-01, P-02;
// calibrated 2026-12-10 for compact 3-across reading-track cards).

export const PREFERRED_MIN_CARD_REM = 10.75
export const PREFERRED_MAX_CARD_REM = 12.75
export const SINGLE_COLUMN_MAX_CARD_REM = 14.5
export const COLLECTION_GAP_PX = 10
export const MAX_SOURCE_COLUMNS = 3
export const INITIAL_MAX_ROWS = 1
export const EXPANDED_PAGE_SIZE = 12

const MEDIA_ROUTE_PATH = '/api/link-preview/v1/media'
const MEDIA_TOKEN_RE = /^[A-Za-z0-9_-]{8,128}$/

/** Effective minimum card width in CSS px, scaling with content typography so
 *  text enlargement chooses fewer columns instead of shrinking text (S-03/T-02). */
export function effectiveMinCardWidthPx(
  rootFontSizePx = 16,
  contentScale = 1,
): number {
  const root =
    Number.isFinite(rootFontSizePx) && rootFontSizePx > 0 ? rootFontSizePx : 16
  const scale =
    Number.isFinite(contentScale) && contentScale > 0 ? contentScale : 1
  return PREFERRED_MIN_CARD_REM * root * scale
}

/**
 * Pane-aware source column count (S-03):
 *   c = min(n, 3, max(1, floor((W + g) / (m + g))))
 */
export function computeSourceColumns(
  availableWidthPx: number,
  sourceCount: number,
  minCardWidthPx = effectiveMinCardWidthPx(),
  gapPx = COLLECTION_GAP_PX,
): number {
  if (sourceCount <= 0) return 0
  if (!Number.isFinite(availableWidthPx) || availableWidthPx <= 0) return 1
  const minWidth =
    Number.isFinite(minCardWidthPx) && minCardWidthPx > 0
      ? minCardWidthPx
      : effectiveMinCardWidthPx()
  const gap = Number.isFinite(gapPx) && gapPx >= 0 ? gapPx : COLLECTION_GAP_PX
  const fit = Math.max(
    1,
    Math.floor((availableWidthPx + gap) / (minWidth + gap)),
  )
  return Math.min(sourceCount, MAX_SOURCE_COLUMNS, fit)
}

export interface SourceDisclosureOptions {
  columns: number
  expanded: boolean
  expandedLimit: number
  pinnedKeys?: ReadonlySet<string>
  /** Optional authoritative backend total when only a subset of sources was loaded (S-04). */
  backendTotalCount?: number
}

export interface SourceDisclosureSelection<T extends { key: string }> {
  visible: T[]
  initialCap: number
  loadedCount: number
  totalCount: number
  isPartialLoad: boolean
  hiddenCount: number
  hasHidden: boolean
  hasMoreInExpanded: boolean
  canCollapse: boolean
}

/**
 * Bound the initial collection to one row (`min(n, c)`, 1–3 cards across by
 * pane width — calibrated 2026-12-10 for reading/composer ergonomics) while
 * preserving exact owner order, truthful loaded vs total counts, bounded
 * expansion paging, and temporary retention of focused/inspected items across
 * resize (S-04/AC-07).
 */
export function selectVisibleSources<T extends { key: string }>(
  sources: readonly T[],
  options: SourceDisclosureOptions,
): SourceDisclosureSelection<T> {
  const loadedCount = sources.length
  const reportedTotal =
    typeof options.backendTotalCount === 'number' &&
    Number.isFinite(options.backendTotalCount) &&
    options.backendTotalCount > loadedCount
      ? Math.floor(options.backendTotalCount)
      : loadedCount
  const isPartialLoad = reportedTotal > loadedCount
  const columns = Math.max(
    1,
    Math.min(MAX_SOURCE_COLUMNS, options.columns || 1),
  )
  const initialCap = Math.min(loadedCount, INITIAL_MAX_ROWS * columns)
  if (loadedCount === 0) {
    return {
      visible: [],
      initialCap: 0,
      loadedCount: 0,
      totalCount: reportedTotal,
      isPartialLoad,
      hiddenCount: 0,
      hasHidden: false,
      hasMoreInExpanded: false,
      canCollapse: false,
    }
  }
  const activeLimit = options.expanded
    ? Math.min(loadedCount, Math.max(initialCap, options.expandedLimit))
    : initialCap
  const pinned = options.pinnedKeys
  const visible: T[] = []
  for (let i = 0; i < loadedCount; i++) {
    const item = sources[i]!
    if (i < activeLimit || pinned?.has(item.key)) {
      visible.push(item)
    }
  }
  const hiddenCount = Math.max(0, loadedCount - visible.length)
  return {
    visible,
    initialCap,
    loadedCount,
    totalCount: reportedTotal,
    isPartialLoad,
    hiddenCount,
    hasHidden: hiddenCount > 0,
    hasMoreInExpanded: options.expanded && hiddenCount > 0,
    canCollapse: options.expanded && loadedCount > initialCap,
  }
}

/**
 * Visibility-gated acquisition window (P-02): allow metadata/media acquisition
 * only for visible sources plus at most one lookahead row (`columns` items).
 * Hidden overflow sources never trigger eager fetches.
 */
export function selectAcquisitionKeys<T extends { key: string }>(
  sources: readonly T[],
  visible: readonly T[],
  columns: number,
): Set<string> {
  const allowed = new Set<string>()
  for (const item of visible) allowed.add(item.key)
  const lookahead = Math.max(1, Math.min(MAX_SOURCE_COLUMNS, columns || 1))
  let added = 0
  for (const item of sources) {
    if (allowed.has(item.key)) continue
    allowed.add(item.key)
    added += 1
    if (added >= lookahead) break
  }
  return allowed
}

function isApprovedMediaRoute(parsed: URL): boolean {
  if (parsed.pathname !== MEDIA_ROUTE_PATH) return false
  if (parsed.searchParams.has('url')) return false
  const token = parsed.searchParams.get('token')
  return token !== null && MEDIA_TOKEN_RE.test(token)
}

function isLocalHttpOrigin(origin: URL): boolean {
  return (
    origin.protocol === 'http:' &&
    (origin.hostname === 'localhost' ||
      origin.hostname === '127.0.0.1' ||
      origin.hostname === '[::1]')
  )
}

/**
 * Admit only explicitly trusted preview-media URLs (M-01):
 * - Same-origin owner-validated delivery route `/api/link-preview/v1/media?token=...`
 * - Or an explicitly configured owned delivery origin in `imageOrigins` (never `*`).
 *
 * Refuses arbitrary publisher URLs, wildcard origins, arbitrary unvalidated
 * same-origin paths (`/tracker.png`, `/api/chat/...`), `data:`, `blob:`, and
 * `javascript:` URLs.
 */
export function approvedPreviewMediaSrc(
  src: string | undefined,
  options?: {
    imageOrigins?: readonly string[]
    currentOrigin?: string
  },
): string | undefined {
  if (typeof src !== 'string') return undefined
  const trimmed = src.trim()
  if (!trimmed || trimmed.startsWith('//')) return undefined

  const rawOrigin =
    options?.currentOrigin ??
    (typeof window !== 'undefined' ? window.location.origin : undefined)
  const baseOrigin =
    rawOrigin && /^https?:\/\//.test(rawOrigin)
      ? rawOrigin
      : 'https://theorem.local'

  // Reject unapproved schemes immediately before parsing relative paths.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      return undefined
    }
    if (parsed.protocol !== 'https:' && !isLocalHttpOrigin(parsed)) {
      return undefined
    }
    // Same-origin absolute URL must still be the approved tokenized media route.
    if (parsed.origin === baseOrigin) {
      return isApprovedMediaRoute(parsed) ? parsed.href : undefined
    }
    // Cross-origin URLs are permitted only for explicitly configured owned
    // origins; wildcard `*` is forbidden (M-01).
    const origins = options?.imageOrigins ?? []
    for (const candidate of origins) {
      if (!candidate || candidate === '*') continue
      try {
        const allowed = new URL(candidate)
        if (allowed.protocol !== 'https:' && !isLocalHttpOrigin(allowed)) {
          continue
        }
        if (allowed.origin === parsed.origin) return parsed.href
      } catch {
        continue
      }
    }
    return undefined
  }

  // Relative URL: admit ONLY the exact owner-validated tokenized media route.
  if (!trimmed.startsWith('/')) return undefined
  try {
    const parsed = new URL(trimmed, baseOrigin)
    if (parsed.origin !== baseOrigin) return undefined
    return isApprovedMediaRoute(parsed)
      ? `${parsed.pathname}${parsed.search}`
      : undefined
  } catch {
    return undefined
  }
}
