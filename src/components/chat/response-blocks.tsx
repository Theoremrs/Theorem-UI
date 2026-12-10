import type { FC } from 'react'
import { TextMessagePartProvider, useAuiState } from '@assistant-ui/react'
import { MarkdownText } from '../assistant-ui/elements/markdown-text'
import { useXanaduSurface, XANADU_DRAG_MIME } from './xanadu-surface'

/**
 * Settled response blocks (Xanadu 1.0, M1).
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
    typeof block.position !== 'number'
  ) {
    return undefined
  }
  return {
    blockId: block.blockId,
    revisionId: block.revisionId,
    contentDigest: isString(block.contentDigest) ? block.contentDigest : '',
    kind: (isString(block.kind) ? block.kind : 'other') as ResponseBlockKind,
    markdown: block.markdown,
    messageId: block.messageId,
    partId: block.partId,
    position: block.position,
  }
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
    const blocks = (candidate.data as { blocks?: unknown } | undefined)?.blocks
    if (!Array.isArray(blocks)) continue
    const partBlocks: ResponseBlock[] = []
    let malformed = false
    for (const raw of blocks) {
      const parsed = parseBlock(raw)
      if (!parsed) {
        malformed = true
        break
      }
      partBlocks.push(parsed)
    }
    // C-03 / AC-12: If any block in a response_blocks part is malformed, abandon
    // partial block decomposition for that part so <ReplyText /> renders the
    // complete canonical <MarkdownText /> without silently dropping prose.
    if (!malformed) {
      result.push(...partBlocks)
    }
  }
  return result.sort((left, right) => left.position - right.position)
}

/**
 * The settled blocks a message published for one of its text parts, in
 * order. Empty when the message carries none: the text is still streaming,
 * was cut short, or predates blocks.
 */
export function blocksForPart(
  parts: readonly unknown[],
  partId: string | undefined,
): ResponseBlock[] {
  if (!partId) return []
  return extractAllBlocks(parts).filter((block) => block.partId === partId)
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
  const blocks = running ? [] : blocksForPart(parts, partId)
  if (blocks.length === 0) {
    return (
      <div data-block-state="provisional" className="contents">
        <MarkdownText />
      </div>
    )
  }
  return (
    <div className="aui-response-blocks" data-source-part={partId}>
      {blocks.map((block) => {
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
            <TextMessagePartProvider text={block.markdown}>
              <MarkdownText />
            </TextMessagePartProvider>
          </div>
        )
      })}
    </div>
  )
}
