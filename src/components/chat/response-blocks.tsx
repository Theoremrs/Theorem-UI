import type { FC } from 'react'
import { TextMessagePartProvider, useAuiState } from '@assistant-ui/react'
import { MarkdownText } from '../assistant-ui/elements/markdown-text'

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
 * The settled blocks a message published for one of its text parts, in
 * order. Empty when the message carries none: the text is still streaming,
 * was cut short, or predates blocks.
 */
export function blocksForPart(
  parts: readonly unknown[],
  partId: string | undefined,
): ResponseBlock[] {
  if (!partId) return []
  for (const part of parts) {
    if (typeof part !== 'object' || part === null) continue
    const candidate = part as { type?: unknown; name?: unknown; data?: unknown }
    if (candidate.type !== 'data' || candidate.name !== RESPONSE_BLOCKS_PART) {
      continue
    }
    const blocks = (candidate.data as { blocks?: unknown } | undefined)?.blocks
    if (!Array.isArray(blocks)) return []
    return blocks
      .map(parseBlock)
      .filter(
        (block): block is ResponseBlock =>
          block !== undefined && block.partId === partId,
      )
      .sort((left, right) => left.position - right.position)
  }
  return []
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
      {blocks.map((block) => (
        <div
          key={block.blockId}
          data-block-id={block.blockId}
          data-block-revision={block.revisionId}
          data-block-kind={block.kind}
          data-block-message={block.messageId}
          data-block-state="settled"
        >
          <TextMessagePartProvider text={block.markdown}>
            <MarkdownText />
          </TextMessagePartProvider>
        </div>
      ))}
    </div>
  )
}
