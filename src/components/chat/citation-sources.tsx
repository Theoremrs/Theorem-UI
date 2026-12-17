// SOURCING: Reconciled Assistant UI LinkPreview Card (d3378677), shared
// link-metadata query with trusted same-origin media descriptors, and Base UI
// (coss) Popover for quiet collection-level Evidence inspection
// (SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 S-01..S-07, M-01, M-05, P-02, T-01..T-04).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FC } from 'react'
import { useAuiState } from '@assistant-ui/react'
import { LinkPreview } from '@/components/assistant-ui/elements/link-preview'
import type { LinkPreviewMediaState } from '@/components/assistant-ui/elements/link-preview'
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Icon } from '@/components/icons'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { askAbout } from '@/components/chat/composer-references'
import {
  citationContextReference,
  citationDisplayExcerpt,
  citationDisplayLabel,
  citationEvidenceKind,
  collectCitationSources,
} from '@/lib/theorem/citations'
import type { CitationSource } from '@/lib/theorem/citations'
import { truncateCodePoints } from '@/lib/theorem/preview-text'
import {
  openRetainedPassage,
  retainedPassageFailureMessage,
} from '@/lib/theorem/retained-passage'
import type { RetainedPassageResult } from '@/lib/theorem/retained-passage'
import { useLinkMetadata } from '@/lib/theorem/link-preview'
import {
  COLLECTION_GAP_PX,
  EXPANDED_PAGE_SIZE,
  PREFERRED_MAX_CARD_REM,
  SINGLE_COLUMN_MAX_CARD_REM,
  approvedPreviewMediaSrc,
  computeSourceColumns,
  effectiveMinCardWidthPx,
  selectAcquisitionKeys,
  selectVisibleSources,
} from '@/lib/theorem/source-collection'

export { citationUrl } from '@/lib/theorem/citations'
export type { CitationSource } from '@/lib/theorem/citations'

const inspectorControl =
  'inline-flex min-h-7 min-w-6 items-center gap-1 rounded-sm px-1.5 text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11'

const quietCollectionTrigger =
  'inline-flex min-h-6 items-center gap-1 rounded-xs px-0.5 text-ink-muted underline-offset-3 outline-none transition-colors hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none [@media(pointer:coarse)]:min-h-11'

const DEFAULT_FALLBACK_PANE_WIDTH_PX = 608

/** Read effective root font size and content scale from the live document so
 *  column fit scales with user typography enlargement (S-03 / T-02). */
function readMinCardWidthPx(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return effectiveMinCardWidthPx()
  }
  const style = window.getComputedStyle(document.documentElement)
  const rootFont = Number.parseFloat(style.fontSize) || 16
  const contentScale =
    Number.parseFloat(style.getPropertyValue('--appearance-scale-content')) || 1
  return effectiveMinCardWidthPx(rootFont, contentScale)
}

/** Measure the source region's actual available content width (never viewport
 *  width alone) and derive 1–3 pane-aware columns (S-03). */
function usePaneColumns(
  containerRef: React.RefObject<HTMLElement | null>,
  sourceCount: number,
): { columns: number; measuredWidth: number | null } {
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null)
  const [minCardWidth, setMinCardWidth] = useState<number>(() =>
    readMinCardWidthPx(),
  )

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const updateWidth = (width: number) => {
      setMinCardWidth(readMinCardWidthPx())
      if (Number.isFinite(width) && width > 0) {
        setMeasuredWidth((previous) =>
          previous !== null && Math.abs(previous - width) < 0.5
            ? previous
            : width,
        )
      }
    }
    const initial = element.getBoundingClientRect().width || element.clientWidth
    if (initial > 0) updateWidth(initial)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      const width =
        entry?.contentRect.width ||
        element.getBoundingClientRect().width ||
        element.clientWidth
      updateWidth(width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [containerRef, sourceCount])

  const width = measuredWidth ?? DEFAULT_FALLBACK_PANE_WIDTH_PX
  const columns = computeSourceColumns(
    width,
    sourceCount,
    minCardWidth,
    COLLECTION_GAP_PX,
  )
  return { columns, measuredWidth }
}

