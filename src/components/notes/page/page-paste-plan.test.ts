// SOURCING: ./page-paste-plan and ./page-paste-write, read against a page the sync test server seeds.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createBlock, pageCapabilities, trashBlock } from '@theorem/automerge-editorjs'
import type { SelectionTarget } from 'editorjs-cn/controller'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { seedPage } from '@/lib/sync/automerge/test-pages'
import type { NoteEngineDocument } from '../engine/document'
import { noteHrefForTag, noteHrefForTarget } from '@/lib/pages/inline-syntax'
import {
  clipboardHasFiles,
  decidePaste,
  focusedBlockOf,
  isEmptyTextLine,
  looksLikeStructuredMarkdown,
  nearestLiveBlock,
  placementOf,
  selectedSpan,
} from './page-paste-plan'
import { placeUploaded } from './page-paste-write'

const capabilities = pageCapabilities(registrationJson)
const page = seedPage('p1', 'Hello world')
const caret = (offset: number): SelectionTarget => ({
  kind: 'caret',
  documentId: 'd',
  revision: 'r',
  unit: 'utf16',
  at: { blockId: 'p1', offset },
})
const range = (start: number, end: number): SelectionTarget => ({
  kind: 'range',
  documentId: 'd',
  revision: 'r',
  unit: 'utf16',
  start: { blockId: 'p1', offset: start },
  end: { blockId: 'p1', offset: end },
})
const decide = (plain: string, selection: SelectionTarget | null) =>
  decidePaste({ plain, selection, focusedId: 'p1', page, capabilities })

