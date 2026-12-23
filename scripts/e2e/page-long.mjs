// A long note in real Chromium: how long each thing takes when the page holds a thousand blocks, against limits
// generous enough for a busy machine and tight enough that the faults found in December 2026 fail them (a paste of
// 1,000 lines took 184 s, typing 34 keys at the end 82 s, a reload 18 s; each was work that followed the size of the
// page, not of the edit).
//
//   node scripts/e2e/page-long.mjs
//   PAGE_LONG_BLOCKS=100,1000,3000 node scripts/e2e/page-long.mjs     the sizes to try (the limits below are for 1,000)
//   PAGE_LONG_SCALE=3 node scripts/e2e/page-long.mjs                   a slower machine: every limit times 3
//
// Steps timed at each size: the paste of that many lines, until they are drawn and until the chip says Saved; 34 keys
// typed at the end, then 28 at the top (the slowest key, the median key by Chromium's Event Timing, the longest task);
// five Enters, five Backspaces, one undo; the wait for Saved; a reload until the page is editable. One line per step,
// with the machine's load average beside it, as JSON, so a run can be pasted into a report.
//
// What decides the fault is where the time goes, so two causes are also checked directly: the page's own style sheets
// carry no `:has()` that asks for `:empty` (the browser rechecks every `:has()` for each change to any text in the page,
// and restyles all of it: 110 ms a key at 1,000 blocks), and a paste lands in one change (its blocks drawn in one task).
import { execSync } from 'node:child_process'
import { UI } from './config.mjs'
import { READ, check, finish, log, open } from './lib.mjs'

const SIZES = (process.env.PAGE_LONG_BLOCKS ?? '1000').split(',').map(Number)
const SCALE = Number(process.env.PAGE_LONG_SCALE ?? 1)
const EDITABLE = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]'
const BLOCKS = '[data-note-engine] .note-engine__holder:not([inert]) .ce-block'
const LABELS = { Saved: 'saved', Edited: 'pending', 'Saving…': 'saving', 'Changed elsewhere': 'conflict', 'Not saved': 'error' }

/** What each step may take at 1,000 blocks, in ms, on the machine this was written on at a load average of 10 to 40. */
const LIMITS = {
  paste: 20_000,
  pasteSaved: 60_000,
  typeEnd: 8_000,
  typeTop: 8_000,
  longTask: 1_500,
  enterX5: 10_000,
  backspaceX5: 8_000,
  undo: 4_000,
  saved: 30_000,
  reload: 30_000,
}
const limit = (name, size) => LIMITS[name] * SCALE * Math.max(1, size / 1000)

const load = () => execSync('uptime').toString().match(/load averages?: ([\d.]+)/)?.[1] ?? '?'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const rows = []
const row = (size, step, ms, extra = {}) => {
  const entry = { size, step, ms: Math.round(ms), load: load(), ...extra }
  rows.push(entry)
  console.log(JSON.stringify(entry))
  return entry
}

const session = await open('/notes')
const { page, context } = session
page.setDefaultTimeout(120_000)
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: UI }).catch(() => {})
await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor(READ)

const chip = () =>
  page.evaluate((labels) => {
    for (const span of document.querySelectorAll('span.shrink-0.text-xs')) {
      const label = labels[span.textContent.trim()]
      if (label !== undefined && span.getClientRects().length > 0) return label
    }
    return 'none'
  }, LABELS)

/** Milliseconds until the chip says Saved and keeps saying it for half a second; -1 when it does not within `max`. */
async function savedAfter(max) {
  const started = Date.now()
  while (Date.now() - started < max) {
    if ((await chip()) === 'saved') {
      await sleep(500)
      if ((await chip()) === 'saved') return Date.now() - started - 500
    }
    await sleep(100)
  }
  return -1
}

/** A new note, made through the Notes tools as a person makes one, and waited for until its own page is open (a
 * reload leaves the last note on screen, and its editor must not stand in for the new one's). */
async function newNote() {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/documents/v2/documents', READ),
    (async () => {
      await page.getByRole('toolbar', { name: 'Notes tools' }).getByRole('button', { name: 'New', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Note', exact: true }).click()
    })(),
  ])
  const created = await response.json()
  const { documentId } = created.document ?? created.summary ?? created
  await page.waitForURL((url) => decodeURIComponent(url.pathname) === `/notes/${documentId}`, READ)
  await page.locator(EDITABLE).first().waitFor(READ)
  await sleep(1500)
}

/** Long tasks and the keydown-to-paint times of what happens until `take()` is called. */
const watch = () =>
  page.evaluate(() => {
    window.__long = { tasks: [], keys: [] }
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__long.tasks.push(Math.round(entry.duration))
    }).observe({ type: 'longtask' })
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (entry.name === 'keydown') window.__long.keys.push(Math.round(entry.duration))
    }).observe({ type: 'event', durationThreshold: 16 })
  })
const take = () =>
  page.evaluate(() => {
    const { tasks, keys } = window.__long
    window.__long = { tasks: [], keys: [] }
    keys.sort((a, b) => a - b)
    return { longTask: Math.max(0, ...tasks), keyMedian: keys[Math.floor(keys.length / 2)] ?? 0, keyWorst: keys.at(-1) ?? 0 }
  })