/** One durable source identity, with all of its distinct supporting passages. */
export function useCitationSources(): CitationSource[] {
  const content = useAuiState((s) => s.message.content)
  return useMemo(() => collectCitationSources(content), [content])
}

/**
 * Pane-aware, bounded collection of pure Assistant UI LinkPreview Cards with
 * zero per-card chrome and one quiet collection-level Sources/Evidence
 * disclosure below the grid (S-01 through S-07, M-01, P-02, T-01..T-04).
 */
export const CitationSources: FC = () => {
  const sources = useCitationSources()
  const backendTotalCount = useAuiState((s) => {
    const custom = s.message.metadata.custom as
      | { theoremTotalSources?: number }
      | undefined
    return custom?.theoremTotalSources
  })
  const containerRef = useRef<HTMLElement | null>(null)
  const viewAllRef = useRef<HTMLButtonElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [expandedLimit, setExpandedLimit] = useState(EXPANDED_PAGE_SIZE)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [pinnedKeys, setPinnedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  )

  const setPinned = useCallback((key: string, active: boolean) => {
    setPinnedKeys((previous) => {
      const has = previous.has(key)
      if (has === active) return previous
      const next = new Set(previous)
      if (active) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  const { columns, measuredWidth } = usePaneColumns(containerRef, sources.length)

  const selection = useMemo(
    () =>
      selectVisibleSources(sources, {
        columns,
        expanded,
        expandedLimit,
        pinnedKeys,
        backendTotalCount,
      }),
    [sources, columns, expanded, expandedLimit, pinnedKeys, backendTotalCount],
  )

  const acquisitionKeys = useMemo(
    () => selectAcquisitionKeys(sources, selection.visible, columns),
    [sources, selection.visible, columns],
  )

  const visibleKeySet = useMemo(
    () => new Set(selection.visible.map((source) => source.key)),
    [selection.visible],
  )

  const lookaheadSources = useMemo(
    () =>
      sources.filter(
        (source) =>
          source.url !== undefined &&
          acquisitionKeys.has(source.key) &&
          !visibleKeySet.has(source.key),
      ),
    [sources, acquisitionKeys, visibleKeySet],
  )

  if (sources.length === 0) return null

  const gridColumns = Math.max(1, columns)
  const maxCardRem =
    gridColumns === 1 ? SINGLE_COLUMN_MAX_CARD_REM : PREFERRED_MAX_CARD_REM

  const countSummary = selection.isPartialLoad
    ? `${selection.visible.length} of ${selection.loadedCount} loaded (${selection.totalCount} sources)`
    : selection.hasHidden
      ? `${selection.visible.length} of ${selection.totalCount} sources`
      : `${selection.totalCount} ${selection.totalCount === 1 ? 'source' : 'sources'}`

  return (
    <section
      ref={containerRef}
      data-slot="citation-sources"
      data-cdf-surface="source-collections"
      data-columns={gridColumns}
      data-pane-width={
        measuredWidth !== null ? Math.round(measuredWidth) : undefined
      }
      data-source-count={selection.totalCount}
      data-loaded-count={selection.loadedCount}
      data-visible-count={selection.visible.length}
      aria-label={`Sources (${selection.totalCount})`}
      className="mt-2.5 flex w-full min-w-0 flex-col gap-1.5 [container-type:inline-size]"
    >
      <ul
        role="list"
        data-slot="source-grid"
        className="grid w-full min-w-0 list-none items-stretch justify-start p-0"
        style={{
          gap: `${COLLECTION_GAP_PX}px`,
          gridTemplateColumns: `repeat(${gridColumns}, minmax(0, min(100%, calc(${maxCardRem}rem * var(--appearance-scale-content, 1)))))`,
        }}
      >
        {selection.visible.map((source) => (
          <SourceCardItem
            key={source.key}
            source={source}
            onPinChange={setPinned}
          />
        ))}
      </ul>

      {/* Visibility-gated lookahead (P-02): prefetch metadata for at most one
       *  upcoming row without touching hidden overflow sources. */}
      {lookaheadSources.map((source) => (
        <SourceLookaheadPrefetch key={source.key} url={source.url!} />
      ))}

      <div
        data-slot="sources-collection-controls"
        data-appearance-recipe="metadata"
        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-ink-muted"
      >
        <SourcesEvidencePopover
          sources={sources}
          countSummary={countSummary}
          open={inspectorOpen}
          onOpenChange={setInspectorOpen}
        />

        {!expanded && selection.hasHidden && (
          <>
            <span aria-hidden="true" className="select-none text-ink-muted/60">
              ·
            </span>
            <button
              ref={viewAllRef}
              type="button"
              data-slot="sources-view-all"
              aria-label={`Show all (${selection.loadedCount} sources)`}
              className={quietCollectionTrigger}
              onClick={() => {
                setExpanded(true)
                setExpandedLimit(
                  Math.max(
                    EXPANDED_PAGE_SIZE,
                    selection.initialCap + gridColumns * 2,
                  ),
                )
              }}
            >
              Show all
            </button>
          </>
        )}

        {expanded && selection.hasMoreInExpanded && (
          <>
            <span aria-hidden="true" className="select-none text-ink-muted/60">
              ·
            </span>
            <button
              type="button"
              data-slot="sources-show-more"
              className={quietCollectionTrigger}
              onClick={() =>
                setExpandedLimit((limit) => limit + EXPANDED_PAGE_SIZE)
              }
            >
              Show more ({selection.hiddenCount})
            </button>
          </>
        )}

        {selection.canCollapse && (
          <>
            <span aria-hidden="true" className="select-none text-ink-muted/60">
              ·
            </span>
            <button
              type="button"
              data-slot="sources-show-fewer"
              className={quietCollectionTrigger}
              onClick={() => {
                setExpanded(false)
                setExpandedLimit(EXPANDED_PAGE_SIZE)
                queueMicrotask(() => viewAllRef.current?.focus())
              }}
            >
              Show less
            </button>
          </>
        )}
      </div>
    </section>
  )
}

const SourceLookaheadPrefetch: FC<{ url: string }> = ({ url }) => {
  useLinkMetadata(url)
  return null
}

const SourceCardItem: FC<{
  source: CitationSource
  onPinChange: (key: string, pinned: boolean) => void
}> = ({ source, onPinChange }) => {
  const metadata = useLinkMetadata(source.url)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    onPinChange(source.key, focused)
  }, [source.key, focused, onPinChange])

  useEffect(
    () => () => {
      onPinChange(source.key, false)
    },
    [source.key, onPinChange],
  )

  const displayLabel = citationDisplayLabel(source)
  const fallbackDescription = source.passages[0]
    ? citationDisplayExcerpt(source, source.passages[0].excerpt)
    : undefined

  // M-01: Pass ONLY owner-validated same-origin delivery descriptors
  // (`metadata.data.media`), never raw publisher `metadata.data.image`/`favicon`.
  const approvedImage = metadata.data?.media?.image?.url
  const approvedFavicon = metadata.data?.media?.favicon?.url

  const mediaState: LinkPreviewMediaState = !source.url
    ? 'absent'
    : metadata.isPending
      ? 'pending'
      : metadata.data?.media?.image
        ? metadata.data.media.image.status
        : metadata.isError
          ? 'overloaded'
          : 'absent'

  return (
    <li
      data-slot="source-item"
      data-source-id={source.sourceId}
      data-source-key={source.key}
      className="flex min-w-0"
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false)
        }
      }}
    >
      <LinkPreview
        layout="card"
        className="h-full"
        href={source.url}
        title={metadata.data?.title ?? displayLabel}
        description={
          metadata.data?.description ?? (fallbackDescription || undefined)
        }
        siteName={metadata.data?.siteName}
        image={approvedImage}
        favicon={approvedFavicon}
        mediaState={mediaState}
        deferMediaCollapse={focused}
      />
    </li>
  )
}

