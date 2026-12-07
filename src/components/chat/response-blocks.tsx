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
    for (const raw of blocks) {
      const parsed = parseBlock(raw)
      if (parsed) result.push(parsed)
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
        const isSelected = xanadu.selectedBlockIds.has(block.blockId)
        return (
          <div
            key={block.blockId}
            draggable={xanadu.enabled}
            onDragStart={(event) => {
              if (!xanadu.enabled) return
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
            data-block-id={block.blockId}
            data-block-revision={block.revisionId}
            data-block-kind={block.kind}
            data-block-message={block.messageId}
            data-block-state="settled"
            data-block-trace={isTraced ? 'moved' : undefined}
            data-block-selected={isSelected ? 'true' : undefined}
            tabIndex={isTraced ? 0 : undefined}
            className={
              isTraced
                ? 'group/block aui-response-block-trace cursor-grab active:cursor-grabbing'
                : isSelected
                  ? 'group/block aui-response-block-selected cursor-grab active:cursor-grabbing'
                  : xanadu.enabled
                    ? 'group/block cursor-grab active:cursor-grabbing'
                    : 'group/block'
            }
          >
            <TextMessagePartProvider text={block.markdown}>
              <MarkdownText />
            </TextMessagePartProvider>
            {xanadu.enabled && (
              <div
                data-slot="xanadu-block-actions"
                className={
                  isTraced || isSelected
                    ? 'mt-1.5 flex flex-wrap items-center gap-3 text-xs text-ink-muted'
                    : 'mt-1 flex flex-wrap items-center gap-3 text-xs text-ink-muted opacity-0 transition-opacity group-hover/block:opacity-100 group-focus-within/block:opacity-100'
                }
              >
                {traces.map((trace) => (
                  <button
                    key={trace.placementId}
                    type="button"
                    data-slot="xanadu-trace-link"
                    data-destination-thread={trace.destinationThreadId}
                    onClick={() => xanadu.onNavigateDestination?.(trace)}
                    className="inline-flex items-center gap-1.5 text-ink-muted transition-colors hover:text-ink"
                  >
                    <span aria-hidden="true">⑂</span>
                    <span>
                      {trace.destinationTitle &&
                      trace.destinationTitle !== 'Seeded discussion'
                        ? `Developed in ${trace.destinationTitle}`
                        : 'Developed elsewhere'}
                    </span>
                  </button>
                ))}
                {xanadu.onMoveToMargin && (
                  <button
                    type="button"
                    data-drag-handle="response-block"
                    aria-label="Pull block out to a thread"
                    onClick={() => xanadu.onMoveToMargin?.(block)}
                    className={
                      isTraced
                        ? 'opacity-0 transition-opacity hover:text-ink group-hover/block:opacity-100 group-focus-within/block:opacity-100'
                        : 'transition-colors hover:text-ink'
                    }
                  >
                    Pull out to thread
                  </button>
                )}
                {xanadu.onToggleSelectSeed && (
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label="Select block for discussion"
                    onClick={() => xanadu.onToggleSelectSeed?.(block)}
                    className={
                      isSelected
                        ? 'font-medium text-[#d4b67f]'
                        : isTraced
                          ? 'opacity-0 transition-opacity hover:text-ink group-hover/block:opacity-100 group-focus-within/block:opacity-100'
                          : 'transition-colors hover:text-ink'
                    }
                  >
                    {isSelected ? 'Selected' : 'Combine'}
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
