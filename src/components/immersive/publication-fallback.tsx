// SOURCING: React elements only (React escapes every string it renders), so
// the fallback is readable HTML from the server render with no script, no
// WebGPU and no frame. The notes path renders Theorem's own HTML in a frame;
// a fallback is author text, so it is read as a small, safe subset of Markdown
// (headings, lists, paragraphs) and every other mark stays as written text.
// Nothing here can emit a link, an attribute or raw HTML.
import type { ReactNode } from 'react'

export const FALLBACK_ID = 'publication-text'

type Block =
  | { kind: 'heading'; level: 2 | 3 | 4; text: string }
  | { kind: 'list'; ordered: boolean; items: Array<string> }
  | { kind: 'paragraph'; text: string }

const HEADING = /^(#{1,6})\s+(.*)$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBERED = /^\s*\d{1,9}[.)]\s+(.*)$/

/** A chunk whose every line is a list item, as a list. */
function listOf(lines: Array<string>): Block | null {
  for (const [pattern, ordered] of [
    [BULLET, false],
    [NUMBERED, true],
  ] as const) {
    if (lines.every((line) => pattern.test(line)))
      return {
        kind: 'list',
        ordered,
        items: lines.map((line) => pattern.exec(line)![1]!.trim()),
      }
  }
  return null
}

/** Fallback text as blocks: blank lines separate them; nothing is interpreted beyond that. */
export function fallbackBlocks(text: string): Array<Block> {
  const blocks: Array<Block> = []
  for (const chunk of text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = chunk.split('\n').filter((line) => line.trim() !== '')
    if (lines.length === 0) continue
    const heading = lines.length === 1 ? HEADING.exec(lines[0]!.trim()) : null
    if (heading) {
      const depth = heading[1]!.length
      blocks.push({
        kind: 'heading',
        level: depth <= 1 ? 2 : depth === 2 ? 3 : 4,
        text: heading[2]!.trim(),
      })
      continue
    }
    const list = listOf(lines)
    if (list) {
      blocks.push(list)
      continue
    }
    blocks.push({
      kind: 'paragraph',
      text: lines.map((line) => line.trim()).join(' '),
    })
  }
  return blocks
}

function FallbackBlock({ block }: { block: Block }): ReactNode {
  if (block.kind === 'heading') {
    const Heading = `h${block.level}` as const
    return (
      <Heading className="mt-8 font-heading text-lg font-semibold">
        {block.text}
      </Heading>
    )
  }
  if (block.kind === 'list') {
    const List = block.ordered ? 'ol' : 'ul'
    return (
      <List
        className={`mt-4 flex flex-col gap-1 pl-6 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
      >
        {block.items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </List>
    )
  }
  return <p className="mt-4 leading-relaxed">{block.text}</p>
}

/**
 * A publication's title, description and fallback text, as the server renders
 * it: the page's whole meaning with JavaScript off or no runtime to run it.
 */
export function PublicationFallback({
  title,
  description,
  text,
  revision,
  notice,
}: {
  title: string
  description: string
  text: string
  /** The revision shown, so a reader can tell which version this is. */
  revision?: string
  /** Said above the text, when the interactive version cannot run here. */
  notice?: ReactNode
}) {
  return (
    <article
      id={FALLBACK_ID}
      tabIndex={-1}
      aria-labelledby={`${FALLBACK_ID}-title`}
      className="mx-auto w-full max-w-2xl px-4 py-12 outline-none"
    >
      <h1
        id={`${FALLBACK_ID}-title`}
        className="font-heading text-2xl font-semibold text-balance"
      >
        {title}
      </h1>
      {description && (
        <p className="mt-3 text-base text-muted-foreground">{description}</p>
      )}
      {notice}
      <div className="mt-6">
        {fallbackBlocks(text).map((block, index) => (
          <FallbackBlock key={index} block={block} />
        ))}
      </div>
      {revision && (
        <p className="mt-12 text-xs break-all text-muted-foreground">
          Published with Theorem. Version {revision}
        </p>
      )}
    </article>
  )
}

/** A page with nothing to show but why: no publication, a failed read. */
export function PublicationUnavailable({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background px-4 text-center text-foreground">
      <h1 className="font-heading text-xl font-medium">{title}</h1>
      <div className="max-w-md text-sm text-muted-foreground">{children}</div>
    </main>
  )
}
