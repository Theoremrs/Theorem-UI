import { useMemo } from 'react'
import type { FC } from 'react'
import { TextMessagePartProvider, useAuiState } from '@assistant-ui/react'
import {
  SEMANTIC_COMPOSITION_POLICY_ID,
  classifyBlockSemanticTemplate,
} from '@/lib/theorem/semantic-composition'
import { MarkdownText } from '../assistant-ui/elements/markdown-text'
import { useXanaduSurface, XANADU_DRAG_MIME } from './xanadu-surface'

/**
 * Settled response blocks (Xanadu 1.0, M1; SPEC-THEOREM-UI-SEMANTIC-DESIGN 1.1 C-03 / AC-12).
 *
 * The chat owner turns each settled assistant text part into addressable
 * blocks and sends them as one derived `response_blocks` part per message,
 * which the SDK hands over as the data part `theorem-response_blocks`. Each
 * block has a stable owner-issued id, an immutable revision and the canonical
 * Markdown it renders. Identity is the owner's: the view derives nothing from
 * order, text or mount.
 */
export const RESPONSE_BLOCKS_PART = 'theorem-response_blocks'

export type ResponseBlockKind =
  | 'paragraph'
  | 'heading'
  | 'list'
  | 'code'
  | 'quote'
  | 'table'
  | 'rule'
  | 'html'
  | 'composite'
  | 'other'

export const KNOWN_BLOCK_KINDS: ReadonlySet<ResponseBlockKind> = new Set([
  'paragraph',
  'heading',
  'list',
  'code',
  'quote',
  'table',
  'rule',
  'html',
  'composite',
  'other',
])

export type ResponseBlock = {
  blockId: string
  revisionId: string
  contentDigest: string
  kind: ResponseBlockKind
  markdown: string
  /** The message and text part that published the block. */
  messageId: string
  partId: string
  position: number
}

const isString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0

function normalizeBlockKind(value: unknown): ResponseBlockKind {
  return isString(value) && KNOWN_BLOCK_KINDS.has(value as ResponseBlockKind)
    ? (value as ResponseBlockKind)
    : 'other'
}

/** One block as the wire carries it, or `undefined` when it is malformed. */
function parseBlock(value: unknown): ResponseBlock | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const block = value as Record<string, unknown>
  if (
    !isString(block.blockId) ||
    !isString(block.revisionId) ||
    !isString(block.partId) ||
    !isString(block.messageId) ||
    typeof block.markdown !== 'string' ||
    typeof block.position !== 'number' ||
    !Number.isInteger(block.position) ||
    block.position < 0
  ) {
    return undefined
  }
  return {
    blockId: block.blockId,
    revisionId: block.revisionId,
    contentDigest: isString(block.contentDigest) ? block.contentDigest : '',
    kind: normalizeBlockKind(block.kind),
    markdown: block.markdown,
    messageId: block.messageId,
    partId: block.partId,
    position: block.position,
  }
}

function hasContiguousPositions(blocks: readonly ResponseBlock[]): boolean {
  if (blocks.length === 0) return false
  const sortedAll = [...blocks].sort((a, b) => a.position - b.position)
  if (sortedAll.every((b, idx) => b.position === idx)) return true

  const byPart = new Map<string, ResponseBlock[]>()
  for (const block of blocks) {
    const list = byPart.get(block.partId)
    if (list) list.push(block)
    else byPart.set(block.partId, [block])
  }
  for (const list of byPart.values()) {
    const sorted = [...list].sort((a, b) => a.position - b.position)
    if (!sorted.every((b, idx) => b.position === idx)) return false
  }
  return true
}

/**
 * Validates one settled `response_blocks` payload all-or-nothing (C-03 / AC-12).
 * Any unsettled status, malformed block entry, duplicate blockId, or position gap
 * rejects the incomplete block set so the caller renders the complete canonical
 * Markdown fallback without silently omitting paragraphs or inventing trace IDs.
 */
export function parseSettledBlocksPayload(payload: unknown): ResponseBlock[] {
  if (typeof payload !== 'object' || payload === null) return []
  const record = payload as { status?: unknown; blocks?: unknown }
  if (record.status !== undefined && record.status !== 'complete') return []
  if (!Array.isArray(record.blocks) || record.blocks.length === 0) return []

  const parsedBlocks: ResponseBlock[] = []
  const seenIds = new Set<string>()
  for (const raw of record.blocks) {
    const parsed = parseBlock(raw)
    if (!parsed || seenIds.has(parsed.blockId)) return []
    seenIds.add(parsed.blockId)
    parsedBlocks.push(parsed)
  }

  if (!hasContiguousPositions(parsedBlocks)) return []
  return parsedBlocks.sort((left, right) => left.position - right.position)
}

