// Mounted Chromium verification of:
// 1. EditorCN BubbleMenu bold mark application and PR #239 mark offset persistence across cold reload.
// 2. Durable CRDT block-ID live section slice: real browser Enter mid-paragraph split, heading rename,
//    concurrent server duplicate heading addition, and cold reload without retargeting or losing blocks.
// 3. MarkdownPanel explicit terminal recovery view (zero silent CodeMirror / Milkdown fallback) and
//    optional Better Design `inspect-spacing` capture at 390, 1440, and 1728px (`BD_SPACING_SCRIPT`).
import { readFileSync } from 'node:fs'
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import svgr from 'vite-plugin-svgr'
import { servePage } from './harness.mjs'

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

const served = await servePage('editorcn-reconcile', [
  startStub,
  tailwindcss(),
  viteReact(),
  svgr(),
])
const checks = []
const check = (name, pass, detail) => {
  checks.push(pass)
  console.log(
    `${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`,
  )
}

let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.E2E_CHROMIUM || undefined,
  })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
    console.error(err.stack ?? err.message)
  })

  // 1. Notes EditorCN + PR #239 bold mark offset persistence across cold reload
  await page.goto(`${served.url}?view=notes`)
  await page
    .locator('[data-note-page][aria-busy="false"]')
    .waitFor({ state: 'visible' })
  const para = page.locator('.ce-block [contenteditable="true"]').first()
  await para.waitFor({ state: 'visible' })

  // Select "world" (offsets 6..11 in "Hello world again") in real Chromium DOM
  await page.evaluate(() => {
    const el = document.querySelector('.ce-block [contenteditable="true"]')
    const textNode = el.firstChild
    const range = document.createRange()
    range.setStart(textNode, 6)
    range.setEnd(textNode, 11)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
  })

  const boldBtn = page.locator('[data-item-name="bold"]')
  await boldBtn.waitFor({ state: 'visible' })
  await boldBtn.click()

  await page.waitForFunction(() => {
    const state = window.__reconcileHarness.markInspection()
    return state.marks.some(
      (m) => m.name === 'bold' && m.start === 6 && m.end === 11,
    )
  })
  check(
    'PR #239: EditorCN BubbleMenu applies bold mark at exact offsets [6, 11)',
    true,
    await page.evaluate(() => window.__reconcileHarness.markInspection()),
  )

  await page.evaluate(() => window.__reconcileHarness.coldReloadNotes())
  await page
    .locator('[data-note-page][aria-busy="false"]')
    .waitFor({ state: 'visible' })
  const boldAfterReload = await page.evaluate(() => {
    const boldEl = document.querySelector('.ce-block b, .ce-block strong')
    return {
      boldText: boldEl?.textContent ?? null,
      server: window.__reconcileHarness.markInspection(),
    }
  })
  check(
    'PR #239: bold mark DOM and offsets [6, 11) survive cold reload',
    boldAfterReload.boldText === 'world' &&
      boldAfterReload.server.marks.some(
        (m) => m.name === 'bold' && m.start === 6 && m.end === 11,
      ),
    boldAfterReload,
  )

  // 2. Check A: Live section slice — real Chromium Enter mid-paragraph split + rename + duplicate heading + cold reload
  await page.locator('[data-switch-view="slice"]').click()
  await page
    .locator('[data-harness-slice] [data-note-page][aria-busy="false"]')
    .waitFor({ state: 'visible' })
  await page.waitForFunction(() => {
    const text = document.querySelector('[data-testid="bound-slice"]')?.textContent ?? ''
    return text.includes('h-setup-1')
  })

  // Click the paragraph first so Editor.js sets BlockManager.currentBlock, then place caret after "Setup steps" and press Enter!
  await page
    .locator('[data-harness-slice] .ce-block [contenteditable="true"]')
    .nth(1)
    .click()
  await page.evaluate(() => {
    const editables = document.querySelectorAll(
      '[data-harness-slice] .ce-block [contenteditable="true"]',
    )
    const body = editables[1]
    body.focus()
    const range = document.createRange()
    range.setStart(body.firstChild, 'Setup steps'.length)
    range.collapse(true)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  })
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        '[data-harness-slice] .ce-block [contenteditable="true"]',
      ).length === 3,
  )
  await page.keyboard.type('Indeed')

  // Rename the section heading from "Setup" -> "Renamed Setup"
  const headingEditable = page
    .locator('[data-harness-slice] .ce-block [contenteditable="true"]')
    .first()
  await headingEditable.click()
  await page.evaluate(() => {
    const h = document.querySelector(
      '[data-harness-slice] .ce-block [contenteditable="true"]',
    )
    h.focus()
    const range = document.createRange()
    range.selectNodeContents(h)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  })
  await page.keyboard.type('Renamed Setup')

  // Wait for onBindSlice to record Renamed Setup on h-setup-1, append duplicate "## Setup" on server, and cold-reload!
  await page.waitForFunction(() => {
    const text = document.querySelector('[data-testid="bound-slice"]')?.textContent ?? ''
    return text.includes('Renamed Setup') && text.includes('h-setup-1')
  })
  await page.evaluate(async () => {
    await window.__reconcileHarness.coldReloadNotes(true)
  })
  await page
    .locator('[data-harness-slice] [data-note-page][aria-busy="false"]')
    .waitFor({ state: 'visible' })

  const sliceReloaded = await page.evaluate(() => {
    const texts = [
      ...document.querySelectorAll(
        '[data-harness-slice] .ce-block [contenteditable="true"]',
      ),
    ].map((el) => el.textContent?.trim())
    return {
      texts,
      server: window.__reconcileHarness.sliceInspection(),
    }
  })
  check(
    'Check A: real Chromium Enter paragraph split and heading rename stay bound to h-setup-1 across cold reload without retargeting duplicate Setup or trashing neighbors',
    sliceReloaded.texts.length === 3 &&
      sliceReloaded.texts[0] === 'Renamed Setup' &&
      sliceReloaded.texts[1] === 'Setup steps' &&
      sliceReloaded.texts[2]?.includes('Indeed') &&
      !sliceReloaded.texts.some((t) => t?.includes('Wrong duplicate')) &&
      sliceReloaded.server.ordered.some((b) => b.id === 'p-use' && b.text === 'Run the thing.') &&
      sliceReloaded.server.ordered.some(
        (b) => b.id === 'p-setup-dup' && b.text === 'Wrong duplicate section.',
      ),
    sliceReloaded.texts,
  )

  // 3. Check B: MarkdownPanel explicit terminal recovery UI (zero silent CodeMirror / Milkdown)
  await page.locator('[data-switch-view="recovery"]').click()
  await page
    .locator('[data-markdown-surface="terminal-recovery"]')
    .waitFor({ state: 'visible' })
  await page
    .locator('[data-markdown-preview="readonly"]')
    .waitFor({ state: 'visible' })

  const recoveryCheck = await page.evaluate(() => ({
    codeMirrorCount: document.querySelectorAll('.cm-editor, .cm-content').length,
    proseMirrorCount: document.querySelectorAll('.ProseMirror').length,
    editableCount: document.querySelectorAll('[contenteditable="true"]').length,
    hasRetry: [...document.querySelectorAll('button')].some((b) =>
      b.textContent?.includes('Retry in terminal'),
    ),
    hasTerminalIde: [...document.querySelectorAll('a, button')].some((b) =>
      b.textContent?.includes('Open in Terminal IDE'),
    ),
    hasPreviewText:
      document.body.textContent?.includes(
        'Real Markdown source files open in edamame in the terminal IDE.',
      ) ?? false,
  }))
  check(
    'Check B: MarkdownPanel renders explicit terminal recovery + read-only preview with zero CodeMirror or Milkdown editors',
    recoveryCheck.codeMirrorCount === 0 &&
      recoveryCheck.proseMirrorCount === 0 &&
      recoveryCheck.editableCount === 0 &&
      recoveryCheck.hasRetry &&
      recoveryCheck.hasTerminalIde &&
      recoveryCheck.hasPreviewText,
    recoveryCheck,
  )

  if (process.env.BD_SPACING_SCRIPT) {
    const scriptText = readFileSync(process.env.BD_SPACING_SCRIPT, 'utf8')
    const captures = []
    for (const [width, height] of [
      [1440, 900],
      [1728, 1080],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(150)
      const res = await page.evaluate(
        ({ code, name }) => {
          const fn = new Function('options', `return (${code});`)
          void fn
          // spacing-capture.js evaluates to a promise or object when evaluated directly
          return (0, eval)(code)
        },
        { code: scriptText, name: `recovery-${width}` },
      )
      captures.push({ width, result: res })
    }
    console.log('BD_CAPTURES:' + JSON.stringify(captures))
  }

  check('mounted reconciliation harness raised no browser errors', pageErrors.length === 0, pageErrors)
} finally {
  await browser?.close()
  await served.close()
}

if (checks.some((ok) => !ok)) {
  process.exit(1)
}
console.log(`\n${checks.length} of ${checks.length} checks passed`)
