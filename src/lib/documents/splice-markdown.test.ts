// SOURCING: bun:test over splice-markdown, with mdast-util-to-markdown (GFM)
// standing in for an editor that rewrites Markdown as it reads it, the way
// Milkdown's remark serializer does: list markers, emphasis, fences and
// spacing come back in its own style.
import { describe, expect, test } from 'bun:test'
import { gfmToMarkdown } from 'mdast-util-gfm'
import { toMarkdown } from 'mdast-util-to-markdown'
import { parseMarkdown } from '@/lib/blocks/format'
import { spliceMarkdown } from './splice-markdown'

const normalize = (markdown: string) =>
  toMarkdown(parseMarkdown(markdown), { extensions: [gfmToMarkdown()] })

/** What the editor would hand on after `edit`, and what the splice saves. */
function save(source: string, edit: (own: string) => string) {
  const own = normalize(source)
  const next = edit(own)
  return { own, next, saved: spliceMarkdown({ source, own, next, normalize }) }
}

const SOURCE = [
  '# Field notes',
  '',
  '* starred bullet',
  '* second   item',
  '',
  'First paragraph, *emphasis*.',
  '',
  '~~~python',
  'print("tilde")',
  '~~~',
  '',
  'Second paragraph.',
  '',
  '***',
  '',
  'Last paragraph with __strong__.',
  '',
].join('\n')

describe('spliceMarkdown', () => {
  test('a save with no edit keeps the bytes', () => {
    const { saved } = save(SOURCE, (own) => own)
    expect(saved).toBe(SOURCE)
  })

  test('the stand-in rewrites blocks an edit never touched', () => {
    // The premise: the editor's own writing differs all over.
    expect(normalize(SOURCE)).not.toBe(SOURCE)
  })

  test('a paragraph edit rewrites only that paragraph', () => {
    const { saved } = save(SOURCE, (own) =>
      own.replace('Second paragraph.', 'Second paragraph, edited.'),
    )
    expect(saved).toBe(
      SOURCE.replace('Second paragraph.', 'Second paragraph, edited.'),
    )
  })

  test('an added block goes after the block before it; one added first goes first', () => {
    const added = save(SOURCE, (own) =>
      own.replace('Second paragraph.', 'Second paragraph.\n\nA new one.'),
    )
    expect(added.saved).toBe(
      SOURCE.replace('Second paragraph.', 'Second paragraph.\n\nA new one.'),
    )
    const first = save(SOURCE, (own) => `Before everything.\n\n${own}`)
    expect(first.saved).toBe(`Before everything.\n\n${SOURCE}`)
  })

  test('a removed block takes its space with it', () => {
    const { saved } = save(SOURCE, (own) =>
      own.replace('Second paragraph.\n\n', ''),
    )
    expect(saved).toBe(SOURCE.replace('Second paragraph.\n\n', ''))
    const firstGone = save(SOURCE, (own) =>
      own.replace('# Field notes\n\n', ''),
    )
    expect(firstGone.saved).toBe(SOURCE.replace('# Field notes\n\n', ''))
  })

  test('CRLF files stay CRLF, the new text included', () => {
    const crlf = SOURCE.replace(/\n/g, '\r\n')
    const { saved } = save(crlf, (own) =>
      own.replace('Second paragraph.', 'Second\nparagraph.'),
    )
    expect(saved).toBe(
      crlf.replace('Second paragraph.', 'Second\r\nparagraph.'),
    )
  })

  test('a fence whose code changed keeps the info string it was written with', () => {
    const source = '```ts title="a.ts" {1,3}\nconst a = 1\n```\n\nText.\n'
    // The editor keeps only the language, as Milkdown does.
    const own = '```ts\nconst a = 1\n```\n\nText.\n'
    const next = '```ts\nconst a = 2\n```\n\nText.\n'
    const withoutMeta = (markdown: string) =>
      normalize(markdown).replace(/^```ts .*$/m, '```ts')
    expect(spliceMarkdown({ source, own, next, normalize: withoutMeta })).toBe(
      '```ts title="a.ts" {1,3}\nconst a = 2\n```\n\nText.\n',
    )
  })

  test('a reference definition the editor drops stays in the file', () => {
    const source =
      'See [the docs][docs].\n\n[docs]: https://example.com\n\nTail.\n'
    // Milkdown reads definitions into the links and writes none back.
    const own = 'See [the docs](https://example.com).\n\nTail.\n'
    const next = 'See [the docs](https://example.com).\n\nTail, edited.\n'
    const dropDefinitions = (markdown: string) =>
      normalize(markdown)
        .replace(/\[the docs\]\[docs\]/, '[the docs](https://example.com)')
        .replace(/\n\[docs\]: .*\n/, '')
    expect(
      spliceMarkdown({ source, own, next, normalize: dropDefinitions }),
    ).toBe(source.replace('Tail.', 'Tail, edited.'))
  })

  test('a #tag at the start of a line keeps its spelling when it reads the same', () => {
    const source = 'Intro.\n\n#tag and text\n'
    const { saved } = save(source, (own) =>
      own.replace('\\#tag and text', '\\#tag and more text'),
    )
    expect(saved).toBe('Intro.\n\n#tag and more text\n')
  })

  test('an edited paragraph keeps the spelling the edit did not touch', () => {
    const source =
      'Intro.\n\nA bare https://example.org/b link and __strong__.\n'
    const { saved } = save(source, (own) =>
      own.replace('.\n', ', edited.\n').replace('link and', 'link, and'),
    )
    expect(saved).toBe(
      'Intro, edited.\n\nA bare https://example.org/b link, and __strong__.\n',
    )
  })

  test('blocks that do not line up save the editor text', () => {
    const own = 'One.\n\nTwo.\n'
    const next = 'One.\n\nTwo, edited.\n'
    // A source with a block the editor merged away.
    const source = 'One.\n\n- a\n\nTwo.\n'
    expect(spliceMarkdown({ source, own, next, normalize })).toBe(next)
  })

  test('a splice that would not read back as the editor shows saves the editor text', () => {
    const { own, next } = save(SOURCE, (o) =>
      o.replace('Second paragraph.', 'Changed.'),
    )
    const elsewhere = () => 'something else\n'
    expect(
      spliceMarkdown({ source: SOURCE, own, next, normalize: elsewhere }),
    ).toBe(next)
  })
})