const typed = async (text) => {
  await watch()
  const started = Date.now()
  for (const character of text) await page.keyboard.type(character)
  const wall = Date.now() - started
  await sleep(300)
  return { wall, ...(await take()) }
}
const pressed = async (key, times) => {
  await watch()
  const started = Date.now()
  for (let i = 0; i < times; i += 1) await page.keyboard.press(key)
  const wall = Date.now() - started
  await sleep(300)
  return { wall, ...(await take()) }
}

/** Every style rule of the page that asks `:has()` for `:empty`: each makes every key restyle the whole page. */
const hasEmptyRules = () =>
  page.evaluate(() => {
    const found = []
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule.cssRules?.length && !rule.selectorText) walk(rule.cssRules)
        else if (rule.selectorText && /:has\([^)]*:empty/.test(rule.selectorText)) found.push(rule.selectorText.slice(0, 160))
      }
    }
    for (const sheet of document.styleSheets) {
      try {
        walk(sheet.cssRules)
      } catch {
        // A sheet from another origin cannot be read, and is not the app's.
      }
    }
    return found
  })

await newNote()
const rules = await hasEmptyRules()
check('no style rule asks :has() for :empty (it makes every key restyle the whole page)', rules.length === 0, rules.join(' | '))

for (const size of SIZES) {
  if (size !== SIZES[0]) await newNote()
  log(`${size} blocks`)
  await page.locator(EDITABLE).first().click()
  const lines = Array.from({ length: size }, (_, i) => `Line ${i + 1}: the quick brown fox jumps over the lazy dog ${i % 7 === 0 ? '(with a longer tail of words to wrap)' : ''}`.trim())
  await page.evaluate(
    (text) => navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }) })]),
    lines.join('\n'),
  )
  await watch()
  let started = Date.now()
  await page.keyboard.press('ControlOrMeta+v')
  await page.waitForFunction(([selector, count]) => document.querySelectorAll(selector).length >= count, [BLOCKS, size], { polling: 100, timeout: limit('paste', size) * 5 })
  const drawn = Date.now() - started
  const pasteSide = await take()
  row(size, 'paste-drawn', drawn, pasteSide)
  check(`${size} pasted lines are drawn within ${limit('paste', size) / 1000} s`, drawn <= limit('paste', size), `${drawn} ms`)
  check(`${size} pasted lines are drawn in one task, not one task per block (longest task ${pasteSide.longTask} ms)`, pasteSide.longTask <= limit('paste', size) / 2, `${pasteSide.longTask} ms`)
  const pasteSaved = await savedAfter(limit('pasteSaved', size) * 3)
  row(size, 'paste-saved', pasteSaved)
  check(`the chip says Saved within ${limit('pasteSaved', size) / 1000} s of the paste`, pasteSaved >= 0 && pasteSaved <= limit('pasteSaved', size), `${pasteSaved} ms`)

  const keysEnd = await typed('hello typing at the end of it all')
  row(size, 'type-end-34', keysEnd.wall, keysEnd)
  check(`34 keys at the end take under ${limit('typeEnd', size) / 1000} s`, keysEnd.wall <= limit('typeEnd', size), `${keysEnd.wall} ms`)
  check(`no task while typing at the end lasts ${limit('longTask', size)} ms`, keysEnd.longTask <= limit('longTask', size), `${keysEnd.longTask} ms`)
  await page.keyboard.press('ControlOrMeta+Home')
  await sleep(500)
  const keysTop = await typed('top typing, twenty-eight')
  row(size, 'type-top-24', keysTop.wall, keysTop)
  check(`24 keys at the top take under ${limit('typeTop', size) / 1000} s`, keysTop.wall <= limit('typeTop', size), `${keysTop.wall} ms`)
  check(`no task while typing at the top lasts ${limit('longTask', size)} ms`, keysTop.longTask <= limit('longTask', size), `${keysTop.longTask} ms`)

  await page.locator(EDITABLE).nth(Math.floor(size / 2)).click()
  await page.keyboard.press('End')
  await sleep(300)
  const enters = await pressed('Enter', 5)
  row(size, 'enter-x5', enters.wall, enters)
  check(`five Enters in the middle take under ${limit('enterX5', size) / 1000} s`, enters.wall <= limit('enterX5', size), `${enters.wall} ms`)
  const backspaces = await pressed('Backspace', 5)
  row(size, 'backspace-x5', backspaces.wall, backspaces)
  check(`five Backspaces take under ${limit('backspaceX5', size) / 1000} s`, backspaces.wall <= limit('backspaceX5', size), `${backspaces.wall} ms`)
  const undo = await pressed('ControlOrMeta+z', 1)
  row(size, 'undo', undo.wall, undo)
  check(`an undo takes under ${limit('undo', size) / 1000} s`, undo.wall <= limit('undo', size), `${undo.wall} ms`)
  const saved = await savedAfter(limit('saved', size) * 3)
  row(size, 'saved-after-edits', saved)
  check(`the chip says Saved within ${limit('saved', size) / 1000} s of the last edit`, saved >= 0 && saved <= limit('saved', size), `${saved} ms`)

  started = Date.now()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(([selector, count]) => document.querySelectorAll(selector).length >= count, [BLOCKS, size], { polling: 100, timeout: limit('reload', size) * 5 })
  const reloaded = Date.now() - started
  row(size, 'reload-to-editable', reloaded)
  check(`a reload is editable within ${limit('reload', size) / 1000} s`, reloaded <= limit('reload', size), `${reloaded} ms`)
  await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor(READ)
}

await finish(session)