/**
 * All settled blocks carried in a message's parts, regardless of text part id.
 */
export function extractAllBlocks(parts: readonly unknown[]): ResponseBlock[] {
  const result: ResponseBlock[] = []
  for (const part of parts) {
    if (typeof part !== 'object' || part === null) continue
    const candidate = part as { type?: unknown; name?: unknown; data?: unknown }
    if (candidate.type !== 'data' || candidate.name !== RESPONSE_BLOCKS_PART) {
      continue
    }
    const settledBlocks = parseSettledBlocksPayload(candidate.data)
    result.push(...settledBlocks)
  }
  return result.sort((left, right) => left.position - right.position)
}

function lexicalTokensOf(markdown: string): string[] {
  return markdown.match(/[\p{L}\p{N}]+/gu) ?? []
}

function coversCanonicalText(
  canonicalText: string,
  blocks: readonly ResponseBlock[],
): boolean {
  const trimmedCanonical = canonicalText.trim()
  if (trimmedCanonical.length === 0) return true
  const joined = blocks.map((b) => b.markdown).join('\n\n')
  if (joined.trim().length === 0) return false
  const expectedTokens = lexicalTokensOf(trimmedCanonical)
  const actualTokens = lexicalTokensOf(joined)
  if (expectedTokens.length !== actualTokens.length) return false
  for (let i = 0; i < expectedTokens.length; i += 1) {
    if (expectedTokens[i] !== actualTokens[i]) return false
  }
  return true
}

function canonicalTextForPart(
  parts: readonly unknown[],
  partId: string,
): string | undefined {
  for (const raw of parts) {
    if (typeof raw !== 'object' || raw === null) continue
    const candidate = raw as {
      type?: unknown
      id?: unknown
      partId?: unknown
      text?: unknown
    }
    if (
      candidate.type === 'text' &&
      (candidate.id === partId || candidate.partId === partId) &&
      typeof candidate.text === 'string'
    ) {
      return candidate.text
    }
  }
  return undefined
}

/**
 * The settled blocks a message published for one of its text parts, in
 * order. Empty when the message carries none, is still streaming, or has an
 * incomplete/partial-invalid block set that would omit canonical text (C-03 / AC-12).
 */
export function blocksForPart(
  parts: readonly unknown[],
  partId: string | undefined,
): ResponseBlock[] {
  if (!partId) return []
  const matching = extractAllBlocks(parts).filter(
    (block) => block.partId === partId,
  )
  if (matching.length === 0) return []
  const canonicalText = canonicalTextForPart(parts, partId)
  if (
    canonicalText !== undefined &&
    !coversCanonicalText(canonicalText, matching)
  ) {
    return []
  }
  return matching
}

/**
 * An assistant text part. Once the owner has published its blocks, each
 * renders as its own addressable block with the owner's ids; until then the
 * streamed text renders as it arrives, marked provisional, with no identity
 * and nothing to move.
 */
