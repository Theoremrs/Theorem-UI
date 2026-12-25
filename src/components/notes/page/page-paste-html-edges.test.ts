// What the markup reader and the paste decision do at their edges, stated as it should be (found by mutation: each line was changed and a test had to notice).
import { describe, expect, test } from 'bun:test'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { seedPage } from '@/lib/sync/automerge/test-pages'
import { decidePaste, clipboardHasFiles } from './page-paste-plan'
import { htmlBlocks } from './page-paste-html'

const capabilities = pageCapabilities(registrationJson)
const page = seedPage('p1', 'Hello world')
const caret = { kind: 'caret', documentId: 'd', revision: 'r', unit: 'utf16', at: { blockId: 'p1', offset: 3 } } as const
const rows = (html: string) =>
  (htmlBlocks(html, capabilities) ?? []).map((spec) => ({
    kind: spec.kind,
    text: spec.text,
    ...(spec.attrs === undefined ? {} : { attrs: spec.attrs }),
    ...(spec.marks === undefined ? {} : { marks: spec.marks.map((m) => `${m.mark} ${m.start}-${m.end}${m.value === true ? '' : ` ${String(m.value)}`}`) }),
  }))
const decide = (plain: string, html: string, more: object = {}) => decidePaste({ plain, html, selection: caret, focusedId: 'p1', page, capabilities, ...more })

