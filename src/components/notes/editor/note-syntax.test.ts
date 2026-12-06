// SOURCING: bun:test over @milkdown/crepe with the Notes syntax plugins, as handlers/markdown/syntax.test.ts does for Vault.
import { describe, expect, test } from 'bun:test'
import { Crepe } from '@milkdown/crepe'
import { editorViewCtx } from '@milkdown/kit/core'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { obsidianMarkdownStyle } from '@/components/handlers/markdown/syntax'
import { noteSyntax } from './note-syntax'

async function load(markdown: string) {
  const root = document.createElement('div')
  document.body.append(root)
  const crepe = new Crepe({ root, defaultValue: markdown })
  crepe.editor.config(obsidianMarkdownStyle).use(noteSyntax)
  await crepe.create()
  const doc = crepe.editor.action((ctx) => ctx.get(editorViewCtx).state.doc)
  const out = crepe.getMarkdown()
  await crepe.destroy()
  root.remove()
  return { doc, out }
}

function nodes(doc: ProseNode, name: string) {
  const found: Array<Record<string, unknown>> = []
  doc.descendants((node) => {
    if (node.type.name === name) found.push(node.attrs)
  })
  return found
}

describe('wikilinks', () => {
  test('[[ is kept unescaped and read as a link', async () => {
    const md = 'See [[Project Alpha]] and [[Work/Plan|the plan]].\n'
    const { doc, out } = await load(md)
    expect(nodes(doc, 'wikiLink')).toEqual([
      { value: 'Project Alpha', alias: null },
      { value: 'Work/Plan', alias: 'the plan' },
    ])
    expect(out).toBe(md)
  })

  test('embed sizes and page fragments are kept', async () => {
    const md = '![[img.png|300]]\n\n![[paper.pdf#page=3]]\n'
    const { doc, out } = await load(md)
    expect(nodes(doc, 'wikiEmbed')).toEqual([
      { value: 'img.png', alias: '300' },
      { value: 'paper.pdf#page=3', alias: null },
    ])
    expect(out).toBe(md)
  })
})

describe('resizing an embed', () => {
  test('a new width is written as |<width>', async () => {
    const root = document.createElement('div')
    document.body.append(root)
    const crepe = new Crepe({ root, defaultValue: '![[img.png|300]]\n' })
    crepe.editor.config(obsidianMarkdownStyle).use(noteSyntax)
    await crepe.create()
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      view.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'wikiEmbed') return true
        view.dispatch(
          view.state.tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            alias: '360',
          }),
        )
        return false
      })
    })
    expect(crepe.getMarkdown()).toBe('![[img.png|360]]\n')
    await crepe.destroy()
    root.remove()
  })
})

describe('tags', () => {
  test('#tag and #a/b are kept unescaped, at the start of a line too', async () => {
    const md =
      '#research/ml notes on #ideas and #a/b.\n\nNo tag in C# or 2020#1 or #123.\n'
    const { doc, out } = await load(md)
    expect(nodes(doc, 'noteTag')).toEqual([
      { value: 'research/ml' },
      { value: 'ideas' },
      { value: 'a/b' },
    ])
    expect(out).toBe(md)
  })

  test('a heading is not a tag, and code is left alone', async () => {
    const md = '# Title\n\n`#code` and\n\n```\n#fence\n```\n'
    const { doc, out } = await load(md)
    expect(nodes(doc, 'noteTag')).toEqual([])
    expect(out).toBe(md)
  })
})

describe('footnotes', () => {
  test('two footnotes and a callout round trip byte for byte', async () => {
    const md = [
      'A claim[^1] and another[^note].',
      '',
      '> [!warning]- Watch out',
      '> Body text.',
      '',
      '[^1]: The first source.',
      '',
      '[^note]: The second source.',
      '',
    ].join('\n')
    const { doc, out } = await load(md)
    expect(nodes(doc, 'footnote_reference')).toEqual([
      { label: '1' },
      { label: 'note' },
    ])
    expect(nodes(doc, 'footnote_definition')).toEqual([
      { label: '1' },
      { label: 'note' },
    ])
    expect(nodes(doc, 'callout')).toHaveLength(1)
    expect(out).toBe(md)
  })
})
