// What is typed is what is stored, at full speed. Keys are sent to real Chromium through one CDP batch
// (`Input.dispatchKeyEvent` with no wait between them, not even for the browser to answer), so Editor.js's
// debounced selection listener (180 ms) never gets to run between two keys. After the page settles, what
// the page stored must equal what the same keys stored when each was given time to land (the "slow" run),
// and for the plain cases what was typed.
//
//   bun scripts/e2e/page-typing.mjs [--built] [--runs 50] [--parallel 4] [--only plain,heading] [--log]
//
// `bare` is Editor.js alone, with none of the binding: the same keys against it show what the editor does
// by itself.
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import svgr from 'vite-plugin-svgr'
import { servePage } from './harness.mjs'

// The server-function entry points are not part of this page: they are stubbed, as in editorcn-reconcile.mjs.
const startStub = {
  name: 'e2e-start-server-stub',
  enforce: 'pre',
  resolveId(id) {
    if (
      id === '@tanstack/react-start' ||
      id === '@tanstack/react-start/server' ||
      id === '@tanstack/start-server-core' ||
      id === '#tanstack-start-entry' ||
      id === '#tanstack-router-entry'
    ) {
      return '\0e2e:start-stub'
    }
  },
  load(id) {
    if (id === '\0e2e:start-stub') {
      return `
        const chain = {
          inputValidator() { return chain },
          validator() { return chain },
          middleware() { return chain },
          handler(fn) { return fn },
        };
        export const createServerFn = () => chain;
        export const createMiddleware = () => ({ client() { return this }, server() { return this } });
        export const createIsomorphicFn = () => {
          let clientImpl;
          const fn = (...args) => clientImpl?.(...args);
          fn.client = (impl) => { clientImpl = impl; return fn };
          fn.server = () => fn;
          return fn;
        };
        export const getCookie = () => undefined;
        export const setCookie = () => {};
        export const getRequestHeader = () => undefined;
        export const getRequest = () => undefined;
        export default {};
      `
    }
  },
}


const argument = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? fallback : process.argv[at + 1]
}
const RUNS = Number(argument('runs', 50))
const ONLY = argument('only', '')
  .split(',')
  .filter(Boolean)
const PARALLEL = Number(argument('parallel', 4))
const SLOW_MS = 260

const T = (text) => ({ text })
const K = (key, modifiers = 0) => ({ key, modifiers })
const HOLD = (key, count) => ({ hold: key, count })
const IME = (composing, committed) => ({ ime: composing, committed })

