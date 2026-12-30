// What is typed in the composer is what is sent: random strings of letters, spaces and the characters Markdown
// reads (`_ * ~ ` = [ ] ( ) \ # - >`) are typed key by key in real Chromium, and for each one
//
//   1. the text shown is the typed text with characters taken out, in order (nothing is made up),
//   2. every character that Markdown keeps of the typed text is shown (a keystroke is never lost), and
//   3. what is sent, read as Markdown, says the text that is shown.
//
// It reads the Markdown with the app's own importer, so it runs under bun:
//
//   bun scripts/e2e/composer-typing.mjs --built [--runs 60] [--seed 1] [--text 'one string']
//
// A failing string is printed with what was shown and what was sent.
import { chromium } from 'playwright-core'
import { importMarkdownBlocks } from '../../src/lib/pages/markdown-import.ts'
import { servePage } from './harness.mjs'

const argument = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? fallback : Number(process.argv[at + 1])
}
const only = process.argv.includes('--text')
  ? process.argv[process.argv.indexOf('--text') + 1]
  : undefined
const runs = only === undefined ? argument('runs', 60) : 0
let seed = argument('seed', 1)
const random = () => {
  // A small deterministic generator, so a failing string can be run again with the same --seed.
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}
const ALPHABET = [...'abcxyz  ___*~`=[]()\\#->0']
const stringOf = () => {
  const typed = Array.from(
    { length: 3 + Math.floor(random() * 14) },
    () => ALPHABET[Math.floor(random() * ALPHABET.length)],
  ).join('')
  // A draft of spaces only is an empty one: it is not a string to compare.
  return typed.trim() === '' ? stringOf() : typed
}
// The strings the live shortcuts have to get right, whatever the generator draws.
const FIXED = [
  'use snake_case_name here and my_var_2 and *star*',
  '*star* and **bold** and ~~gone~~ and `code`',
  '2 * 3 * 4 and 5 ** 2',
  '__init__x and _a_b_ and a_b_',
  'x *a* b',
  '__init__.py, __main__ and _private_ then _x_ and __y__',
  '**__init__** and _a **b** c_ and *_x_*',
]
// Whether every character of `part` is in `whole`, in order.
const within = (part, whole) => {
  let at = 0
  for (const character of part) {
    at = whole.indexOf(character, at) + 1
    if (at === 0) return false
  }
  return true
}

const served = await servePage('composer')
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM,
})
const failures = []
try {
  const page = await (await browser.newContext()).newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(served.url)
  const input = page.getByRole('textbox', { name: 'Message input' })
  await input.waitFor()
  await page.locator('[data-note-engine]').waitFor({ state: 'visible' })
  const draft = () => page.getByTestId('draft').textContent()
  let previous
  for (const typed of only === undefined
    ? [...FIXED, ...Array.from({ length: runs }, stringOf)]
    : [only]) {
    await page.getByRole('button', { name: 'Load Empty', exact: true }).click()
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="sent-count"]').textContent ===
        '0',
    )
    await page.locator('[data-note-engine] [data-block-id]').first().click()
    await page.keyboard.type(typed, { delay: 4 })
    await page.waitForTimeout(120)
    const sent = await draft()
    const shown = await input.evaluate((holder) =>
      [...holder.querySelectorAll('[data-block-id][contenteditable="true"]')]
        .map((block) => block.textContent)
        .join('\n'),
    )
    // GFM reads a single `~` pair as strikethrough, which is not typed here (`~~` is): such a string is not read
    // as Markdown for the comparison, only checked for characters and underscores.
    const loneTilde = /(^|[^~])~([^~]|$)/u.test(typed)
    // Only a block that starts as text is compared: a `#`, `-` or `>` at the start makes another kind of block.
    if (/^\s*(#|-|>|\d+[.)]|\*\s|\+\s|\[[ x]?\]|`{3}|~{3})/u.test(typed))
      continue
    // An underscore is never syntax in the composer, so the text is read that way.
    const reader = { underscores: 'literal' }
    const read = importMarkdownBlocks(sent, reader)
    const readText = read.map((block) => block.text).join('\n')
    // A character is kept when it is shown, or Markdown reads it as a delimiter: what Markdown reads of the
    // typed text is in the shown text, and the shown text is in the typed text, each in order.
    const typedReading = importMarkdownBlocks(typed, reader)
      .map((block) => block.text)
      .join('\n')
    const problems = []
    if (!within(shown, typed))
      problems.push('shown is not the typed text with characters taken out')
    if (!loneTilde && !within(typedReading.trim(), shown))
      problems.push('a character Markdown keeps in the typed text is not shown')
    // What is sent has exactly the underscores that were typed, and none of them escaped.
    const bare = (text) => text.replaceAll('\\', '')
    if (bare(sent).split('_').length !== bare(typed).split('_').length)
      problems.push('what is sent has other underscores than were typed')
    if (!typed.includes('\\') && sent.includes('\\_'))
      problems.push('an underscore is escaped')
    if (
      !loneTilde &&
      readText.replace(/\s+/gu, ' ').trim() !==
        shown.replace(/\s+/gu, ' ').trim()
    )
      problems.push('what is sent does not read as the text shown')
    if (problems.length > 0)
      failures.push({ typed, shown, sent, problems, after: previous })
    previous = typed
  }
  if (errors.length > 0) failures.push({ typed: '(page)', problems: errors })
} finally {
  await browser.close()
  await served.close()
}
for (const failure of failures) console.log('FAIL', JSON.stringify(failure))
const total = only === undefined ? FIXED.length + runs : 1
console.log(`${total - failures.length} of ${total} strings typed as typed`)
process.exit(failures.length === 0 ? 0 : 1)
