// The writing view on real chat pages (CDF 1.3 C13-10): the draft starts under
// its header, the caret is on the page, and nothing prints through the pinned
// header or toolbar, in a new chat (which has more page below the composer) and
// in a long thread.
import assert from 'node:assert/strict'
import { launchReviewBrowser } from './review-browser.mjs'

const base = process.env.ORACLE_BASE ?? 'http://127.0.0.1:3117'
const browser = await launchReviewBrowser()

const read = (page) =>
  page.evaluate(() => {
    const shown = (selector, root = document) =>
      [...root.querySelectorAll(selector)].find((e) => e.getClientRects().length)
    const form = shown('.aui-composer-root')
    const viewport = form.closest('.appearance-thread-viewport')
    const header = shown('[data-composer-writing-header]', form)
    const toolbar = shown('.appearance-composer-toolbar', form)
    const editor = shown('.appearance-composer-editor', form)
    const box = (e) => {
      const { top, bottom } = e.getBoundingClientRect()
      return { top, bottom }
    }
    const selection = getSelection()
    // An empty line has no caret box; its line break stands for it.
    const caretBox = () => {
      if (!selection.rangeCount || !editor.contains(selection.focusNode)) return null
      const range = selection.getRangeAt(0)
      if (range.getBoundingClientRect().height) return box(range)
      const { focusNode: node, focusOffset: at } = selection
      const line = node.childNodes[at] ?? node.childNodes[at - 1] ?? node
      return box(line instanceof Element ? line : line.parentElement)
    }
    const caret = caretBox()
    const layer = (e) => Number(getComputedStyle(e).zIndex)
    return {
      view: form.dataset.writingView,
      page: box(viewport),
      header: header && box(header),
      headerGround: header && getComputedStyle(header).backgroundColor,
      toolbar: box(toolbar),
      editor: box(editor),
      caret,
      over: header && [layer(header) > layer(editor), layer(toolbar) > layer(editor)],
      preview: Boolean(shown('[data-appearance-part="activity-compact"]')),
    }
  })

/** The writing view with the caret on the page and its pinned bars over the draft. */
function assertWriting(state, name) {
  const detail = `${name} ${JSON.stringify(state)}`
  assert.equal(state.view, 'full', detail)
  assert.deepEqual(state.over, [true, true], detail)
  assert.notEqual(state.headerGround, 'rgba(0, 0, 0, 0)', detail)
  assert(state.caret, detail)
  assert(state.caret.top >= state.header.bottom - 1, detail)
  assert(state.caret.bottom <= Math.min(state.page.bottom, state.toolbar.top) + 1, detail)
  assert.equal(state.preview, false, detail)
}

async function review(story, width, height, lines) {
  const name = `${story} ${width}`
  const page = await browser.newPage({ viewport: { width, height } })
  await page.goto(`${base}/story/${story}`, { timeout: 60_000 })
  await page
    .locator('[data-story-ready]')
    .waitFor({ state: 'attached', timeout: 60_000 })
  const input = page
    .getByRole('textbox', { name: 'Message input', exact: true })
    .filter({ visible: true })
    .first()
  await input.click()
  await page.keyboard.press('ControlOrMeta+A')
  for (let line = 1; line <= lines; line++) {
    if (line > 1) await page.keyboard.press('Shift+Enter')
    await page.keyboard.insertText(`Line ${line} of the draft.`)
  }
  const settled = (view) =>
    page
      .waitForFunction(
        (view) =>
          [...document.querySelectorAll('.aui-composer-root')].find(
            (e) => e.getClientRects().length,
          )?.dataset.writingView === view,
        view,
      )
      .then(() => page.waitForTimeout(400))
  await settled('full')
  const typed = await read(page)
  assertWriting(typed, `${name} typed`)
  const short = lines < 20
  if (short) assert(typed.editor.top >= typed.header.bottom - 1, JSON.stringify(typed))

  const button = (label) =>
    page.getByRole('button', { name: label }).filter({ visible: true }).first()
  await button('Return to chat').click()
  await settled('excerpt')
  const back = await read(page)
  assert(
    back.editor.top >= back.page.top && back.toolbar.bottom <= back.page.bottom + 1,
    JSON.stringify(back),
  )
  await button(/^Continue writing/).click()
  await settled('full')
  const again = await read(page)
  assertWriting(again, `${name} continued`)
  if (short) assert(again.editor.top >= again.header.bottom - 1, JSON.stringify(again))
  await page.close()
  console.log(`PASS ${name}: ${lines} lines, returned and continued`)
}

