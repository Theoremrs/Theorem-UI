'use client'

import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { visibleTextBlocks } from '@/lib/theorem/visible-text'
import type { VisibleTextPart } from '@/lib/theorem/visible-text'

function renderParts(parts: readonly VisibleTextPart[]): ReactNode {
  if (parts.length === 1 && parts[0]?.kind === 'text') {
    return parts[0].text
  }
  return parts.map((part, index) =>
    part.kind === 'code' ? (
      <span
        key={index}
        data-slot="unseen-char"
        className="mx-0.5 inline-block rounded-sm border border-current/35 bg-current/15 px-1 align-baseline font-mono text-[0.85em] leading-snug"
      >
        {part.text}
      </span>
    ) : (
      part.text
    ),
  )
}

/**
 * Renders untrusted text for approval and review surfaces so hidden, blank,
 * control, and text-reordering characters appear as distinctly framed
 * `⟨U+XXXX⟩` marks while preserving line breaks and copy fidelity.
 *
 * Text up to 16 KB renders in one uncut inline piece. Longer text splits into
 * lazily laid-out blocks (`content-visibility: auto`) only at existing `\n`
 * boundaries (replacing that `\n`), or mid-line between graphemes only when a
 * single line exceeds 64 KB (marked with a dim, non-selectable
 * `⟨line continues⟩` indicator).
 */
export function VisibleText({ text }: { text: string }) {
  const blocks = useMemo(() => visibleTextBlocks(text), [text])
  if (blocks.length === 0) return null
  if (blocks.length === 1) {
    return <>{renderParts(blocks[0]!.parts)}</>
  }
  return (
    <>
      {blocks.map((block, blockIndex) => (
        <span
          key={blockIndex}
          data-slot="visible-text-block"
          className="block"
          style={{
            contentVisibility: 'auto',
            containIntrinsicSize: 'auto 24rem',
          }}
        >
          {renderParts(block.parts)}
          {block.continuesToNext ? (
            <span
              data-slot="line-continues"
              aria-hidden="true"
              className="text-ink-muted mx-1 font-mono text-[0.75em] opacity-70 select-none"
            >
              ⟨line continues⟩
            </span>
          ) : null}
        </span>
      ))}
    </>
  )
}
