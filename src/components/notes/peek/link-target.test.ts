// SOURCING: bun:test over happy-dom anchors
import { expect, test } from 'bun:test'
import { firstBlocks, linkTargetOf } from './link-target'

const link = (html: string) => {
  document.body.innerHTML = html
  return document.body.querySelector('a, span')
}

test('reads a note link from its href with the fragment', () => {
  const target = linkTargetOf(
    link('<a href="/notes/abc#Next%20steps"><b>x</b></a>')!
      .firstChild as Element,
  )
  expect(target?.documentId).toBe('abc')
  expect(target?.fragment).toBe('Next steps')
})

test('reads the editor lane link from its data attributes', () => {
  const anchor = link(
    '<a class="note-link" data-note-link data-entry-id="doc:xyz" data-resolved="false">y</a>',
  )
  const target = linkTargetOf(anchor)
  expect(target?.documentId).toBe('xyz')
  expect(target?.resolved).toBe('false')
})

test('any other element is not a note link', () => {
  expect(linkTargetOf(link('<a href="https://a.b">z</a>'))).toBeUndefined()
  expect(linkTargetOf(null)).toBeUndefined()
})

test('firstBlocks takes the first blocks, or those from a heading or block id', () => {
  const md = '---\na: 1\n---\n# Top\n\none\n\n## Two\n\ntwo body\n\nlast ^end'
  expect(firstBlocks(md, undefined, 2)).toBe('# Top\n\none')
  expect(firstBlocks(md, 'Two', 2)).toBe('## Two\n\ntwo body')
  expect(firstBlocks(md, '^end')).toBe('last ^end')
})