/** Quiet collection-level Sources & Evidence popover (S-05/S-06).
 *  Keeps all provenance, exact byte spans, Copy passage, Add to context,
 *  and click-only Open retained passage reachable without adding any bottom
 *  subsection or self-explaining meta-labels onto the cards themselves. */
const SourcesEvidencePopover: FC<{
  sources: readonly CitationSource[]
  countSummary: string
  open: boolean
  onOpenChange: (open: boolean) => void
}> = ({ sources, countSummary, open, onOpenChange }) => {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        data-slot="evidence-trigger"
        aria-label={`${countSummary} — inspect supporting passages`}
        className={quietCollectionTrigger}
      >
        <span data-slot="sources-count">{countSummary}</span>
      </PopoverTrigger>
      <PopoverPopup
        side="bottom"
        align="start"
        className="w-92 max-w-[calc(100vw-2rem)]"
      >
        <PopoverTitle className="sr-only">
          Sources and supporting passages ({sources.length})
        </PopoverTitle>
        <div
          data-slot="sources-inspector"
          className="flex max-h-96 flex-col divide-y divide-separator/60 overflow-y-auto overscroll-contain"
        >
          {sources.map((source) => (
            <SourceInspectorEntry
              key={source.key}
              source={source}
              enabled={open}
            />
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  )
}

const SourceInspectorEntry: FC<{
  source: CitationSource
  enabled: boolean
}> = ({ source, enabled }) => {
  const metadata = useLinkMetadata(source.url, { enabled })
  const displayLabel = citationDisplayLabel(source)
  const resolvedTitle = metadata.data?.title ?? displayLabel
  const resolvedDescription = metadata.data?.description
  const approvedImage = approvedPreviewMediaSrc(metadata.data?.media?.image?.url)
  const host = source.url ? new URL(source.url).hostname : undefined

  return (
    <section
      data-slot="source-entry"
      data-source-id={source.sourceId}
      data-source-key={source.key}
      aria-label={resolvedTitle}
      className="flex flex-col items-start gap-1 py-2.5 first:pt-0.5 last:pb-0.5"
    >
      <span data-appearance-recipe="ui.section" className="wrap-break-word">
        {resolvedTitle}
      </span>
      {resolvedTitle !== displayLabel && (
        <span
          data-appearance-recipe="metadata"
          className="wrap-break-word text-ink-muted"
        >
          {displayLabel}
        </span>
      )}
      {resolvedDescription && (
        <p
          data-appearance-recipe="metadata"
          className="wrap-break-word text-ink-muted"
        >
          {resolvedDescription}
        </p>
      )}
      {host && (
        <span data-appearance-recipe="metadata" className="text-ink-muted">
          {host}
        </span>
      )}
      <EvidenceLine source={source} />
      <div className="flex flex-wrap items-center gap-1">
        {source.url && (
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open source — ${resolvedTitle}`}
            className={inspectorControl}
          >
            <Icon.Detach aria-hidden="true" className="size-3" />
            Open source
          </a>
        )}
        {approvedImage && metadata.data?.media?.image?.status === 'ready' && (
          <a
            data-slot="view-preview-media"
            href={approvedImage}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`View preview image — ${resolvedTitle}`}
            className={inspectorControl}
          >
            View preview image
          </a>
        )}
      </div>
      <SourceActions source={source} />
    </section>
  )
}

/** Opens the exact retained bytes behind one passage, on the reader's
 * click only. The call names durable ids — the saved assistant message and
 * this passage's stored citation part — and reaches Theorem's typed chat
 * route through the SDK client; it never constructs an object-store URL and
 * never prefetches. Rendering a Sources card or opening its Evidence popover
 * issues no request: this is the one place the app asks the server what a
 * historical handle can still do, so "missing"/"gone" answers come from
 * authority, not from the citation metadata on screen. */
export const OpenPassage: FC<{
  source: CitationSource
  passageNumber: number
  threadId: string
  messageId: string
  partId: string
}> = ({ source, passageNumber, threadId, messageId, partId }) => {
  const [state, setState] = useState<
    | { phase: 'idle' | 'opening' }
    | { phase: 'result'; result: RetainedPassageResult }
  >({ phase: 'idle' })
  const suffix =
    source.passages.length > 1
      ? ` (${passageNumber + 1} of ${source.passages.length})`
      : ''
  const range =
    state.phase === 'result' && state.result.ok
      ? `[${state.result.passage.span.startByte}, ${state.result.passage.span.endByte})`
      : ''
  const displayLabel = citationDisplayLabel(source)
  return (
    <div data-slot="open-passage" className="flex flex-wrap items-center gap-1">
      <button
        type="button"
        className={inspectorControl}
        disabled={state.phase === 'opening'}
        aria-label={
          state.phase === 'opening'
            ? `Opening… — ${displayLabel}`
            : `Open retained passage${suffix} — ${displayLabel}`
        }
        onClick={() => {
          if (state.phase === 'opening') return
          setState({ phase: 'opening' })
          // Click-only: no effect, no query, no prefetch on this path.
          void openRetainedPassage({ threadId, messageId, partId }).then(
            (result) => setState({ phase: 'result', result }),
          )
        }}
      >
        <Icon.Open aria-hidden="true" className="size-3" />
        {state.phase === 'opening' ? 'Opening…' : 'Open retained passage'}
      </button>
      {state.phase === 'result' &&
        (state.result.ok ? (
          <span
            data-slot="opened-passage"
            data-appearance-recipe="metadata"
            className="wrap-break-word text-ink-muted"
          >
            Opened {range} from {state.result.passage.source.version}:{' '}
            {state.result.passage.excerpt}
          </span>
        ) : (
          <span
            role="alert"
            data-slot="open-passage-failure"
            data-appearance-recipe="metadata"
            className="wrap-break-word text-error-ink"
          >
            {retainedPassageFailureMessage(state.result.failure)}
          </span>
        ))}
    </div>
  )
}

/** Each passage keeps its own readable preview, full quote inspection, copy
 *  (exact raw bytes), exact UTF-8 byte range, and click-only retained opener. */
const SourcePassage: FC<{
  source: CitationSource
  excerpt: string
  index: number
  threadId: string | undefined
  messageId: string | undefined
}> = ({ source, excerpt, index, threadId, messageId }) => {
  const { isCopied, copyToClipboard } = useCopyToClipboard()
  const passageName =
    source.passages.length > 1
      ? `supporting passage ${index + 1} of ${source.passages.length}`
      : 'supporting passage'
  const displayLabel = citationDisplayLabel(source)
  const normalizedExcerpt = citationDisplayExcerpt(source, excerpt)
  const displayExcerpt = normalizedExcerpt || 'No readable snippet'
  const previewExcerpt = truncateCodePoints(displayExcerpt, 140, '…')
  const { span, partId } = source.passages[index] ?? {}
  return (
    <div
      data-slot="source-passage"
      className="flex flex-wrap items-center gap-1"
    >
      <Popover>
        <PopoverTrigger
          data-slot="passage-quote-trigger"
          aria-label={`${previewExcerpt} — ${passageName} of ${displayLabel}`}
          className={`${inspectorControl} min-w-0 text-start leading-relaxed underline decoration-dotted underline-offset-2`}
        >
          {previewExcerpt}
        </PopoverTrigger>
        <PopoverPopup
          side="right"
          align="start"
          className="w-80 max-w-[calc(100vw-2rem)]"
        >
          <PopoverTitle className="sr-only">
            {displayLabel}: {passageName}
          </PopoverTitle>
          <blockquote
            tabIndex={0}
            className="max-h-64 overflow-y-auto overscroll-contain whitespace-pre-wrap px-1 text-sm leading-relaxed outline-none focus-visible:outline-2 focus-visible:outline-focus"
          >
            {displayExcerpt}
          </blockquote>
        </PopoverPopup>
      </Popover>
      <button
        type="button"
        className={inspectorControl}
        aria-label={
          isCopied
            ? `Copied — ${passageName} of ${displayLabel}`
            : `Copy passage — ${passageName} of ${displayLabel}`
        }
        onClick={() => void copyToClipboard(excerpt)}
      >
        {isCopied ? (
          <Icon.Copied aria-hidden="true" className="size-3" />
        ) : (
          <Icon.Copy aria-hidden="true" className="size-3" />
        )}
        {isCopied ? 'Copied' : 'Copy passage'}
      </button>
      {span && (
        <span
          data-slot="passage-span"
          data-appearance-recipe="metadata"
          className="text-ink-muted"
        >
          [{span.startByte}, {span.endByte})
        </span>
      )}
      {threadId && messageId && span && partId && (
        <OpenPassage
          key={JSON.stringify([threadId, messageId, partId])}
          source={source}
          passageNumber={index}
          threadId={threadId}
          messageId={messageId}
          partId={partId}
        />
      )}
    </div>
  )
}

/** What the wire itself proves about where this evidence came from — shown
 *  strictly inside the on-demand inspector popover, never on resting cards. */
const EvidenceLine: FC<{ source: CitationSource }> = ({ source }) => {
  const kind = citationEvidenceKind(source)
  if (kind === 'discovery')
    return (
      <span
        data-slot="evidence-kind"
        data-appearance-recipe="metadata"
        className="text-ink-muted"
      >
        Search snippet
      </span>
    )
  if (kind === 'retained' && source.capture)
    return (
      <span
        data-slot="evidence-kind"
        data-appearance-recipe="metadata"
        className="wrap-break-word text-ink-muted"
      >
        Retained capture · {source.capture.version}
        {source.capture.coverage.status === 'acquisition_capped'
          ? ` · capped at ${source.capture.coverage.limit_bytes} B, tail not fetched`
          : source.capture.coverage.status === 'unknown'
            ? ' · completeness unknown to this version'
            : ''}
      </span>
    )
  return null
}

const SourceActions: FC<{ source: CitationSource }> = ({ source }) => {
  const threadId = useAuiState((s) => s.threadListItem.remoteId)
  const messageId = useAuiState((s) => s.message.id)
  const durableMessageId = useAuiState((s) => {
    const custom = s.message.metadata.custom as
      | { theoremCursor?: number; theoremMessageId?: string }
      | undefined
    const id =
      custom?.theoremMessageId ??
      (custom?.theoremCursor === undefined ? s.message.id : undefined)
    return id?.startsWith('run:') ? undefined : id
  })
  const runId = useAuiState(
    (s) =>
      (s.message.metadata.custom as { theoremRunId?: string } | undefined)
        ?.theoremRunId,
  )
  const displayLabel = citationDisplayLabel(source)
  const [contextError, setContextError] = useState<string | null>(null)
  if (source.passages.length === 0 && !threadId) return null
  return (
    <div data-slot="source-actions" className="flex flex-col items-start gap-1">
      {source.passages.map(({ excerpt }, index) => (
        <SourcePassage
          key={`${index}:${excerpt}`}
          source={source}
          excerpt={excerpt}
          index={index}
          threadId={threadId}
          messageId={durableMessageId}
        />
      ))}
      {threadId && (
        <button
          type="button"
          className={inspectorControl}
          aria-label={`Add to context — ${displayLabel}`}
          onClick={() => {
            try {
              askAbout(
                citationContextReference(
                  source,
                  threadId,
                  durableMessageId ?? messageId,
                  runId,
                ),
              )
              setContextError(null)
            } catch (error) {
              setContextError(
                error instanceof Error
                  ? error.message
                  : 'Could not add this source to context.',
              )
            }
          }}
        >
          <Icon.Chat aria-hidden="true" className="size-3" />
          Add to context
        </button>
      )}
      {contextError && (
        <p role="alert" className="text-xs text-error-ink">
          {contextError}
        </p>
      )}
    </div>
  )
}
