// A real guest editor, without submitting a prompt or invoking a model.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const base = 'http://localhost:3122'
const browser = await chromium.launch({ channel: 'chromium' })
try {
  const page = await browser.newPage({
    viewport: { width: 1620, height: 990 },
    deviceScaleFactor: 2,
  })
  const response = await page.request.post(base + '/api/guest/v1/session', {
    headers: { origin: base },
    data: {},
  })
  assert(response.ok(), 'Local guest admission failed')
  await page.goto(base + '/p/join', { waitUntil: 'domcontentloaded' })
  const field = page.locator('.ProseMirror[contenteditable=true]').first()
  await field.click({ timeout: 60000 })
  const line = 'Example: https://example.test/hello and other things.'
  // Seed through the editor DOM. Large clipboard pastes turn into attachments.
  await field.evaluate((el, text) => {
    const blocks = Array.from({ length: 825 }, () => {
      const paragraph = document.createElement('p')
      paragraph.textContent = text
      return paragraph
    })
    el.replaceChildren(...blocks)
    window.getSelection().collapse(el.lastChild, 1)
    el.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText' }),
    )
  }, line)
  await page.waitForFunction(
    () =>
      document.querySelector('.ProseMirror[contenteditable=true]')
        ?.childElementCount === 825,
  )
  assert.equal(await field.locator('p').count(), 825)
  await page.evaluate(() => {
    const width = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetWidth',
    ).get
    window.cursorReads = 0
    window.frames = []
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get() {
        if (/virtual-cursor/.test(this.className)) window.cursorReads++
        return width.call(this)
      },
    })
    addEventListener(
      'keydown',
      (event) => {
        const start = event.timeStamp
        requestAnimationFrame(() =>
          window.frames.push(performance.now() - start),
        )
      },
      true,
    )
  })
  const suffix = 'How much sunlight?'
  const start = Date.now()
  await page.keyboard.type(suffix)
  const elapsed = Date.now() - start
  await page.waitForFunction(
    (length) => window.frames.length === length,
    suffix.length,
  )
  const { reads, frames } = await page.evaluate(() => ({
    reads: window.cursorReads,
    frames: window.frames,
  }))
  const text = await field.innerText()
  console.log({ elapsed, maxFrameMs: Math.round(Math.max(...frames)), reads })
  assert.equal(text.trim().split(/\n+/).join(''), line.repeat(825) + suffix)
  assert.equal(reads, 0, 'The virtual cursor forced layout during typing')
} finally {
  await browser.close()
}
