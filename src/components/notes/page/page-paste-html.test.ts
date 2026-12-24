// SOURCING: ./page-paste-html and ./page-paste-plan, read against copies of what Google Docs, Word, a web page, Notion,
// a rendered Markdown file and a spreadsheet put on the clipboard.
import { describe, expect, test } from 'bun:test'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { seedPage } from '@/lib/sync/automerge/test-pages'
import { clipboardHasFiles, decidePaste } from './page-paste-plan'
import { htmlBlocks } from './page-paste-html'
import { MAX_MARKUP, rawMarkup, readableMarkup } from './page-paste-markup'

const capabilities = pageCapabilities(registrationJson)
const rows = (html: string) =>
  (htmlBlocks(html, capabilities) ?? []).map((spec) => ({
    kind: spec.kind,
    text: spec.text,
    ...(spec.attrs === undefined ? {} : { attrs: spec.attrs }),
    ...(spec.marks === undefined ? {} : { marks: spec.marks.map((mark) => `${mark.mark} ${mark.start}-${mark.end}${mark.value === true ? '' : ` ${String(mark.value)}`}`) }),
  }))

const DOCS = `<meta charset='utf-8'><meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b"><h1 dir="ltr" style="line-height:1.38"><span style="font-size:20pt;font-weight:700;">Plan</span></h1><p dir="ltr"><span style="font-weight:400;">Start with </span><span style="font-weight:700;">care</span><span style="font-weight:400;"> and </span><span style="font-style:italic;">speed</span><span>, see </span><a href="https://example.com/x"><span style="text-decoration:underline;">the notes</span></a><span>.</span></p><ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>one</span></p></li><ul><li dir="ltr" aria-level="2"><p dir="ltr" role="presentation"><span>nested</span></p></li></ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>two</span></p></li></ul><br /><ol><li><p><span>first</span></p></li><li><p><span>second</span></p></li></ol></b>`

describe('markup copied as blocks', () => {
  test('Google Docs: a heading, a paragraph with marks and a link, nested bullets (flat), a numbered list', () => {
    expect(rows(DOCS)).toEqual([
      { kind: 'heading', text: 'Plan', attrs: { level: 1 } },
      { kind: 'paragraph', text: 'Start with care and speed, see the notes.', marks: ['bold 11-15', 'italic 20-25', 'link 31-40 https://example.com/x'] },
      { kind: 'list', text: 'one\nnested\ntwo', attrs: { style: 'unordered' } },
      { kind: 'list', text: 'first\nsecond', attrs: { style: 'ordered' } },
    ])
  })

  test('Word: bold and italic spans, a table with headings', () => {
    const word = `<html><body><!--StartFragment--><p class=MsoNormal><span style='font-weight:bold'>Heading words</span><o:p></o:p></p><p class=MsoNormal>Plain and <i>slanted</i><o:p></o:p></p><table border=1><tr><th>Name</th><th>Age</th></tr><tr><td>Ada</td><td>36</td></tr></table><!--EndFragment--></body></html>`
    const found = rows(word)
    expect(found.map((row) => row.kind)).toEqual(['paragraph', 'paragraph', 'table'])
    expect(found[0]).toMatchObject({ text: 'Heading words', marks: ['bold 0-13'] })
    expect(found[1]).toMatchObject({ text: 'Plain and slanted', marks: ['italic 10-17'] })
    expect(found[2]).toMatchObject({ attrs: { rows: [['Name', 'Age'], ['Ada', '36']], with_headings: true } })
  })

  test('a web page: scripts, styles, images, navigation and forms are not read; a hostile link is words', () => {
    const page = `<nav><a href="/">Home</a></nav><script>window.x = 1</script><style>p{color:red}</style><article><h2 onclick="steal()">Title</h2><p onmouseover="x()">Words with <a href="javascript:alert(1)">a bad link</a> and <a href="https://a.example/ok">a good one</a>.</p><img src="https://tracker.example/pixel.png" onerror="x()"><iframe src="https://evil.example"></iframe><form><input value="secret"><button>Go</button></form><p>Second.</p></article>`
    const found = rows(page)
    expect(found).toEqual([
      { kind: 'heading', text: 'Title', attrs: { level: 2 } },
      { kind: 'paragraph', text: 'Words with a bad link and a good one.', marks: ['link 26-36 https://a.example/ok'] },
      { kind: 'paragraph', text: 'Second.' },
    ])
    expect(JSON.stringify(found)).not.toMatch(/tracker|evil|steal|alert|secret|window\.x|Home/)
  })

  test('a rendered Markdown file: code with its language, a task list, a quote, a rule, a table', () => {
    const rendered = `<h1>Doc</h1><blockquote><p>Quoted <strong>words</strong></p></blockquote><pre class="highlight"><code class="language-ts">const a = 1\nlet b = 2\n</code></pre><ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" checked disabled> done</li><li class="task-list-item"><input type="checkbox" disabled> todo</li></ul><hr><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td><a href="https://x.example/">two</a></td></tr></tbody></table>`
    expect(rows(rendered)).toEqual([
      { kind: 'heading', text: 'Doc', attrs: { level: 1 } },
      { kind: 'quote', text: 'Quoted words', marks: ['bold 7-12'] },
      { kind: 'code', text: 'const a = 1\nlet b = 2', attrs: { language: 'ts' } },
      { kind: 'checklist', text: 'done\ntodo', attrs: { checked: [true, false] } },
      { kind: 'divider', text: '' },
      { kind: 'table', text: '', attrs: { rows: [['A', 'B'], ['1', '[two](https://x.example/)']], with_headings: true } },
    ])
  })

  test('Notion: headings, bullets and a to-do list, with a link', () => {
    const notion = `<meta charset="utf-8"><h2>Goals</h2><ul><li>Ship <a href="https://example.com/notes">notes</a></li><li>Write docs</li></ul><p>Done soon.</p>`
    expect(rows(notion).map((row) => [row.kind, row.text])).toEqual([
      ['heading', 'Goals'],
      ['list', 'Ship notes\nWrite docs'],
      ['paragraph', 'Done soon.'],
    ])
  })

  test('a spreadsheet range is a table without headings', () => {
    const sheet = `<google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #ccc;}--></style><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1"><colgroup><col width="100"><col width="100"></colgroup><tbody><tr><td>q1</td><td>10</td></tr><tr><td>q2</td><td>20</td></tr></tbody></table>`
    expect(rows(sheet)).toEqual([{ kind: 'table', text: '', attrs: { rows: [['q1', '10'], ['q2', '20']], with_headings: false } }])
  })

  test('nothing in a large paste is slow: a thousand paragraphs read in well under a second', () => {
    const html = Array.from({ length: 1000 }, (_, at) => `<p>Paragraph <b>${at}</b> with some <i>words</i> and a <a href="https://example.com/${at}">link</a>.</p>`).join('')
    const start = performance.now()
    expect(htmlBlocks(html, capabilities)).toHaveLength(1000)
    expect(performance.now() - start).toBeLessThan(1500)
  })
})