export const ReplyText: FC<{
  partId?: string | undefined
  running: boolean
}> = ({ partId, running }) => {
  const parts = useAuiState((s) => s.message.parts)
  const xanadu = useXanaduSurface()
  const blocks = useMemo(
    () => (running ? [] : blocksForPart(parts, partId)),
    [running, parts, partId],
  )
  if (blocks.length === 0) {
    return (
      <div data-block-state="provisional" className="contents">
        <MarkdownText />
      </div>
    )
  }
  return (
    <div
      className="aui-response-blocks"
      data-source-part={partId}
      data-semantic-policy={SEMANTIC_COMPOSITION_POLICY_ID}
    >
      {blocks.map((block) => {
        const semanticTemplate = classifyBlockSemanticTemplate(
          block.kind,
          block.markdown,
        )
        const traces = xanadu.tracesByBlockId.get(block.blockId) ?? []
        const isTraced = traces.length > 0
        const isTraceActive =
          isTraced && xanadu.activeTraceBlockId === block.blockId
        const isSelected = xanadu.selectedBlockIds.has(block.blockId)
        const isBeingDragged =
          xanadu.draggingBlock?.block.blockId === block.blockId
        const blockClass = [
          'group/block relative',
          isTraced ? 'aui-response-block-trace' : '',
          isSelected ? 'aui-response-block-selected' : '',
          isBeingDragged ? 'opacity-45' : '',
        ]
          .filter(Boolean)
          .join(' ')
        return (
          <div
            key={block.blockId}
            onMouseEnter={() => {
              if (isTraced) xanadu.setActiveTraceBlockId(block.blockId)
            }}
            onMouseLeave={() => {
              if (xanadu.activeTraceBlockId === block.blockId) {
                xanadu.setActiveTraceBlockId(null)
              }
            }}
            onFocus={() => {
              if (isTraced) xanadu.setActiveTraceBlockId(block.blockId)
            }}
            onBlur={(event) => {
              if (
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              ) {
                return
              }
              if (xanadu.activeTraceBlockId === block.blockId) {
                xanadu.setActiveTraceBlockId(null)
              }
            }}
            onClick={() => {
              if (!isTraced || traces.length === 0) return
              const selection = window.getSelection()
              if (selection && !selection.isCollapsed) return
              xanadu.onNavigateDestination?.(traces[0]!)
            }}
            data-block-id={block.blockId}
            data-block-revision={block.revisionId}
            data-block-kind={block.kind}
            data-semantic-template={semanticTemplate}
            data-block-message={block.messageId}
            data-block-state="settled"
            data-block-trace={isTraced ? 'moved' : undefined}
            data-trace-active={isTraceActive ? 'true' : undefined}
            data-block-selected={isSelected ? 'true' : undefined}
            data-block-dragging={isBeingDragged ? 'true' : undefined}
            tabIndex={isTraced ? 0 : undefined}
            className={blockClass}
          >
            {xanadu.enabled && (
              <div
                role="button"
                tabIndex={0}
                draggable
                data-drag-handle="response-block"
                data-block-drag-handle={block.blockId}
                aria-label="Drag block to side"
                aria-pressed={isSelected || undefined}
                title="Move to margin with Enter. Select for a discussion with Shift+Enter."
                onClick={(event) => {
                  event.stopPropagation()
                  if (event.shiftKey) {
                    xanadu.onToggleSelectSeed?.(block)
                  }
                }}
                onPointerDown={(event) => {
                  if (event.button !== 0 || event.shiftKey) return
                  if (xanadu.onStartPointerDrag) {
                    event.preventDefault()
                    xanadu.onStartPointerDrag(
                      block,
                      event.clientX,
                      event.clientY,
                    )
                  }
                }}
                onDragStart={(event) => {
                  event.dataTransfer.setData(
                    XANADU_DRAG_MIME,
                    JSON.stringify({
                      blockId: block.blockId,
                      revisionId: block.revisionId,
                      messageId: block.messageId,
                    }),
                  )
                  event.dataTransfer.effectAllowed = 'move'
                  xanadu.setIsDraggingBlock?.(true)
                }}
                onDragEnd={() => {
                  xanadu.setIsDraggingBlock?.(false)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && event.altKey && xanadu.onPlaceInSpatial) {
                    event.preventDefault()
                    xanadu.onPlaceInSpatial(block)
                    return
                  }
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    if (event.shiftKey) {
                      xanadu.onToggleSelectSeed?.(block)
                    } else {
                      xanadu.onMoveToMargin?.(block)
                    }
                  }
                }}
                className="absolute -left-7 top-0.5 flex h-6 w-6 cursor-grab select-none touch-none items-center justify-center rounded text-ink-muted opacity-0 transition-opacity hover:bg-surface-hover hover:text-ink group-hover/block:opacity-80 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus active:cursor-grabbing [@media(pointer:coarse)]:-left-11 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:opacity-70"
              >
                <svg
                  width="10"
                  height="14"
                  viewBox="0 0 10 14"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <circle cx="2.5" cy="2.5" r="1.25" />
                  <circle cx="7.5" cy="2.5" r="1.25" />
                  <circle cx="2.5" cy="7" r="1.25" />
                  <circle cx="7.5" cy="7" r="1.25" />
                  <circle cx="2.5" cy="11.5" r="1.25" />
                  <circle cx="7.5" cy="11.5" r="1.25" />
                </svg>
              </div>
            )}
            {xanadu.enabled && xanadu.onPlaceInSpatial && (
              <button
                type="button"
                data-slot="xanadu-place-in-3d"
                data-block-place-3d={block.blockId}
                aria-label="Place settled passage on 3D Space"
                onClick={(event) => {
                  event.stopPropagation()
                  xanadu.onPlaceInSpatial?.(block)
                }}
                className="absolute -top-2 right-0 z-10 rounded-md border border-separator bg-raised/95 px-2 py-0.5 text-[11px] font-medium text-ink-muted opacity-0 shadow-xs transition-opacity hover:bg-hover hover:text-ink group-hover/block:opacity-100 group-focus-within/block:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus"
              >
                Place in 3D
              </button>
            )}
            <TextMessagePartProvider text={block.markdown}>
              <MarkdownText />
            </TextMessagePartProvider>
          </div>
        )
      })}
    </div>
  )
}