describe('html blocks: what the first tests left open', () => {
  test('a mark after leading white space is at the words, not the space', () => {
    expect(rows('<p> <b>bold</b> tail</p>')).toEqual([{ kind: 'paragraph', text: 'bold tail', marks: ['bold 0-4'] }])
    expect(rows('<p>   <i>x</i></p>')[0]).toMatchObject({ text: 'x', marks: ['italic 0-1'] })
  })
  test('a heading that is wholly bold keeps no bold mark; a part of it does', () => {
    expect(rows('<h2><b>All</b></h2>')[0]).toEqual({ kind: 'heading', text: 'All', attrs: { level: 2 } })
    expect(rows('<h2>One <b>part</b></h2>')[0]).toMatchObject({ marks: ['bold 4-8'] })
    expect(rows('<h2> <b>All</b> </h2>')[0]).toEqual({ kind: 'heading', text: 'All', attrs: { level: 2 } })
  })
  test('marks in the later items of a list sit in their own item', () => {
    expect(rows('<ul><li>aa</li><li>b<b>cc</b></li><li><i>d</i>e</li></ul>')[0]).toMatchObject({ kind: 'list', text: 'aa\nbcc\nde', marks: ['bold 4-6', 'italic 7-8'] })
  })
  test('a list inside a list as a direct child (ol and ul), and an item with two paragraphs or divs', () => {
    expect(rows('<ul><li>a</li><ol><li>b</li></ol><li>c</li></ul>')[0]).toMatchObject({ text: 'a\nb\nc' })
    expect(rows('<ol><li>a<ol><li>b</li></ol></li></ol>')[0]).toMatchObject({ text: 'a\nb' })
    expect(rows('<ul><li><div>one</div><div>two</div></li><li><p>x</p><p>y</p></li></ul>')[0]).toMatchObject({ text: 'one two\nx y' })
  })
  test('a checklist: an empty ticked item stays; ticks are kept for exactly the ticked lines; none ticked has no flags', () => {
    expect(rows('<ul><li><input type="checkbox" checked></li><li><input type="checkbox">b</li></ul>')[0]).toMatchObject({ kind: 'checklist', text: '\nb', attrs: { checked: [true, false] } })
    expect(rows('<ul><li><input type="checkbox">a</li><li><input type="checkbox">b</li></ul>')[0]).toEqual({ kind: 'checklist', text: 'a\nb' })
    expect(rows('<ul><li><input type="checkbox">a</li><li><input type="checkbox" checked>b</li></ul>')[0]).toMatchObject({ attrs: { checked: [false, true] } })
  })
  test('a list that changes from plain to checklist items is two blocks, in order', () => {
    expect(rows('<ul><li>a</li><li>b</li><li><input type="checkbox">c</li></ul>').map((r) => r.kind)).toEqual(['list', 'checklist'])
  })
  test('two links in one table cell are both written, each at its own words', () => {
    const r = rows('<table><tr><td><a href="https://a.example/1">one</a> and <a href="https://b.example/2">two</a></td></tr></table>')
    expect(r[0]!.attrs).toMatchObject({ rows: [['[one](https://a.example/1) and [two](https://b.example/2)']] })
  })
  test('a table: a ragged row is padded; a header row of th alone makes headings; a mixed first row does not; an empty table is nothing', () => {
    expect(rows('<table><tr><th>a</th><th>b</th></tr><tr><td>1</td></tr></table>')[0]!.attrs).toMatchObject({ rows: [['a', 'b'], ['1', '']], with_headings: true })
    expect(rows('<table><tr><th>a</th><td>b</td></tr></table>')[0]!.attrs).toMatchObject({ with_headings: false })
    expect(rows('<table><tr><td>a</td></tr></table>')[0]!.attrs).toMatchObject({ with_headings: false })
    expect(rows('<table></table><p>after</p>')).toEqual([{ kind: 'paragraph', text: 'after' }])
    expect(rows('<table><tr></tr></table><p>after</p>')).toEqual([{ kind: 'paragraph', text: 'after' }])
  })
  test('a cell text is trimmed and its breaks are spaces', () => {
    expect(rows('<table><tr><td>  a<br>b  </td></tr></table>')[0]!.attrs).toMatchObject({ rows: [['a b']] })
  })
  test('code: a language class on pre or on code; none when the class is longer than the limit; empty code is nothing; a trailing newline goes', () => {
    expect(rows('<pre class="language-ts">a\nb\n</pre>')[0]).toEqual({ kind: 'code', text: 'a\nb', attrs: { language: 'ts' } })
    expect(rows('<pre><code class="lang-rust">x</code></pre>')[0]).toEqual({ kind: 'code', text: 'x', attrs: { language: 'rust' } })
    expect(rows(`<pre><code class="language-${'x'.repeat(40)}">x</code></pre>`)[0]).toEqual({ kind: 'code', text: 'x' })
    expect(rows('<pre>   \n  </pre><p>after</p>')).toEqual([{ kind: 'paragraph', text: 'after' }])
    expect(rows('<pre><code class="notlanguage-ts">q</code></pre>')[0]).toEqual({ kind: 'code', text: 'q' })
  })
  test('loose words next to a block are a paragraph, in a quote they are a quote; comments are ignored', () => {
    expect(rows('<div>Loose <b>words</b><ul><li>a</li></ul></div>')[0]).toMatchObject({ kind: 'paragraph', text: 'Loose words', marks: ['bold 6-11'] })
    expect(rows('<blockquote>Said this<p>and that</p></blockquote>').map((r) => r.kind)).toEqual(['quote', 'quote'])
    expect(rows('<!-- a --><p>x</p><!-- b -->')).toEqual([{ kind: 'paragraph', text: 'x' }])
    expect(rows('<div>one<!-- hidden -->two</div><p>x</p>')[0]).toMatchObject({ text: 'onetwo' })
  })
  test('a wrapper that holds a table, and an unknown element that holds blocks, are read through', () => {
    expect(rows('<div><table><tr><td>a</td></tr></table></div>')[0]!.kind).toBe('table')
    expect(rows('<x-wrap><p>one</p><p>two</p></x-wrap>').map((r) => r.text)).toEqual(['one', 'two'])
  })
  test('white space: runs collapse, a pre keeps its lines, a nbsp stays a character that plain text also has', () => {
    expect(rows('<p>a   \n  b</p>')[0]).toMatchObject({ text: 'a b' })
    expect(rows('<pre>a   b</pre>')[0]).toMatchObject({ text: 'a   b' })
    expect(rows('<pre><span>x</span>  <span>y</span></pre>')[0]).toMatchObject({ text: 'x  y' })
  })
  test('a link whose text is underlined is a link only; a plain underline stays', () => {
    expect(rows('<p><a href="https://a.example/x"><u>go</u></a> and <u>under</u></p>')[0]).toMatchObject({ marks: ['link 0-2 https://a.example/x', 'underline 7-12'] })
  })
  test('marks a kind does not hold are dropped (a code block takes none; a list takes its own)', () => {
    expect(rows('<pre><b>x</b></pre>')[0]).toEqual({ kind: 'code', text: 'x' })
  })
  test('the limit: html over 4,000,000 characters is not read; one at the limit is', () => {
    const at = 'a'.repeat(4_000_000)
    expect(htmlBlocks(at, capabilities)?.length).toBe(1)
    expect(htmlBlocks(at + 'a', capabilities)).toBeNull()
    expect(htmlBlocks('', capabilities)).toBeNull()
    expect(htmlBlocks('<p></p>', capabilities)).toBeNull()
  })
  test('offscreen and visually-hidden copy-guard elements are stripped from HTML paste', () => {
    expect(
      rows('<p>Visible</p><div aria-hidden="true" style="position:absolute;left:-9999px">secret</div><p>After</p>'),
    ).toEqual([
      { kind: 'paragraph', text: 'Visible' },
      { kind: 'paragraph', text: 'After' },
    ])
    expect(
      rows(
        '<p>Keep<span style="opacity:0">trap1</span><span style="font-size:0">trap2</span><span style="position:absolute;clip:rect(0, 0, 0, 0)">trap3</span><span style="width:1px;height:1px;overflow:hidden">trap4</span><span aria-hidden="true" style="position:fixed;top:-500px">trap5</span><div aria-hidden="true" style="position:absolute;left:-20px">trap6</div></p>',
      ),
    ).toEqual([{ kind: 'paragraph', text: 'Keep' }])
  })
})

