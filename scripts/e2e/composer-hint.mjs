// The hint over an empty message box follows what is drawn in it, in real Chromium: real keys, and an input method's
// composition (CDP `Input.imeSetComposition`). It is read on the frame that follows each change, the one a person
// sees: the composer's own text is written after the binding's flush and not at all while a word is composed, so a
// hint that followed it would show over the first letters, and over the whole of a composed Japanese or Chinese word.
//
//   node scripts/e2e/composer-hint.mjs [--built]
import { chromium } from 'playwright-core'
import { servePage } from './harness.mjs'

const served = await servePage('composer')
const checks = []
const check = (name, pass, detail) => {
  checks.push(pass)
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`)
}
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM })
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(served.url)
  await page.getByRole('textbox', { name: 'Message input' }).waitFor()
  await page.locator('[data-note-engine] [data-block-id]').first().waitFor()
  const cdp = await context.newCDPSession(page)
  /** What the holder says, and what is drawn, on the next frame. */
  const onNextFrame = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const holder = document.querySelector('.theorem-composer-engine')
              const blocks = [...holder.querySelectorAll('[data-block-id]')]
              resolve({
                hint: holder.getAttribute('data-draft-empty'),
                shown: getComputedStyle(holder, '::before').content,
                text: blocks.map((block) => block.textContent).join('|'),
              })
            }),
          ),
        ),
    )
  // (This page carries no style sheet: what the sheet draws from the attribute is read by `oracle:states` in the app.)
  const hidden = (seen) => seen.hint === 'false'
  const drawn = (seen) => seen.hint === 'true'

  // The page starts with a draft in it: a draft that is there hides the hint, and emptied it shows it.
  const first = await onNextFrame()
  check('a draft already written hides the hint', hidden(first), first)
  await page.locator('[data-note-engine] [data-block-id]').first().click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  const emptied = await onNextFrame()
  check('an emptied draft shows the hint', drawn(emptied), emptied)
  // Real keys, one at a time: the hint is gone on the frame after the first letter, not after the composer's text.
  await page.keyboard.type('a')
  const afterKey = await onNextFrame()
  check('the first real key hides the hint on the next frame', hidden(afterKey), afterKey)
  await page.keyboard.press('Backspace')
  const afterBackspace = await onNextFrame()
  check('Backspace over the only letter shows it again', drawn(afterBackspace), afterBackspace)
  await page.keyboard.type('hello')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  const cleared = await onNextFrame()
  check('a cleared draft shows it', drawn(cleared), cleared)

  // An input method composes a word: its text is in the block while it is composed, and the hint stays away.
  await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
  const composing1 = await onNextFrame()
  check('the first letter of a composed word hides the hint', hidden(composing1), composing1)
  await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
  const composing2 = await onNextFrame()
  check('and so does the whole word while it is composed', hidden(composing2), composing2)
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  const cancelled = await onNextFrame()
  check('a composition given up shows it again', drawn(cancelled), cancelled)
  await cdp.send('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 })
  await cdp.send('Input.insertText', { text: '日本' })
  const committed = await onNextFrame()
  check('a committed word keeps it away', hidden(committed) && committed.text.includes('日本'), committed)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')

  // A draft written by something other than keys (the page's own text, a restored draft) is followed the same way.
  await page.evaluate(() => {
    const block = document.querySelector('.theorem-composer-engine [data-block-id]')
    block.textContent = 'restored words'
  })
  const restored = await onNextFrame()
  check('words put in the block by anything but a key hide it', hidden(restored), restored)
  check('the composer raised no browser errors', errors.length === 0, errors)
} finally {
  await browser?.close()
  await served.close()
}
const passed = checks.filter(Boolean).length
console.log(`\n${passed} of ${checks.length} checks passed`)
process.exit(passed === checks.length ? 0 : 1)