/** `literal`: what the keys say, where they say it plainly; every scenario is also held to its slow run. */
const SCENES = [
  { name: 'plain', scene: 'plain', keys: [T('Alpha'), K('Enter'), T('Beta line'), K('Enter'), T('Gamma line')],
    literal: ['Alpha', 'Beta line', 'Gamma line'] },
  { name: 'plain-bare', scene: 'bare', keys: [T('Alpha'), K('Enter'), T('Beta line'), K('Enter'), T('Gamma line')],
    literal: ['Alpha', 'Beta line', 'Gamma line'], unbound: true },
  { name: 'heading', scene: 'plain', keys: [T('# Title'), K('Enter'), T('Second line')], literal: ['Title', 'Second line'] },
  { name: 'heading-two', scene: 'plain', keys: [T('## Deep'), K('Enter'), T('Body text'), K('Enter'), T('# Again'), K('Enter'), T('End')],
    literal: ['Deep', 'Body text', 'Again', 'End'] },
  { name: 'list', scene: 'plain', keys: [T('- one'), K('Enter'), T('two'), K('Enter'), T('three')] },
  { name: 'ordered', scene: 'plain', keys: [T('1. one'), K('Enter'), T('two'), K('Enter'), T('three')] },
  { name: 'checklist', scene: 'plain', keys: [T('[ ] task a'), K('Enter'), T('task b'), K('Enter'), T('task c')] },
  { name: 'quote', scene: 'plain', keys: [T('> quoted'), K('Enter'), T('after quote')] },
  { name: 'toggle', scene: 'toggle', keys: [T('Beta line'), K('Enter'), T('Gamma line')] },
  { name: 'card', scene: 'card', keys: [T('Beta line'), K('Enter'), T('Gamma line')] },
  { name: 'ime', scene: 'plain', keys: [T('Alpha'), IME('にほん', '日本'), K('Enter'), T('Gamma line')] },
  { name: 'held-enter', scene: 'plain', keys: [T('Alpha'), HOLD('Enter', 4), T('Omega')] },
  { name: 'held-backspace', scene: 'plain', keys: [T('Alpha'), K('Enter'), T('Beta'), HOLD('Backspace', 6), T('Z')] },
  // A checklist item's check box is not text: what is typed before it, or around it, belongs to the item.
  { name: 'checklist-lines', scene: 'plain', keys: [T('[ ] a'), K('Enter'), T('b'), K('Enter'), K('Enter'), T('c')], rows: ['checklist:a\nb', 'paragraph:c'] },
  { name: 'list-leave-end', scene: 'plain', keys: [T('- a'), K('Enter'), T('b'), K('Enter'), K('Enter'), T('c')], rows: ['list:a\nb', 'paragraph:c'] },
  { name: 'ordered-leave-end', scene: 'plain', keys: [T('1. a'), K('Enter'), T('b'), K('Enter'), K('Enter'), T('c')], rows: ['list:a\nb', 'paragraph:c'] },
  { name: 'list-leave-only', scene: 'plain', keys: [T('- '), K('Enter'), T('Z')], rows: ['paragraph:Z'] },
  { name: 'list-leave-first', scene: 'plain', keys: [T('- '), K('Backspace'), T('Z')], rows: ['paragraph:Z'] },
  { name: 'list-leave-middle', scene: 'plain', setup: [T('- aa'), K('Enter'), T('cc'), K('ArrowUp')], keys: [K('End'), K('Enter'), K('Enter'), T('Z')], rows: ['list:aa', 'paragraph:Z', 'list:cc'] },
  { name: 'list-leave-first-of-many', scene: 'plain', setup: [T('- aa'), K('Enter'), T('bb'), K('ArrowUp'), K('Home'), K('Enter'), K('ArrowUp')], keys: [K('Enter'), T('Z')], rows: ['paragraph:Z', 'list:aa\nbb'] },
  { name: 'list-leave-undo', scene: 'plain', setup: [T('- aa'), K('Enter'), T('cc'), K('ArrowUp')], keys: [K('End'), K('Enter'), K('Enter')], then: { steps: ['ControlOrMeta+Z'] }, rows: ['list:aa\n\ncc'] },
  { name: 'list-shift-down', scene: 'plain', keys: [T('- alpha beta gamma'), K('Enter'), T('delta epsilon zeta'), K('Enter'), T('eta theta iota')], then: { word: 'epsilon', button: 'bold', afterClick: 'li:nth-child(1)', after: [K('Home'), K('ArrowRight', 1), K('ArrowRight', 1), K('ArrowRight', 9), K('ArrowDown', 8)] }, keepsSelection: true, marked: 'bold 23-30' },
  { name: 'checklist-leave-middle', scene: 'plain', setup: [T('[ ] aa'), K('Enter'), T('cc'), K('ArrowUp')], keys: [K('End'), K('Enter'), K('Enter'), T('Z')], rows: ['checklist:aa', 'paragraph:Z', 'checklist:cc'] },
  { name: 'checklist-home', scene: 'plain', keys: [T('[ ] abc'), K('Home'), T('X')], literal: ['Xabc'] },
  { name: 'checklist-home-enter', scene: 'plain', keys: [T('[ ] abc'), K('Home'), K('Enter'), T('X')], literal: ['\nXabc'] },
  { name: 'checklist-split', scene: 'plain', keys: [T('[ ] abcd'), K('ArrowLeft'), K('ArrowLeft'), K('Enter'), T('X')], literal: ['ab\nXcd'] },
  { name: 'checklist-backspace-first', scene: 'plain', setup: [T('[ ] a'), K('Enter'), T('b'), K('Enter'), T('c'), { click: 'li:nth-child(1)' }], keys: [K('Home'), K('Backspace'), T('Z')], literal: ['Za\nb\nc'] },
  { name: 'checklist-backspace-middle', scene: 'plain', setup: [T('[ ] a'), K('Enter'), T('b'), K('Enter'), T('c'), { click: 'li:nth-child(2)' }], keys: [K('Home'), K('Backspace'), T('Z')], literal: ['aZb\nc'] },
  { name: 'checklist-backspace-last', scene: 'plain', setup: [T('[ ] a'), K('Enter'), T('b'), K('Enter'), T('c')], keys: [K('Home'), K('Backspace'), T('Z')], literal: ['a\nbZc'] },
  { name: 'checklist-dictation', scene: 'plain', keys: [T('[ ] '), IME('あ', 'abc'), K('Enter'), IME('い', 'de')], literal: ['abc\nde'] },
  { name: 'checklist-tick-mouse', scene: 'plain', keys: [T('[ ] a'), K('Enter'), T('b'), K('Enter'), T('c')], then: { click: 'li:nth-child(2) .page-check' }, literal: ['a\nb\nc'], ticked: '-x-', paint: ['light', 'dark'] },
  { name: 'checklist-tick-keyboard', scene: 'plain', setup: [T('[ ] a'), K('Enter'), T('b'), K('Enter'), T('c'), { click: 'li:nth-child(2)' }], keys: [K('Enter', 2)], literal: ['a\nb\nc'], ticked: '-x-' },
  // A mark on one word of a list's middle item leaves the items as they were, and marks that word.
  { name: 'list-bold-word', scene: 'plain', keys: [T('- alpha one'), K('Enter'), T('beta two'), K('Enter'), T('gamma three')], then: { word: 'two', button: 'bold' }, literal: ['alpha one\nbeta two\ngamma three'], marked: 'bold 15-18' },
  { name: 'checklist-italic-word', scene: 'plain', keys: [T('[ ] alpha one'), K('Enter'), T('beta two'), K('Enter'), T('gamma three')], then: { word: 'beta', button: 'italic' }, literal: ['alpha one\nbeta two\ngamma three'], marked: 'italic 10-14' },
  // A table cell holds its own text: typed with real keys, it is written after the pause, with no blur.
  { name: 'table-cell', scene: 'plain', setup: [T('/table'), K('Enter'), { click: 'table input' }], keys: [T('cell text')], fields: '"rows":[["cell text"' },
  { name: 'slash-bare', scene: 'plain', keys: [T('/')], literal: ['/'], menu: true },
  { name: 'slash-table', scene: 'plain', keys: [T('/table'), K('Enter')], first: 'table' },
  { name: 'slash-check', scene: 'plain', keys: [T('/check'), K('Enter')], first: 'checklist' },
  { name: 'slash-diagram', scene: 'plain', keys: [T('/diagram'), K('Enter')], first: 'mermaid' },
  { name: 'slash-heading', scene: 'plain', keys: [T('/heading'), K('Enter')], first: 'heading' },
  { name: 'paste-rich', scene: 'plain', keys: [T('x ')], then: { paste: { html: '<meta charset="utf-8"><b>bold</b> and <i>it</i> <a href="https://example.com/a">link</a>', plain: 'bold and it link' } }, literal: ['x bold and it link'], marked: 'bold 2-6, italic 11-13, link 14-18' },
  { name: 'table-cell-undo', scene: 'plain', setup: [T('/table'), K('Enter'), { click: 'table input' }], keys: [T('abc')], then: { steps: ['ControlOrMeta+Z', 'ControlOrMeta+Shift+Z'], type: 'Z' }, fields: '"rows":[["abcZ"' },
  { name: 'paste-docs', scene: 'plain', keys: [T('x ')], then: { paste: { html: '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b"><span style="font-weight:400;">plain and </span><span style="font-weight:700;">bold</span></b>', plain: 'plain and bold' } }, literal: ['x plain and bold'], marked: 'bold 12-16' },
  { name: 'paste-docs-blocks', scene: 'plain', keys: [T('x')], setupPaste: true, then: { paste: { html: '<meta charset=\'utf-8\'><b style=\"font-weight:normal;\" id=\"docs-internal-guid-1a2b\"><h1 dir=\"ltr\"><span style=\"font-size:20pt;font-weight:700;\">Plan</span></h1><p dir=\"ltr\"><span style=\"font-weight:400;\">Start with </span><span style=\"font-weight:700;\">care</span><span style=\"font-weight:400;\"> and </span><span style=\"font-style:italic;\">speed</span><span>, see </span><a href=\"https://example.com/x\"><span style=\"text-decoration:underline;\">the notes</span></a><span>.</span></p><ul><li><p><span>one</span></p></li><ul><li><p><span>nested</span></p></li></ul><li><p><span>two</span></p></li></ul></b>', plain: 'Plan\nStart with care and speed, see the notes.\none\nnested\ntwo' } }, rows: ['paragraph:x', 'heading:Plan', 'paragraph:Start with care and speed, see the notes. [bold 11-15, italic 20-25, link 31-40]', 'list:one\nnested\ntwo'] },
  { name: 'paste-sheet', scene: 'plain', keys: [], then: { paste: { html: '<google-sheets-html-origin><table cellspacing=\"0\" cellpadding=\"0\" dir=\"ltr\" border=\"1\"><tbody><tr><td>q1</td><td>10</td></tr><tr><td>q2</td><td>20</td></tr></tbody></table>', plain: 'q1\t10\nq2\t20' } }, rows: ['table: {"rows":[["q1","10"],["q2","20"]],"with_headings":false}'] },
  { name: 'paste-markdown-rendered', scene: 'plain', keys: [], then: { paste: { html: '<h2>Code</h2><pre><code class=\"language-ts\">const a = 1\nlet b = 2\n</code></pre><ul class=\"contains-task-list\"><li><input type=\"checkbox\" checked disabled> done</li><li><input type=\"checkbox\" disabled> todo</li></ul>', plain: 'Code\nconst a = 1\nlet b = 2\ndone\ntodo' } }, rows: ['heading:Code', 'code:const a = 1\nlet b = 2', 'checklist:done\ntodo [ticked x-]'] },
  { name: 'paste-excel-picture', scene: 'plain', keys: [], then: { paste: { image: true, html: '<table><tr><td>q1</td><td>10</td></tr><tr><td>q2</td><td>20</td></tr></table>', plain: 'q1\t10\nq2\t20' } }, rows: ['table: {"rows":[["q1","10"],["q2","20"]],"with_headings":false}'] },
  { name: 'paste-into-cell', scene: 'plain', setup: [T('/table'), K('Enter')], keys: [], then: { pasteClick: 'table input', paste: { html: '<span>https://example.com/a</span>', plain: 'https://example.com/a' } }, fields: '"rows":[["https://example.com/a"' },
  { name: 'paste-code-box', scene: 'plain', keys: [], then: { paste: { html: '<div style="font-family:Menlo, monospace;white-space:pre;"><div>function f() {</div><div>  return 1</div><div>}</div></div>', plain: 'function f() {\n  return 1\n}\n' } }, rows: ['code:function f() {\n  return 1\n}'] },
  { name: 'backspace-after-click-paragraph', scene: 'plain', setup: [T('Alpha'), K('Enter'), T('Beta'), { click: '[contenteditable]' }], keys: [K('End'), K('Backspace'), T('Z')], rows: ['paragraph:AlphZ', 'paragraph:Beta'] },
  { name: 'backspace-after-click-list', scene: 'plain', setup: [T('- aa'), K('Enter'), T('bb'), { click: 'li:nth-child(2)' }], keys: [K('End'), K('Backspace'), T('Z')], rows: ['list:aa\nbZ'] },
  { name: 'backspace-after-click-list-first', scene: 'plain', setup: [T('- aa'), K('Enter'), T('bb'), { click: 'li:nth-child(1)' }], keys: [K('End'), K('Backspace'), T('Z')], rows: ['list:aZ\nbb'] },
  { name: 'backspace-after-click-checklist', scene: 'plain', setup: [T('[ ] aa'), K('Enter'), T('bb'), { click: 'li:nth-child(2)' }], keys: [K('End'), K('Backspace'), T('Z')], rows: ['checklist:aa\nbZ'] },
  { name: 'paste-list-alone', scene: 'plain', keys: [], then: { paste: { html: '<ul><li>one</li><li>two</li><li>three</li></ul>', plain: 'one\ntwo\nthree' } }, rows: ['list:one\ntwo\nthree'] },
  { name: 'paste-checklist-alone', scene: 'plain', keys: [], then: { paste: { html: '<ul><li><input type=\"checkbox\">a</li><li><input type=\"checkbox\" checked>b</li></ul>', plain: 'a\nb' } }, rows: ['checklist:a\nb [ticked -x]'] },
  { name: 'paste-one-item', scene: 'plain', keys: [T('x ')], then: { paste: { html: '<ul><li>just words</li></ul>', plain: 'just words' } }, rows: ['paragraph:x just words'] },
  // A paste over a selection dragged across blocks replaces what is selected, as one step.
  { name: 'paste-over-blocks', scene: 'plain', keys: [T('one'), K('Enter'), T('two'), K('Enter'), T('three')], then: { drag: [0, 2], paste: { html: '', plain: 'A1\nA2' } }, rows: ['paragraph:A1', 'paragraph:A2'] },
  { name: 'paste-over-blocks-line', scene: 'plain', keys: [T('one'), K('Enter'), T('two'), K('Enter'), T('three')], then: { drag: [0, 2], paste: { html: '', plain: 'ONE' } }, rows: ['paragraph:ONE'] },
  // A copy made inside the page (everything, with the keys) pastes back as the same blocks, marks and ticks.
  { name: 'copy-own-bold', scene: 'plain', pasteSeen: { types: ['text/plain', 'text/html', 'application/x-editor-js', 'application/x-theorem-blocks'], plain: ['hello world', 'second line'], html: ['<b>world</b>'] }, keys: [T('hello world'), K('Enter'), T('second line')], then: { word: 'world', button: 'bold', steps: ['ControlOrMeta+A', 'ControlOrMeta+A', 'ControlOrMeta+C', 'End', 'Enter', 'ControlOrMeta+V'] }, rows: ['paragraph:hello world [bold 6-11]', 'paragraph:hello world [bold 6-11]', 'paragraph:second line', 'paragraph:second line'] },
  { name: 'copy-own-checklist', scene: 'plain', keys: [T('[ ] a'), K('Enter'), T('b'), K('Enter'), T('c')], then: { pre: 'li:nth-child(2) .page-check', steps: ['ControlOrMeta+A', 'ControlOrMeta+A', 'ControlOrMeta+C', 'End', 'Enter', 'ControlOrMeta+V'] }, rows: ['checklist:a\nb\nc\n [ticked -x-]', 'checklist:a\nb\nc [ticked -x-]'] },
  // Paragraphs a blank line apart, formatted in the markup beside them, keep their marks; a Word list is a list.
  { name: 'paste-two-paragraphs', scene: 'plain', keys: [], then: { paste: { html: '<p>one <b>bold</b></p><p>two <a href=\"https://example.com/a\">link</a></p>', plain: 'one bold\n\ntwo link' } }, rows: ['paragraph:one bold [bold 4-8]', 'paragraph:two link [link 4-8]'] },
  { name: 'paste-word-list', scene: 'plain', keys: [], then: { paste: { html: '<p class=MsoNormal>Before</p><p class=MsoListParagraphCxSpFirst style=\'mso-list:l0 level1 lfo1\'><![if !supportLists]><span style=\'mso-list:Ignore\'>·<span style=\'font:7.0pt\'>&nbsp;&nbsp;&nbsp;</span></span><![endif]>one</p><p class=MsoListParagraphCxSpLast style=\'mso-list:l0 level1 lfo1\'><![if !supportLists]><span style=\'mso-list:Ignore\'>·<span style=\'font:7.0pt\'>&nbsp;&nbsp;&nbsp;</span></span><![endif]>two</p>', plain: 'Before\n·       one\n·       two' } }, rows: ['paragraph:Before', 'list:one\ntwo'] },
  { name: 'cut-own-bold', scene: 'plain', pasteSeen: { types: ['text/plain', 'text/html', 'application/x-editor-js', 'application/x-theorem-blocks'], plain: ['hello world'], html: ['<b>world</b>'] }, keys: [T('hello world'), K('Enter'), T('second line')], then: { word: 'world', button: 'bold', steps: ['ControlOrMeta+A', 'ControlOrMeta+A', 'ControlOrMeta+X', 'ControlOrMeta+V'] }, rows: ['paragraph:hello world [bold 6-11]', 'paragraph:second line'] },
  { name: 'copy-own-part', scene: 'plain', keys: [T('hello world')], then: { word: 'world', button: 'bold', steps: ['Home', 'Shift+End', 'ControlOrMeta+C', 'End', 'ControlOrMeta+V'] }, rows: ['paragraph:hello worldhello world [bold 6-11, bold 17-22]'] },
  { name: 'soft-break', scene: 'plain', keys: [T('Alpha'), K('Enter', 8), T('Beta'), K('Enter'), T('Gamma')] },
]