describe('the plan: what the first tests left open', () => {
  test('one line copied with leading white space keeps its marks at the words', () => {
    const d = decide('  hello', '<span> </span><b> hello</b>')
    expect(d).toMatchObject({ kind: 'rich', text: 'hello' })
    if (d.kind === 'rich') expect(d.marks.map((m) => `${m.name} ${m.start}-${m.end}`)).toEqual(['bold 0-5'])
    const e = decide('x  hello', 'x  <i>hello</i>')
    if (e.kind === 'rich') expect(e.marks.map((m) => `${m.name} ${m.start}-${m.end}`)).toEqual(['italic 3-8'])
  })
  test('the markup\'s words have to be the plain words; a no-break space in plain is a space', () => {
    expect(decide('word', '<b>other</b>').kind).not.toBe('rich')
    expect(decide('a\u00a0b', '<i>a b</i>').kind).toBe('rich')
    expect(decide('  word  ', '<b>word</b>').kind).toBe('rich')
  })
  test('the editor\'s own copy, or no caret, makes no blocks from markup', () => {
    expect(decide('a\nb', '<p>a</p><p>b</p>', { own: true }).kind).toBe('native')
    expect(decide('a\nb', '<p>a</p><p>b</p>', { focusedId: null })).toMatchObject({ kind: 'blocks', after: null })
    expect(decide('a\nb', '', {}).kind).toBe('blocks')
  })
  test('one copied paragraph with a line break is blocks; one plain paragraph with none is words', () => {
    expect(decide('a\nb', '<p>a<br>b</p>').kind).toBe('blocks')
    expect(decide('ab', '<p>a b</p>').kind).not.toBe('blocks')
    expect(decide('one two', '<h1>one two</h1>').kind).not.toBe('blocks')
  })
  test('HTML-only clipboard (empty plain text) sanitizes copy-guards, blocks pure-hidden HTML as noop, and parses MsoListParagraph lists', () => {
    const visible = decide(
      '',
      '<p><b>Visible</b></p><div aria-hidden="true" style="position:absolute;left:-9999px">secret</div><span style="display:none">gone</span><script>alert(1)</script><img src=x onerror=alert(1)>',
    )
    expect(visible).toMatchObject({ kind: 'rich', blockId: 'p1', text: 'Visible' })
    if (visible.kind === 'rich') {
      expect(visible.marks.map((m) => `${m.name} ${m.start}-${m.end}`)).toEqual(['bold 0-7'])
    }
    const pureHidden = decide(
      '',
      '<div aria-hidden="true" style="position:absolute;left:-9999px">secret</div><span style="display:none">gone</span><script>alert(1)</script>',
    )
    expect(pureHidden).toEqual({ kind: 'noop' })
    const wordList = decide(
      '',
      '<p class="MsoListParagraph">· one</p><p class="MsoListParagraph">· two</p>',
    )
    expect(wordList).toMatchObject({
      kind: 'blocks',
      specs: [{ kind: 'list', text: 'one\ntwo', attrs: { style: 'unordered' } }],
    })
    expect(decide('', '<p>own</p>', { own: true }).kind).toBe('native')
  })
  test('files beside markup: text or a table, list, code, rule is the copy; only pictures are files', () => {
    expect(clipboardHasFiles({ files: 0, plain: 'x', html: '' })).toBe(false)
    expect(clipboardHasFiles({ files: 1, plain: '', html: '' })).toBe(true)
    expect(clipboardHasFiles({ files: 1, plain: '', html: '   ' })).toBe(true)
    expect(clipboardHasFiles({ files: 1, plain: '', html: '<img src="a.png">' })).toBe(true)
    expect(clipboardHasFiles({ files: 1, plain: 'a', html: '<img src="a.png"><p>words</p>' })).toBe(false)
    expect(clipboardHasFiles({ files: 1, plain: '', html: '<table><tr><td></td></tr></table>' })).toBe(false)
    expect(clipboardHasFiles({ files: 1, plain: '', html: '<ul><li></li></ul>' })).toBe(false)
    expect(clipboardHasFiles({ files: 1, plain: '', html: '<script>x</script><style>p{}</style><svg></svg>' })).toBe(true)
  })
  test('copied code: one monospace pre box with the same text, vscode data with a language, none for one line, none without a code kind', () => {
    const box = (style: string, text = 'a\nb') => `<meta charset="utf-8"><div style="${style}">${text.replace(/\n/g, '<br>')}</div>`
    const d = decide('a\nb', box('font-family: Menlo, monospace; white-space: pre;'))
    expect(d).toMatchObject({ kind: 'blocks' })
    if (d.kind === 'blocks') expect(d.specs).toEqual([{ kind: 'code', text: 'a\nb' }])
    expect(decide('a\nb', box('white-space: pre;')).kind).toBe('blocks') // not code: no monospace (then plain lines)
    const notCode = decide('a\nb', box('white-space: pre;'))
    if (notCode.kind === 'blocks') expect(notCode.specs.map((s) => s.kind)).not.toEqual(['code'])
    const other = decide('a\nb', box('font-family: monospace; white-space: pre;', 'a\nDIFFERENT'))
    if (other.kind === 'blocks') expect(other.specs.map((s) => s.kind)).not.toEqual(['code'])
    const v = decide('x = 1\ny = 2', '', { vscodeMode: 'python' })
    if (v.kind === 'blocks') expect(v.specs).toEqual([{ kind: 'code', text: 'x = 1\ny = 2', attrs: { language: 'python' } }])
    else throw new Error('vscode paste is not blocks')
    const plain = decide('x = 1\ny = 2', '', { vscodeMode: 'plaintext' })
    if (plain.kind === 'blocks') expect(plain.specs).toEqual([{ kind: 'code', text: 'x = 1\ny = 2' }])
    expect(decide('one line', '', { vscodeMode: 'python' }).kind).not.toBe('blocks')
    const noCaret = decide('x = 1\ny = 2', '', { vscodeMode: 'python', focusedId: null })
    if (noCaret.kind === 'blocks') expect(noCaret.specs.map((s) => s.kind)).not.toEqual(['code'])
    const two = decide('a\nb', '<div style="white-space: pre; font-family: monospace">a<br>b</div><div>extra</div>')
    if (two.kind === 'blocks') expect(two.specs.map((s) => s.kind)).not.toEqual(['code'])
  })
})