describe('what a paste means', () => {
  test('a line of prose is left to the editor', () => {
    expect(decide('just some words', caret(0)).kind).toBe('native')
    expect(decide('   ', caret(0)).kind).toBe('native')
  })

  test('plain lines are a block each, written to the page once, and what is blank between them is dropped', () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `Line ${i + 1}: the quick brown fox`)
    const decision = decide(lines.join('\r\n'), caret(3))
    expect(decision.kind).toBe('blocks')
    expect(decision.kind === 'blocks' && decision.specs.map((spec) => [spec.kind, spec.text])).toEqual(
      lines.map((text) => ['paragraph', text]),
    )
    const spaced = decide('one\n   \ntwo', range(0, 5))
    expect(spaced).toMatchObject({ kind: 'blocks', over: { start: 0, end: 5 } })
    expect(spaced.kind === 'blocks' && spaced.specs.map((spec) => spec.text)).toEqual(['one', 'two'])
    // A line is the editor's, and so is a line with blank ones after it.
    expect(decide('one\n  \n', caret(0)).kind).toBe('native')
  })

  test('a line with [[Note]] or #tag in it is written as the links typing them makes, at the caret or over the selection', () => {
    const decision = decide('see [[Road|the road]] #trip', caret(3))
    expect(decision).toMatchObject({ kind: 'inline', blockId: 'p1', over: null })
    expect(decision.kind === 'inline' && decision.pieces).toEqual([
      'see ',
      { display: 'the road', href: noteHrefForTarget('Road') },
      ' ',
      { display: '#trip', href: noteHrefForTag('trip') },
    ])
    expect(decide('#trip', range(0, 5))).toMatchObject({ kind: 'inline', over: { start: 0, end: 5 } })
    // Plain words, a number and a word with a hash in it stay the editor's.
    for (const plain of ['no links here', '#2026', 'C#sharp', 'a # b']) expect(decide(plain, caret(0)).kind).toBe('native')
  })

  test('an address becomes a link at the caret, or over the selected text', () => {
    expect(decide('https://example.com/a', caret(3))).toMatchObject({ kind: 'link', blockId: 'p1' })
    expect(decide('https://example.com/a', range(0, 5))).toMatchObject({
      kind: 'link-selection',
      span: { blockId: 'p1', start: 0, end: 5 },
    })
  })

  test('Markdown of more than a line becomes blocks, and the selected text is what they replace', () => {
    const plain = '# Plan\n\n- one\n- two'
    const decision = decide(plain, range(2, 6))
    expect(decision).toMatchObject({ kind: 'blocks', after: 'p1', over: { start: 2, end: 6 } })
    expect(decision.kind === 'blocks' && decision.specs.map((spec) => spec.kind)).toEqual(['heading', 'list'])
  })

  test('one line copied with its formatting keeps the marks it can hold, and nothing else from the markup', () => {
    const rich = (html: string, plain: string, selection: SelectionTarget | null = caret(0)) =>
      decidePaste({ plain, html, selection, focusedId: 'p1', page, capabilities })
    const decision = rich(
      '<meta charset="utf-8"><b>bold</b> and <i>it</i> <a href="https://example.com/a" onclick="x()">link</a>',
      'bold and it link',
    )
    expect(decision).toMatchObject({ kind: 'rich', blockId: 'p1', text: 'bold and it link', over: null })
    expect(decision.kind === 'rich' && decision.marks).toEqual([
      { name: 'bold', value: true, start: 0, end: 4 },
      { name: 'italic', value: true, start: 9, end: 11 },
      { name: 'link', value: 'https://example.com/a', start: 12, end: 16 },
    ])
    // A link the page may not follow is text; a mark the markup only claims (data-mark) is not one.
    expect(rich('<a href="javascript:alert(1)">bad</a>', 'bad').kind).toBe('native')
    expect(rich('<span data-mark="mention" data-value="&quot;x&quot;">who</span>', 'who').kind).toBe('native')
    // Markup that says other words than the plain text does is not taken for it.
    expect(rich('<b>other</b>', 'bold').kind).toBe('native')
    // No markup, or none that marks anything: the editor's own paste.
    expect(rich('<span style="color:red">plain</span>', 'plain').kind).toBe('native')
    expect(decide('plain', caret(0)).kind).toBe('native')
    expect(rich('<b>over</b>', 'over', range(2, 5))).toMatchObject({ kind: 'rich', over: { start: 2, end: 5 } })
  })

  test('paragraphs set apart by blank lines, formatted in the markup beside them, keep their bold and links; Markdown syntax still wins', () => {
    const two = '<p>one <b>bold</b></p><p>two <a href="https://example.com/a">link</a></p>'
    const formatted = decidePaste({ plain: 'one bold\n\ntwo link', html: two, selection: null, focusedId: 'p1', page, capabilities })
    expect(formatted.kind === 'blocks' && formatted.specs.map((spec) => spec.marks?.map((mark) => mark.mark))).toEqual([['bold'], ['link']])
    const syntax = decidePaste({ plain: '# Title\n\nbody', html: '<h1>Title</h1><p>body</p>', selection: null, focusedId: 'p1', page, capabilities })
    expect(syntax.kind === 'blocks' && syntax.specs.map((spec) => spec.kind)).toEqual(['heading', 'paragraph'])
  })

  describe('a copy from Docs, Word or a web page', () => {
    const rich = (html: string, plain: string, selection: SelectionTarget | null = caret(0)) =>
      decidePaste({ plain, html, selection, focusedId: 'p1', page, capabilities })
    const marksOf = (decision: ReturnType<typeof rich>) => (decision.kind === 'rich' ? decision.marks : [])

    test("Google Docs' wrapper, bold by tag and not by look, does not bold the line", () => {
      const docs =
        '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><span style="font-weight:400">plain words here</span></b>'
      expect(rich(docs, 'plain words here').kind).toBe('native')
      // The same wrapper round a real bold and a real italic word.
      const mixed =
        '<b style="font-weight:normal;" id="docs-internal-guid-9"><span style="font-weight:400">some </span><span style="font-weight:700">bold</span><span style="font-weight:400"> and </span><span style="font-style:italic">slanted</span></b>'
      expect(marksOf(rich(mixed, 'some bold and slanted'))).toEqual([
        { name: 'bold', value: true, start: 5, end: 9 },
        { name: 'italic', value: true, start: 14, end: 21 },
      ])
    })

    test('a style that says bold, italic, underline or struck through is those marks, where no tag does', () => {
      const marks = (html: string, plain: string) => marksOf(rich(html, plain)).map((m) => `${m.name} ${m.start}-${m.end}`)
      expect(marks('<span style="font-weight:bold">ab</span>', 'ab')).toEqual(['bold 0-2'])
      expect(marks('<span style="font-weight: 600">ab</span>', 'ab')).toEqual(['bold 0-2'])
      expect(marks('<span style="font-style: italic">ab</span>', 'ab')).toEqual(['italic 0-2'])
      expect(marks('<span style="text-decoration:underline">ab</span>', 'ab')).toEqual(['underline 0-2'])
      expect(marks('<span style="text-decoration-line:line-through">ab</span>', 'ab')).toEqual(['strike 0-2'])
      // A tag and its own style: a style that undoes the tag wins; one that agrees changes nothing.
      expect(marks('<b style="font-weight:bold">ab</b>', 'ab')).toEqual(['bold 0-2'])
      expect(marks('<i style="font-style:normal">ab</i>cd', 'abcd')).toEqual([])
      expect(marks('<span style="font-weight:400">ab</span>', 'ab')).toEqual([])
    })

    test('a link is kept only as a whole address with a host, the words always stay', () => {
      const links = (href: string) => marksOf(rich(`<a href="${href}">link</a>`, 'link')).filter((m) => m.name === 'link').map((m) => m.value)
      for (const good of ['https://example.com/a?b=1#c', 'HTTP://X.COM', 'mailto:a@b.co', 'tel:+15551234567']) {
        expect(links(good)).toEqual([good])
      }
      for (const bad of ['https://', 'https:///', 'http://exa mple.com/a b', 'https://ex ample', '//evil.example', 'mailto:', '/relative', '#frag', 'javascript:alert(1)', ' java\nscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'blob:x', '']) {
        const decision = rich(`<a href="${bad.replace(/\n/g, '&#10;')}">link</a>`, 'link')
        expect(marksOf(decision).filter((m) => m.name === 'link')).toEqual([])
        // The words are still pasted as they were (the editor's plain paste, with none of the markup).
        expect(decision.kind).toBe('native')
      }
    })

    test('an address that cannot be decoded is words, and never throws', () => {
      for (const bad of ['mailto:a%@b.co', 'mailto:%E0%A4%A@b.co', 'https://example.com/%']) {
        expect(() => rich(`<a href="${bad}">link</a>`, 'link')).not.toThrow()
      }
      expect(marksOf(rich('<a href="mailto:a%@b.co">link</a>', 'link'))).toEqual([])
      // One with an escape that decodes is still an address.
      expect(marksOf(rich('<a href="mailto:a%2Bb@c.co">link</a>', 'link')).map((m) => m.value)).toEqual(['mailto:a%2Bb@c.co'])
    })

    test('links typed and wiki links are not narrowed by that', () => {
      const typed = decide('see [[Road|the road]] #trip', caret(3))
      expect(typed).toMatchObject({ kind: 'inline' })
      expect(decide('https://example.com/a', caret(3)).kind).toBe('link')
    })
  })

  test('one line of text with Markdown marks in it is left to the editor', () => {
    expect(decide('hello **world**', caret(0)).kind).toBe('native')
  })

  test('in a code block nothing is intercepted', () => {
    const code = A.change(page, (doc) => {
      createBlock(doc, 'k', { kind: 'code', text: 'x' }, null, { at: 'last' })
    })
    expect(
      decidePaste({ plain: '# Title\n\nbody', selection: null, focusedId: 'k', page: code, capabilities }).kind,
    ).toBe('native')
  })
})

