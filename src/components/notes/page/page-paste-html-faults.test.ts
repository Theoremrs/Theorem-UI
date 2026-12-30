// Faults found in the markup reader and the paste decision by an independent check: each test states the right behaviour.
import { describe, expect, test } from 'bun:test'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { seedPage } from '@/lib/sync/automerge/test-pages'
import { decidePaste } from './page-paste-plan'
import { htmlBlocks } from './page-paste-html'

const capabilities = pageCapabilities(registrationJson)
const page = seedPage('p1', 'Hello world')
const caret = { kind: 'caret', documentId: 'd', revision: 'r', unit: 'utf16', at: { blockId: 'p1', offset: 3 } } as const
const decide = (plain: string, html: string) => decidePaste({ plain, html, selection: caret, focusedId: 'p1', page, capabilities })
const texts = (html: string) => (htmlBlocks(html, capabilities) ?? []).map((s) => s.text)

describe('faults', () => {
  test('F-A a copied list of several items (and nothing else) is pasted as a list, ticks kept', () => {
    const d = decide('one\ntwo\nthree', '<ul><li>one</li><li>two</li><li>three</li></ul>')
    expect(d.kind === 'blocks' ? d.specs.map((s) => s.kind) : d.kind).toEqual(['list'])
  })
  test('F-A2 a copied checklist alone keeps its boxes and ticks', () => {
    const d = decide('a\nb\nc', '<ul><li><input type="checkbox">a</li><li><input type="checkbox" checked>b</li><li><input type="checkbox">c</li></ul>')
    expect(d.kind === 'blocks' ? d.specs.map((s) => s.kind) : d.kind).toEqual(['checklist'])
  })
  test('F-B words in separate runs, each with its own space, read with one space between them (as a browser shows them)', () => {
    expect(texts('<p>Hello <b>big </b> world</p>')).toEqual(['Hello big world'])
    expect(texts('<p>one <!-- c --> two</p>')).toEqual(['one two'])
    expect(texts('<p><span>a </span><span> b</span></p>')).toEqual(['a b'])
  })
  test('F-C a table caption is not lost', () => {
    expect(texts('<table><caption>Sales 2026</caption><tr><td>a</td></tr></table>').join('|')).toContain('Sales 2026')
  })
  test('F-E the words of script, style and noscript elements that stand inside a line are not pasted (they are dropped when they stand between blocks)', () => {
    expect(texts('<p>Hello <script>window.secret = "token-123"</script>world</p>')).toEqual(['Hello world'])
    expect(texts('<div>Title <style>.a{color:red}</style>text</div>')).toEqual(['Title text'])
    expect(texts('<p>Seen <span><noscript>enable javascript</noscript></span>text</p>')).toEqual(['Seen text'])
    expect(texts('<table><tr><td>cell<style>.a{}</style></td></tr></table>').join('|')).not.toContain('.a{}')
  })
})