describe('pass 3: more of what the first tests left open', () => {
  test('only the marks a paste may bring in come in: data-mark / data-value on pasted markup makes no mention, citation or reference, and no link to a refused address', () => {
    const r = rows('<p>a <span data-mark="mention" data-value="\\"note-1\\"">m</span> <span data-mark="citation" data-value="\\"c\\"">c</span> <span data-mark="reference" data-value="\\"r\\"">r</span> <span data-mark="link" data-value="\\"javascript:alert(1)\\"">j</span> <a data-blocked-href="javascript:alert(2)">k</a> <span data-mark="bold">b</span></p>')
    expect(r).toEqual([{ kind: 'paragraph', text: 'a m c r j k b', marks: ['bold 12-13'] }])
  })
  test('a heading whose bold covers only its first words keeps that bold', () => {
    expect(rows('<h2><b>Start</b> rest</h2>')[0]).toMatchObject({ text: 'Start rest', marks: ['bold 0-5'] })
  })
  test('plain / checklist / plain items are three blocks in order; a list with exactly one mark keeps it', () => {
    expect(rows('<ul><li>a</li><li><input type="checkbox">b</li><li>c</li></ul>').map((r) => `${r.kind}:${r.text}`)).toEqual(['list:a', 'checklist:b', 'list:c'])
    expect(rows('<ul><li>a <b>b</b></li><li>c</li></ul>')[0]).toMatchObject({ text: 'a b\nc', marks: ['bold 2-3'] })
  })
  test('table headings come from the first row only', () => {
    expect(rows('<table><tr><td>a</td></tr><tr><th>b</th></tr></table>')[0]!.attrs).toMatchObject({ with_headings: false })
    expect(rows('<table><tr><th>a</th></tr><tr><td>b</td></tr><tr><td>c</td></tr></table>')[0]!.attrs).toMatchObject({ with_headings: true })
    expect(rows('<table><tr><th>a</th></tr></table>')[0]!.attrs).toMatchObject({ with_headings: true })
  })
  test('a language class with nothing after the dash is no language', () => {
    expect(rows('<pre class="language-">x</pre>')[0]).toEqual({ kind: 'code', text: 'x' })
  })
  test('one line copied: a mark that ends before the words do ends where it did; an empty mark is none', () => {
    const d = decide('  hello world', '<span> </span><b> hello</b> world')
    expect(d.kind).toBe('rich')
    if (d.kind === 'rich') expect(d.marks.map((m) => `${m.name} ${m.start}-${m.end}`)).toEqual(['bold 0-5'])
    expect(decide('word', '<b></b>word').kind).not.toBe('rich')
  })
  test('files beside a paragraph holding only a space are files; markup that is only a space too', () => {
    expect(clipboardHasFiles({ files: 1, plain: '', html: '<p> </p>' })).toBe(true)
    expect(clipboardHasFiles({ files: 1, plain: '', html: '<p>x</p>' })).toBe(false)
  })
  test('copied code needs both a preformatted box and a monospace face', () => {
    const box = (style: string) => `<div style="${style}">a<br>b</div>`
    const mono = decide('a\nb', box('font-family: monospace'))
    if (mono.kind === 'blocks') expect(mono.specs.map((s) => s.kind)).not.toEqual(['code'])
    const both = decide('a\nb', box('font-family: monospace; white-space: pre'))
    if (both.kind === 'blocks') expect(both.specs.map((s) => s.kind)).toEqual(['code'])
    else throw new Error('not blocks')
    const none = decide('a\nb', '')
    if (none.kind === 'blocks') expect(none.specs.map((s) => s.kind)).not.toEqual(['code'])
  })
  test('an address with a line end after it is still a link', () => {
    expect(decide('https://example.com/x\n', '').kind).toBe('link')
    expect(decide('  https://example.com/x  ', '').kind).toBe('link')
  })
})