const VK = { Enter: 13, Backspace: 8, Delete: 46, Tab: 9, Home: 36, End: 35, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }
/** The keys of a US keyboard that the scenarios type: [code, windowsVirtualKeyCode]. A shifted character is typed as a real keyboard sends it. */
const PUNCTUATION = {
  ' ': ['Space', 32], '/': ['Slash', 191], '#': ['Digit3', 51], '>': ['Period', 190], '-': ['Minus', 189], '[': ['BracketLeft', 219],
  ']': ['BracketRight', 221], '.': ['Period', 190], ',': ['Comma', 188], '*': ['Digit8', 56], '`': ['Backquote', 192],
}
const keyOf = (character) => {
  if (/[a-z]/i.test(character)) return [`Key${character.toUpperCase()}`, character.toUpperCase().charCodeAt(0)]
  if (/\d/.test(character)) return [`Digit${character}`, character.charCodeAt(0)]
  return PUNCTUATION[character] ?? ['', character.charCodeAt(0)]
}

/** The CDP messages for a list of keys: every one, in order, ready to send without waiting. */
function messages(keys) {
  const out = []
  for (const item of keys) {
    if (item.text !== undefined) {
      for (const character of item.text) {
        const [code, windowsVirtualKeyCode] = keyOf(character)
        const base = { key: character, code, windowsVirtualKeyCode, text: character, unmodifiedText: character }
        out.push(['Input.dispatchKeyEvent', { type: 'keyDown', ...base }], ['Input.dispatchKeyEvent', { type: 'keyUp', ...base, text: undefined, unmodifiedText: undefined }])
      }
    } else if (item.ime !== undefined) {
      out.push(['Input.imeSetComposition', { text: item.ime, selectionStart: item.ime.length, selectionEnd: item.ime.length }])
      out.push(['Input.insertText', { text: item.committed }])
    } else {
      const repeats = item.hold === undefined ? 1 : item.count
      const key = item.hold ?? item.key
      const base = { key, code: key, windowsVirtualKeyCode: VK[key], modifiers: item.modifiers ?? 0 }
      const text = key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}
      for (let at = 0; at < repeats; at += 1) {
        out.push(['Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...text, ...(at > 0 ? { autoRepeat: true } : {}) }])
      }
      out.push(['Input.dispatchKeyEvent', { type: 'keyUp', ...base }])
    }
  }
  return out
}

// `--editorjs <file>` serves another build of Editor.js (a copy with a log line in it), for finding out why a key was not taken.
const otherEditorJs = process.argv.includes('--editorjs') ? process.argv[process.argv.indexOf('--editorjs') + 1] : undefined
const useOtherEditorJs = {
  name: 'e2e-editorjs-copy',
  enforce: 'pre',
  resolveId: (id) => (otherEditorJs !== undefined && id === '@editorjs/editorjs' ? otherEditorJs : undefined),
}
const served = await servePage('page-typing', [useOtherEditorJs, startStub, tailwindcss(), viteReact(), svgr()])
let browser
const failures = []
const report = []
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The blocks as `[kind, text]` rows, with the empty tail Editor.js keeps trimmed. */
const rowsOf = (blocks) =>
  blocks.map((block) => `${block.kind}:${block.text}${block.fields === undefined ? '' : ` ${JSON.stringify(block.fields)}`}${block.marks === undefined ? '' : ` [${block.marks.map((mark) => `${mark.name} ${mark.start}-${mark.end}`).join(', ')}]`}${block.checked?.some(Boolean) ? ` [ticked ${block.checked.map((flag) => (flag ? 'x' : '-')).join('')}]` : ''}`)

async function open(context, scene, attempt = 0) {
  const page = await context.newPage()
  page.setDefaultTimeout(120_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  if (process.argv.includes('--log')) page.on('console', (message) => message.text().startsWith('[dbg]') && console.log(message.text()))
  try {
    await page.goto(`${served.url}?scene=${scene}`)
    await ready(page, scene)
  } catch (error) {
    // The machine is shared and a page can be slow to load: a page that never opened is tried once more, and says so.
    await page.close()
    if (attempt > 1) throw error
    console.log(`  (a ${scene} page did not open in time; opened again)`)
    return open(context, scene, attempt + 1)
  }
  return { page, errors }
}

async function ready(page, scene) {
  if (scene === 'bare') {
    await page.locator('.ce-paragraph').first().waitFor({ state: 'visible' })
    await page.locator('.ce-paragraph').first().click()
  } else {
    await page.locator('[data-note-page][aria-busy="false"]').waitFor({ state: 'visible' })
    if (scene === 'toggle') {
      await page.locator('.page-toggle__button').first().click()
      await page.locator('.ce-block[data-id="tg-body"] [contenteditable="true"]').click()
    } else if (scene === 'card') {
      await page.locator('.ce-block[data-id="body"] [contenteditable="true"]').click()
    } else {
      await page.locator('.ce-block [contenteditable="true"]').first().click()
    }
  }
}

/** Wait until the stored blocks stop changing for a while: the debounces (180 ms, 400 ms) have all run. */
async function settled(page) {
  let last = ''
  let still = 0
  for (let look = 0; look < 200; look += 1) {
    const now = JSON.stringify(await page.evaluate(() => window.__typing.blocks()))
    still = now === last ? still + 1 : 0
    last = now
    if (still >= 25) break
    await sleep(100)
  }
  return JSON.parse(last)
}

async function run(context, spec, mode) {
  const { page, errors } = await open(context, spec.scene)
  const cdp = await context.newCDPSession(page)
  // What only puts the caret where the keys start from (Editor.js's own arrow-key navigation takes time to
  // settle, and is not what is under test) is sent slowly, in both runs.
  for (const step of spec.setup ?? []) {
    if (step.click !== undefined) {
      // The caret goes where the person clicks: into a line's text, not by the editor's arrow-key navigation.
      await page.locator(`.ce-block ${step.click}`).first().click()
      await sleep(SLOW_MS)
      continue
    }
    for (const [method, params] of messages([step])) {
      await cdp.send(method, params)
      await sleep(method === 'Input.dispatchKeyEvent' && params.type === 'keyUp' ? SLOW_MS : 20)
    }
  }
  const sent = messages(spec.keys)
  if (mode === 'fast') {
    // One batch: all of it written to the browser before any answer is read.
    await Promise.all(sent.map(([method, params]) => cdp.send(method, params)))
  } else {
    for (const [method, params] of sent) {
      await cdp.send(method, params)
      await sleep(method === 'Input.dispatchKeyEvent' && params.type === 'keyUp' ? SLOW_MS : 20)
    }
  }
  if (spec.pasteSeen !== undefined) {
    // What the clipboard carried to the paste: its types, and the words and markup of the standard ones.
    await page.evaluate(() => {
      window.__pasteSeen = null
      document.addEventListener('paste', (event) => {
        const data = event.clipboardData
        window.__pasteSeen = { types: [...data.types], plain: data.getData('text/plain'), html: data.getData('text/html') }
      }, true)
    })
  }
  if (spec.then?.pre !== undefined) {
    // A click first (the check box of a line, say), before the rest of what follows the typing.
    await settled(page)
    await page.locator(`.ce-block ${spec.then.pre}`).first().click()
  }
  if (spec.then?.word !== undefined) {
    // A word of a line selected as a person would (the selection toolbar then offers its marks), and a mark pressed.
    await settled(page)
    await page.evaluate((word) => {
      const walker = document.createTreeWalker(document.querySelector('.codex-editor'), NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.data.indexOf(word)
        if (at < 0 || !node.parentElement.closest('[contenteditable="true"]')) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + word.length)
        getSelection().removeAllRanges()
        getSelection().addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
        return
      }
    }, spec.then.word)
    await page.locator(`[data-item-name="${spec.then.button}"]`).first().click()
  }
  if (spec.then?.steps !== undefined) {
    // Keys pressed after the page has written what was typed, one at a time, each given time to be written.
    for (const step of spec.then.steps) {
      await settled(page)
      await page.keyboard.press(step)
      await sleep(1500)
    }
    if (spec.then.type !== undefined) await page.keyboard.type(spec.then.type, { delay: 30 })
  }
  if (spec.then?.after !== undefined) {
    // More keys once the mark is on: first a click in a line, then each key given time to act.
    await settled(page)
    if (spec.then.afterClick !== undefined) await page.locator(`.ce-block ${spec.then.afterClick}`).first().click({ position: { x: 5, y: 5 } })
    for (const [method, params] of messages(spec.then.after)) {
      await cdp.send(method, params)
      await sleep(method === 'Input.dispatchKeyEvent' && params.type === 'keyUp' ? SLOW_MS : 20)
    }
    await sleep(500)
  }
  const selected = spec.keepsSelection === true ? await page.evaluate(() => getSelection().toString()) : undefined
  if (spec.then?.drag !== undefined) {
    // A drag with the mouse from inside one line to inside another (Editor.js then selects the blocks across), as a person does.
    await settled(page)
    const [from, to] = spec.then.drag
    const a = await page.locator('.ce-block').nth(from).locator('[contenteditable]').first().boundingBox()
    const b = await page.locator('.ce-block').nth(to).locator('[contenteditable]').first().boundingBox()
    await page.mouse.move(a.x + 12, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + 25, b.y + b.height / 2, { steps: 8 })
    await page.mouse.up()
    await sleep(500)
  }
  if (spec.then?.paste !== undefined) {
    // What a copy puts on the clipboard (the page's own markup and the plain words, and a picture of the copy when
    // `image` is set, as Excel and Word do), pasted by key where the caret is or after a click.
    await settled(page)
    if (spec.then.pasteClick !== undefined) await page.locator(spec.then.pasteClick).first().click()
    await page.evaluate(async ({ html, plain, image }) => {
      const items = { 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) }
      if (image) {
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
        items['image/png'] = new Blob([png], { type: 'image/png' })
      }
      await navigator.clipboard.write([new ClipboardItem(items)])
    }, { image: false, ...spec.then.paste })
    await page.keyboard.press('ControlOrMeta+V')
    await sleep(1500)
  }
  if (spec.then?.click !== undefined) {
    await settled(page)
    await page.locator(`.ce-block ${spec.then.click}`).first().click()
  }
  const blocks = await settled(page)
  // What is PAINTED, not what the attribute says: the mark of a ticked box (its ::after content) and its colour
  // against what is behind it, in light and in dark.
  const painted = spec.paint === undefined ? undefined : []
  for (const scheme of spec.paint ?? []) {
    await page.emulateMedia({ colorScheme: scheme })
    await sleep(300)
    painted.push({ scheme, ...(await page.evaluate(() => {
      const box = document.querySelector('.page-check[aria-checked="true"]')
      if (box === null) return { content: null }
      const style = getComputedStyle(box, '::after')
      let behind = box
      let background = 'rgba(0, 0, 0, 0)'
      while (behind !== null && background === 'rgba(0, 0, 0, 0)') {
        background = getComputedStyle(behind).backgroundColor
        behind = behind.parentElement
      }
      return { content: style.content, color: style.color, background }
    })) })
  }
  // The block menu a bare `/` opens (Editor.js puts that one in itself, with no input event to tell the menu).
  const options = spec.menu === true ? await page.locator('[role="option"]').count() : undefined
  const seen = spec.pasteSeen === undefined ? undefined : await page.evaluate(() => window.__pasteSeen)
  const log = await page.evaluate(() => window.__typing.log)
  const dom = await page.evaluate(() => [...document.querySelectorAll('.ce-block')].map((block) => block.querySelector('[contenteditable]')?.innerHTML.replace(/<span class="page-check"[^>]*><\/span>/g, '[]').replace(/ data-[a-z]+="[^"]*"/g, '') ?? '').join(' || '))
  await page.close()
  return { seen, rows: rowsOf(blocks), texts: blocks.map((block) => block.text), errors, log, dom, painted, options, selected }
}

try {
  browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || undefined })
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  for (const spec of SCENES) {
    if (ONLY.length > 0 && !ONLY.includes(spec.name)) continue
    const slow = await run(context, spec, 'slow')
    for (const look of slow.painted ?? []) {
      const shows = look.content !== null && /✓|\\2713|\u2713/u.test(look.content)
      const visible = look.color !== undefined && look.color !== look.background
      console.log(`  painted (${look.scheme}): ::after ${look.content}, colour ${look.color} on ${look.background}`)
      if (!shows || !visible) {
        failures.push(`${spec.name}: the ticked box does not show its mark in ${look.scheme}`)
        console.log(`FAIL ${failures.at(-1)}`)
      }
    }
    if (spec.menu === true && !(slow.options > 0)) {
      failures.push(`${spec.name}: typing a bare / opened no menu (${slow.options} options)`)
      console.log(`FAIL ${failures.at(-1)}`)
    }
    const expected = slow.rows
    console.log(`${spec.name}: slow run stored ${JSON.stringify(expected)}`)
    if (spec.literal !== undefined) {
      const texts = slow.texts.filter((text) => text !== '' )
      if (JSON.stringify(texts) !== JSON.stringify(spec.literal)) {
        failures.push(`${spec.name}: the slow run itself stored ${JSON.stringify(texts)}, not what was typed ${JSON.stringify(spec.literal)}`)
        console.log(`FAIL ${failures.at(-1)}`)
        continue
      }
    }
    if (spec.pasteSeen !== undefined) {
      // The clipboard the paste read still has what other programs need beside the editor's data and ours.
      const seen = slow.seen
      const missing = (spec.pasteSeen.types ?? []).filter((type) => !seen?.types.includes(type))
      if (missing.length > 0) failures.push(`${spec.name}: the paste's clipboard had ${JSON.stringify(seen?.types)}, without ${JSON.stringify(missing)}`)
      for (const piece of spec.pasteSeen.plain ?? []) if (!seen?.plain.includes(piece)) failures.push(`${spec.name}: the clipboard's plain text lacks ${JSON.stringify(piece)}`)
      for (const piece of spec.pasteSeen.html ?? []) if (!seen?.html.includes(piece)) failures.push(`${spec.name}: the clipboard's html lacks ${JSON.stringify(piece)}`)
    }
    if (spec.rows !== undefined && JSON.stringify(expected.filter((row, at) => !(at === expected.length - 1 && /^paragraph:$/.test(row)))) !== JSON.stringify(spec.rows)) {
      failures.push(`${spec.name}: the slow run stored ${JSON.stringify(expected)}, not ${JSON.stringify(spec.rows)}`)
      console.log(`FAIL ${failures.at(-1)}`)
      continue
    }
    if (spec.keepsSelection === true && !(slow.selected?.length > 0)) {
      failures.push(`${spec.name}: the selection was collapsed by the key (it holds ${JSON.stringify(slow.selected)})`)
      console.log(`FAIL ${failures.at(-1)}`)
    }
    if (spec.first !== undefined && !expected[0]?.startsWith(`${spec.first}:`)) {
      failures.push(`${spec.name}: the new block should take the empty line's place, but the page starts ${JSON.stringify(expected)}`)
      console.log(`FAIL ${failures.at(-1)}`)
      continue
    }
    if (spec.fields !== undefined && !expected.some((row) => row.includes(spec.fields))) {
      failures.push(`${spec.name}: the slow run stored ${JSON.stringify(expected)}, not ${spec.fields}`)
      console.log(`FAIL ${failures.at(-1)}`)
      continue
    }
    if (spec.marked !== undefined && !expected.some((row) => row.includes(`[${spec.marked}]`))) {
      failures.push(`${spec.name}: the slow run stored ${JSON.stringify(expected)}, not the mark ${spec.marked}`)
      console.log(`FAIL ${failures.at(-1)}`)
      continue
    }
    if (spec.ticked !== undefined && !expected.some((row) => row.includes(`[ticked ${spec.ticked}]`))) {
      failures.push(`${spec.name}: the slow run stored ${JSON.stringify(expected)}, not boxes ${spec.ticked}`)
      console.log(`FAIL ${failures.at(-1)}`)
      continue
    }
    let bad = 0
    const seen = new Map()
    for (let from = 0; from < RUNS; from += PARALLEL) {
      const batch = await Promise.all(Array.from({ length: Math.min(PARALLEL, RUNS - from) }, () => run(context, spec, 'fast')))
      for (const fast of batch) {
        const same = JSON.stringify(fast.rows) === JSON.stringify(expected) && fast.errors.length === 0
        if (same) continue
        bad += 1
        const key = JSON.stringify(fast.rows) + fast.errors.join('|')
        seen.set(key, (seen.get(key) ?? 0) + 1)
        if (process.argv.includes('--log')) console.log('      dom: ' + fast.dom)
        if (process.argv.includes('--log')) console.log(fast.log.filter((line) => !/keydown [A-Za-z0-9 #]$/.test(line) || line.includes('Enter')).join(' | '))
      }
    }
    report.push({ name: spec.name, runs: RUNS, bad })
    console.log(`${bad === 0 ? 'ok  ' : 'FAIL'} ${spec.name}: ${RUNS - bad}/${RUNS} fast runs stored what the slow run stored`)
    for (const [key, count] of seen) console.log(`      ${count}x ${key}`)
    if (bad > 0 && !spec.unbound) failures.push(`${spec.name}: ${bad}/${RUNS}`)
  }
} finally {
  await browser?.close()
  await served.close()
}
console.log(JSON.stringify(report))
if (failures.length > 0) {
  console.log(`FAILED: ${failures.join('; ')}`)
  process.exit(1)
}