describe('files beside text on the clipboard', () => {
  const table = '<table><tr><td>1</td><td>2</td></tr></table>'
  test('Excel, Word and PowerPoint put a picture of the copy beside its text: the text wins', () => {
    expect(clipboardHasFiles({ files: 1, plain: '1\t2', html: table })).toBe(false)
    expect(clipboardHasFiles({ files: 1, plain: 'Words', html: '<p>Words</p><img src="file:///tmp/x.png">' })).toBe(false)
  })
  test('a copied picture or file is a file: HTML that is only an image, no HTML, or a file copied in the Finder', () => {
    expect(clipboardHasFiles({ files: 1, plain: '', html: '<meta charset="utf-8"><img src="https://a.example/x.png">' })).toBe(true)
    expect(clipboardHasFiles({ files: 1, plain: '', html: '' })).toBe(true)
    // The Finder names the file as text and has no markup.
    expect(clipboardHasFiles({ files: 1, plain: 'photo.png', html: '' })).toBe(true)
    expect(clipboardHasFiles({ files: 0, plain: 'x', html: '<p>x</p>' })).toBe(false)
  })
})

describe('code copied from an editor or a terminal', () => {
  const asCode = (decision: ReturnType<typeof decidePaste>) =>
    decision.kind === 'blocks' ? decision.specs.map((spec) => [spec.kind, spec.text, spec.attrs]) : decision.kind
  const code = 'function f() {\n  if (x) {\n    return 1\n  }\n}\n'
  test('more than one line from VS Code or Cursor is a code block with its language and its spaces', () => {
    const html = '<meta charset=\'utf-8\'><div style="color:#ccc;font-family:Menlo, Monaco, monospace;white-space:pre;"><div><span>function f() {</span></div><div><span>  if (x) {</span></div></div>'
    expect(asCode(decidePaste({ plain: code, html, vscodeMode: 'typescript', selection: caret(0), focusedId: 'p1', page, capabilities }))).toEqual([
      ['code', 'function f() {\n  if (x) {\n    return 1\n  }\n}', { language: 'typescript' }],
    ])
    // Plain text editors say no language; one line is words.
    expect(asCode(decidePaste({ plain: 'a\n  b', html, vscodeMode: 'plaintext', selection: caret(0), focusedId: 'p1', page, capabilities }))).toEqual([['code', 'a\n  b', undefined]])
    expect(decidePaste({ plain: 'one line', html: html.replace(/<div><span> {2}if[^]*<\/div><\/div>$/, '</div>'), vscodeMode: 'typescript', selection: caret(0), focusedId: 'p1', page, capabilities }).kind).toBe('native')
    // Code that looks like Markdown is still code.
    expect(asCode(decidePaste({ plain: '# comment\n- item\n', html, vscodeMode: 'python', selection: caret(0), focusedId: 'p1', page, capabilities }))[0]).toEqual(['code', '# comment\n- item', { language: 'python' }])
  })
  test('a preformatted monospace copy that is that alone is a code block too', () => {
    const html = '<div style="font-family: Consolas, monospace; white-space: pre-wrap;"><div>$ ls</div><div>  total 4</div></div>'
    expect(asCode(decidePaste({ plain: '$ ls\n  total 4', html, selection: caret(0), focusedId: 'p1', page, capabilities }))).toEqual([['code', '$ ls\n  total 4', undefined]])
    // A paragraph of prose in a pre-wrap box is not code: its lines are paragraphs.
    expect(asCode(decidePaste({ plain: 'some words\nmore words', html: '<div style="white-space:pre-wrap">some words\nmore words</div>', selection: caret(0), focusedId: 'p1', page, capabilities }))).toEqual([['paragraph', 'some words', undefined], ['paragraph', 'more words', undefined]])
  })
})