/** Opens a story with its message input ready. */
async function open(story, width, height) {
  const page = await browser.newPage({
    viewport: { width, height },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  await page.goto(`${base}/story/${story}`, { timeout: 60_000 })
  await page
    .locator('[data-story-ready]')
    .waitFor({ state: 'attached', timeout: 60_000 })
  const input = page
    .getByRole('textbox', { name: 'Message input', exact: true })
    .filter({ visible: true })
    .first()
  await input.click()
  return { page, input }
}
const inView = (page, view) =>
  page
    .waitForFunction(
      (view) =>
        [...document.querySelectorAll('.aui-composer-root')].find(
          (e) => e.getClientRects().length,
        )?.dataset.writingView === view,
      view,
      { timeout: 10_000 },
    )
    .then(() => page.waitForTimeout(400))

/** Pasted paragraphs open the view; its menus show, and the caret comes back into it. */
async function paste(width, height) {
  const { page, input } = await open('new-chat', width, height)
  // Under 50 lines: a longer paste becomes an attachment.
  await page.evaluate(
    (text) => navigator.clipboard.writeText(text),
    Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n'),
  )
  await page.keyboard.press('ControlOrMeta+V')
  await inView(page, 'full')
  assertWriting(await read(page), `${width} pasted`)

  for (const trigger of ['/', '@']) {
    await page.keyboard.type(` ${trigger}`)
    const menu = page.locator('[data-slot="composer-trigger-popover"]')
    await menu.filter({ visible: true }).first().waitFor({ timeout: 10_000 })
    await page.waitForTimeout(300)
    const seen = await menu
      .filter({ visible: true })
      .first()
      .evaluate((node) => {
        const box = node.getBoundingClientRect()
        const at = [0.1, 0.5, 0.9].flatMap((y) =>
          [0.1, 0.5, 0.9].map((x) =>
            document.elementFromPoint(
              box.left + box.width * x,
              box.top + box.height * y,
            ),
          ),
        )
        return { all: at.every((e) => node.contains(e)), top: box.top, bottom: box.bottom }
      })
    assert(seen.all, `${width} ${trigger} menu is covered or off the page: ${JSON.stringify(seen)}`)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
  }

  const button = (label) =>
    page.getByRole('button', { name: label }).filter({ visible: true }).first()
  const comeBack = async (name, before) => {
    await button('Return to chat').click()
    await inView(page, 'excerpt')
    await before?.()
    await button(/^Continue writing/).click()
    await inView(page, 'full')
    assertWriting(await read(page), `${width} ${name}`)
  }
  await comeBack('back at the end')
  await comeBack('back after clicking away', () => page.mouse.click(width - 8, height - 40))

  // The caret on an empty line in the middle of one long paragraph.
  await input.click()
  await page.keyboard.press('ControlOrMeta+A')
  for (let line = 1; line <= 60; line++) {
    if (line > 1) await page.keyboard.press('Shift+Enter')
    if (line !== 45) await page.keyboard.insertText(`Line ${line}.`)
  }
  for (let line = 60; line > 45; line--) await page.keyboard.press('ArrowUp')
  await comeBack('back on an empty line')
  await page.close()
  console.log(`PASS ${width}: paste, both menus, and the caret on return`)
}

/** A short draft stays in the chat however the window is resized around it. */
async function resize() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  await page.goto(`${base}/story/shell-compare`, { timeout: 60_000 })
  await page
    .locator('[data-story-ready]')
    .waitFor({ state: 'attached', timeout: 60_000 })
  const input = page
    .getByRole('textbox', { name: 'Message input', exact: true })
    .filter({ visible: true })
    .first()
  await input.fill('A short draft that a narrow window must not open.')
  for (const width of [390, 1440, 320, 1920, 390, 700, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.waitForTimeout(350)
    const views = await page.evaluate(() =>
      [...document.querySelectorAll('[data-writing-view]')].map(
        (e) => e.dataset.writingView,
      ),
    )
    assert(
      views.every((view) => view === 'compact'),
      `${width}px opened the writing view: ${views}`,
    )
  }
  await page.close()
  console.log('PASS a short draft stays in the chat through seven resizes')
}

try {
  await resize()
  await Promise.all([paste(1440, 900), paste(390, 844)])
  await Promise.all([
    review('new-chat', 1440, 900, 10),
    review('new-chat', 390, 844, 10),
  ])
  await Promise.all([
    review('design-oracle-long', 1440, 900, 60),
    review('design-oracle-long', 390, 844, 40),
  ])
} finally {
  await browser.close()
}