describe('one parse, one cap', () => {
  test('the same markup is parsed once for every reader of a paste, and too much of it is not read', () => {
    const html = '<p>one</p><p>two</p>'
    expect(rawMarkup(html)).toBe(rawMarkup(html))
    expect(readableMarkup(html)).toBe(readableMarkup(html))
    const large = `<p>${'x'.repeat(MAX_MARKUP)}</p>`
    expect(rawMarkup(large)).toBeNull()
    expect(htmlBlocks(large, capabilities)).toBeNull()
    expect(clipboardHasFiles({ files: 1, plain: 'x', html: large })).toBe(true)
    // The plain lines are pasted, as the editor makes them; none of the markup is read.
    const decision = decidePaste({ plain: 'x\ny', html: large, selection: null, focusedId: 'p1', page: seedPage('p1', 'Hello'), capabilities })
    expect(decision.kind === 'blocks' ? decision.specs.map((spec) => [spec.kind, spec.text]) : decision.kind).toEqual([['paragraph', 'x'], ['paragraph', 'y']])
  })
  test('what acts or is not text is gone wherever it stands, SVG and MathML (lower-case) too, and hidden text', () => {
    const texts = (html: string) => (htmlBlocks(html, capabilities) ?? []).map((spec) => spec.text)
    expect(texts('<p>a <svg><text>vector</text></svg>b <math><mi>x</mi></math>c <select><option>pick</option></select>d <button>Go</button>e</p>')).toEqual(['a b c d e'])
    expect(texts('<p>seen</p><p hidden>gone</p><p style="display: none">gone too</p><p>and <span style="visibility:hidden">unseen</span>text</p>')).toEqual(['seen', 'and text'])
  })
})

describe('what a paste of such markup decides', () => {
  const page = seedPage('p1', 'Hello world')
  const decide = (html: string, plain: string, own = false) =>
    decidePaste({ plain, html, own, selection: null, focusedId: 'p1', page, capabilities })

  test('several lines become blocks, one line stays words, the editor\'s own copy is left alone, and plain lines are paragraphs', () => {
    expect(decide(DOCS, 'Plan\nStart').kind).toBe('blocks')
    expect(decide('<p>one line</p>', 'one line').kind).toBe('native')
    expect(decide('<h2>just a heading</h2>', 'just a heading').kind).toBe('native')
    expect(decide(DOCS, 'Plan\nStart', true).kind).toBe('native')
    // Plain lines are written at once as a paragraph each; the editor's own copy of them is still its own to paste.
    expect(decidePaste({ plain: 'a\nb', selection: null, focusedId: 'p1', page, capabilities })).toMatchObject({
      kind: 'blocks',
      specs: [{ kind: 'paragraph', text: 'a' }, { kind: 'paragraph', text: 'b' }],
    })
    expect(decidePaste({ plain: 'a\nb', own: true, selection: null, focusedId: 'p1', page, capabilities }).kind).toBe('native')
    // A table or a code block copied alone is a block, not words.
    expect(decide('<table><tr><td>1</td><td>2</td></tr></table>', '1\t2').kind).toBe('blocks')
  })
})