describe('where a file goes', () => {
  test('an image, a Markdown file, a PDF', () => {
    expect(placementOf(new File([''], 'a.png', { type: 'image/png' }), capabilities)).toBe('image')
    expect(placementOf(new File([''], 'notes.md'), capabilities)).toBe('markdown')
    expect(placementOf(new File([''], 'r.pdf', { type: 'application/pdf' }), capabilities)).toBe('attachment')
  })

  test('a line that is gone gives way to the line before it, then the one after, then the last', () => {
    const three = A.change(seedPage('a', 'A'), (doc) => {
      createBlock(doc, 'b', { kind: 'paragraph', text: 'B' }, null, { at: 'last' })
      createBlock(doc, 'c', { kind: 'paragraph', text: 'C' }, null, { at: 'last' })
    })
    const gone = A.change(three, (doc) => trashBlock(doc, 'b', '2026-01-01T00:00:00Z'))
    expect(nearestLiveBlock(gone, 'b')).toBe('a')
    expect(nearestLiveBlock(gone, 'a')).toBe('a')
    const firstGone = A.change(A.clone(three), (doc) => trashBlock(doc, 'a', '2026-01-01T00:00:00Z'))
    expect(nearestLiveBlock(firstGone, 'a')).toBe('b')
    expect(nearestLiveBlock(firstGone, null)).toBeNull()
    expect(nearestLiveBlock(firstGone, 'never-was')).toBe('c')
  })

  test('an owner that refuses the insert is reported, not ignored', () => {
    const refusing = {
      capabilities,
      session: { doc: page },
      owner: {
        insert: () => ({ status: 'refused', reason: 'read-only', message: 'This note is read-only.' }),
      },
    } as unknown as NoteEngineDocument
    expect(
      placeUploaded(refusing, new File([''], 'a.png', { type: 'image/png' }), 'upl', 'p1'),
    ).toEqual({ error: 'This note is read-only.' })
  })
})

describe('which line a paste is about', () => {
  const at = (blockId: string, offset: number) => ({ blockId, offset })
  const base = { documentId: 'd', revision: 'r', unit: 'utf16' as const }

  test('the block of a caret, a range or nothing at all', () => {
    expect(focusedBlockOf({ ...base, kind: 'caret', at: at('c', 1) })).toBe('c')
    expect(focusedBlockOf({ ...base, kind: 'range', start: at('s', 0), end: at('e', 2) })).toBe('s')
    expect(focusedBlockOf({ ...base, kind: 'block', blockIds: ['b'] })).toBeNull()
    expect(focusedBlockOf(null)).toBeNull()
    expect(focusedBlockOf(undefined)).toBeNull()
  })

  test('a selected span is one block, not empty; across blocks, empty or a caret it is none', () => {
    expect(selectedSpan({ ...base, kind: 'range', start: at('a', 2), end: at('a', 5) })).toEqual({
      blockId: 'a',
      start: 2,
      end: 5,
    })
    expect(selectedSpan({ ...base, kind: 'range', start: at('a', 2), end: at('b', 5) })).toBeNull()
    expect(selectedSpan({ ...base, kind: 'range', start: at('a', 4), end: at('a', 4) })).toBeNull()
    expect(selectedSpan({ ...base, kind: 'range', start: at('a', 5), end: at('a', 4) })).toBeNull()
    expect(selectedSpan({ ...base, kind: 'caret', at: at('a', 1) })).toBeNull()
    expect(selectedSpan(null)).toBeNull()
  })

  test('only a live text line with nothing but space in it gives way to a pasted block', () => {
    const line = (kind: string, text: string, trashed = false) => ({ kind, text, trashed })
    expect(isEmptyTextLine(capabilities, line('paragraph', ''))).toBe(true)
    expect(isEmptyTextLine(capabilities, line('paragraph', '  \n '))).toBe(true)
    expect(isEmptyTextLine(capabilities, line('paragraph', 'x'))).toBe(false)
    expect(isEmptyTextLine(capabilities, line('paragraph', '', true))).toBe(false)
    expect(isEmptyTextLine(capabilities, line('image', ''))).toBe(false)
    expect(isEmptyTextLine(capabilities, line('no-such-kind', ''))).toBe(false)
    expect(isEmptyTextLine(capabilities, undefined)).toBe(false)
  })

  test('what looks like Markdown of more than a line, and what does not', () => {
    for (const text of ['a\n\nb', 'a\r\n\r\nb', '# T', '###### T', '```js', '~~~', '> q', '- a', '* a', '+ a', '1. a', '---', '| a | b |', '$$', 'x\n- y'])
      expect(looksLikeStructuredMarkdown(text)).toBe(true)
    for (const text of ['plain', '#nospace', '-no', '1.no', '>no', '--', 'a | b', 'one\ntwo', 'price $5'])
      expect(looksLikeStructuredMarkdown(text)).toBe(false)
  })

  test('a paste is the editor\'s when nothing is focused or the text is a single plain paragraph', () => {
    const none = decidePaste({ plain: 'https://example.com/a', selection: null, focusedId: null, page, capabilities })
    expect(none.kind).toBe('native')
    // One list item is a block of its own, though it is one line; one plain line is not.
    expect(decide('- just one', caret(0)).kind).toBe('blocks')
    expect(decide('1. just one', caret(0)).kind).toBe('blocks')
    expect(decide('---', caret(0))).toMatchObject({ kind: 'blocks' })
    // Two paragraphs, even plain, are more than a line.
    expect(decide('one\n\ntwo', caret(0))).toMatchObject({ kind: 'blocks', after: 'p1' })
    // Math and mermaid blocks, like code, take the paste as text.
    for (const kind of ['math', 'mermaid']) {
      const held = A.change(A.clone(page), (doc) => createBlock(doc, 'm', { kind, text: 'x' }, null, { at: 'last' }))
      expect(decidePaste({ plain: '# T\n\nb', selection: null, focusedId: 'm', page: held, capabilities }).kind).toBe('native')
    }
  })

  test('a line that is gone gives way to a sibling in order, then its parent, and the last root skips what is trashed', () => {
    const nested = A.change(seedPage('r1', 'R1'), (doc) => {
      createBlock(doc, 'r2', { kind: 'paragraph', text: 'R2' }, null, { at: 'last' })
      createBlock(doc, 'r3', { kind: 'paragraph', text: 'R3' }, null, { at: 'last' })
      createBlock(doc, 'k1', { kind: 'paragraph', text: 'K1' }, 'r2', { at: 'last' })
      createBlock(doc, 'k2', { kind: 'paragraph', text: 'K2' }, 'r2', { at: 'last' })
    })
    const trash = (doc: typeof nested, ...ids: string[]) =>
      A.change(A.clone(doc), (d) => ids.forEach((id) => trashBlock(d, id, '2026-01-01T00:00:00Z')))
    // Between two siblings: the one before.
    expect(nearestLiveBlock(trash(nested, 'k2'), 'k2')).toBe('k1')
    // The first of its siblings: the one after.
    expect(nearestLiveBlock(trash(nested, 'k1'), 'k1')).toBe('k2')
    // The only child: the parent it was in.
    expect(nearestLiveBlock(trash(nested, 'k1', 'k2'), 'k2')).toBe('r2')
    // A root with nothing around it live: the last live root, trashed ones left out.
    expect(nearestLiveBlock(trash(nested, 'r1', 'r2', 'k1', 'k2'), 'r2')).toBe('r3')
    expect(nearestLiveBlock(trash(nested, 'r3', 'r2', 'k1', 'k2'), 'r2')).toBe('r1')
    expect(nearestLiveBlock(trash(nested, 'r1', 'r2', 'r3', 'k1', 'k2'), 'r2')).toBeNull()
    // A block that is live stays itself; an id the page never had is the last live root.
    expect(nearestLiveBlock(nested, 'k2')).toBe('k2')
    expect(nearestLiveBlock(nested, 'unknown')).toBe('r3')
  })

  test('siblings are ordered as the page shows them, not as they were made', () => {
    // 'x' is made last and put first: object order is a, x; the page shows x, a.
    const placed = A.change(seedPage('a', 'A'), (doc) => {
      createBlock(doc, 'x', { kind: 'paragraph', text: 'X' }, null, { at: 'first' })
      createBlock(doc, 'y', { kind: 'paragraph', text: 'Y' }, null, { at: 'last' })
    })
    const trash = (...ids: string[]) =>
      A.change(A.clone(placed), (d) => ids.forEach((id) => trashBlock(d, id, '2026-01-01T00:00:00Z')))
    // The page reads x, a, y. Taking out a: x is the one before it, though made after it.
    expect(nearestLiveBlock(trash('a'), 'a')).toBe('x')
    // Taking out x, the first: the one after it is a, though y was made after a.
    expect(nearestLiveBlock(trash('x'), 'x')).toBe('a')
    // The last block of the page is y, whatever was made last.
    expect(nearestLiveBlock(trash('a', 'x', 'y'), 'ghost')).toBeNull()
    expect(nearestLiveBlock(trash('x'), 'ghost')).toBe('y')
    const lastMade = A.change(A.clone(placed), (doc) => createBlock(doc, 'z', { kind: 'paragraph', text: 'Z' }, null, { at: 'first' }))
    expect(nearestLiveBlock(lastMade, 'ghost')).toBe('y')
  })

  test('a stale focus, and a lone paragraph with blank lines, are the editor\'s; lines of plain text are written at once', () => {
    expect(
      decidePaste({ plain: '# T\n\nb', selection: null, focusedId: 'ghost', page, capabilities }).kind,
    ).toBe('blocks')
    expect(decide('see [[Road]]\nnext line', caret(0))).toMatchObject({
      kind: 'blocks',
      after: 'p1',
      specs: [{ kind: 'paragraph', text: 'see [[Road]]' }, { kind: 'paragraph', text: 'next line' }],
    })
    expect(decide('hello\n\n', caret(0)).kind).toBe('native')
    expect(decide('# One heading', caret(0))).toMatchObject({ kind: 'blocks' })
  })
})
