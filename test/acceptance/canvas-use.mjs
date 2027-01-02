#!/usr/bin/env node
// Drives the canvas story (the real canvas over the in-browser reference host, no server
// needed) in headless Chromium with real pointer and key events, and says for each thing
// a person does whether it worked. These are the gestures a unit test cannot make: there
// is no layout or hit testing outside a browser.
//
//   node test/acceptance/canvas-use.mjs [outDir]
//   CANVAS_UI_URL=http://127.0.0.1:3111 (default)
//
// Exits 1 when any check fails.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { chromium } from 'playwright-core'

const BASE = process.env.CANVAS_UI_URL ?? 'http://127.0.0.1:3111'
const OUT = path.resolve(process.argv[2] ?? 'test/acceptance/out')
fs.mkdirSync(OUT, { recursive: true })

/** A real, tiny PNG of one colour, so uploads are real pictures. */
function png(r, g, b, size = 24) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buffer) => {
    let c = 0xffffffff
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat()),
  ])
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const checks = []
const check = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) })
}

const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width: 1500, height: 900 },
  colorScheme: 'dark',
  deviceScaleFactor: 2,
})
const pageErrors = []
page.on('pageerror', (error) => pageErrors.push(error.message))

const node = (id) => page.locator(`[data-slot="patch-node"][data-node-id="${id}"]`)
const flowNode = (id) => page.locator(`.react-flow__node[data-id="${id}"]`)
const card = (id) => page.locator(`[data-slot="result-node"][data-node-id="${id}"]`)
const inputs = () => page.locator('[data-slot="patch-node"][data-face="input"]')
const wires = () =>
  page.locator('.react-flow__edge:not([data-id^="made~"])').count()
const settle = (ms = 350) => page.waitForTimeout(ms)
const center = async (locator) => {
  const box = await locator.boundingBox()
  if (!box) throw new Error('nothing to point at')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
async function drag(from, to, steps = 12) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 6, from.y + 6, { steps: 2 })
  await page.mouse.move(to.x, to.y, { steps })
  await settle(120)
  await page.mouse.up()
  await settle()
}
const outSocket = (id) =>
  page.locator(`.react-flow__node[data-id="${id}"] .react-flow__handle.source`).first()
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })

try {
  await page.goto(`${BASE}/story/patch-canvas`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  })
  await page.waitForSelector('[data-slot="result-node"]', { timeout: 30_000 })
  await settle(2500)

  // 1. MG-P1-04: Canvas opens flat in Plan view by default (no 38° tilt), and
  // double-clicking empty canvas opens the capability creation menu instead of
  // spawning a stray empty input node. Selecting "Add media or text" creates an
  // input node with focus ready for typing.
  const isTilted = await page.locator('[data-world="tilted"]').count()
  check('canvas opens in flat Plan view by default (not tilted)', isTilted === 0, {
    tiltedCount: isTilted,
  })

  const before = await inputs().count()
  // Wide-open empty pane area in flat Plan view (the old 880,380 landed on text2 in Plan).
  const blank = { x: 1280, y: 520 }
  await page.mouse.dblclick(blank.x, blank.y)
  await settle()
  const palette = page.locator('[data-slot="patch-palette"]')
  const paletteVisible = await palette.isVisible()
  const optionCount = await palette.locator('[role="option"]').count()
  check(
    'double-click on empty canvas opens the creation menu without spawning a stray input',
    paletteVisible && optionCount > 0 && (await inputs().count()) === before,
    { paletteVisible, optionCount, inputsNow: await inputs().count(), before },
  )
  await palette.locator('[role="option"]', { hasText: 'Add media or text' }).first().click()
  await settle()
  const focusedIsDraft = await page.evaluate(
    () => document.activeElement?.getAttribute('aria-label') === 'Add to this input',
  )
  check(
    'picking "Add media or text" creates an input with the cursor in it',
    (await inputs().count()) === before + 1 && focusedIsDraft,
    { inputsNow: await inputs().count(), before, focusedIsDraft },
  )
  await page.keyboard.type('hello there')
  await page.keyboard.press('Escape')
  await settle()
  const typed = inputs().filter({ hasText: 'hello there' })
  check('typing lands in the new input', (await typed.count()) === 1)
  const typedSelected = await page
    .locator('.react-flow__node.selected')
    .filter({ hasText: 'hello there' })
    .count()
  check('Escape leaves the text with the input selected', typedSelected === 1)

  // 2. Backspace deletes the selected node (and not while typing in it).
  await page.keyboard.press('Backspace')
  await settle()
  check('Backspace deletes the selected input', (await typed.count()) === 0 && (await inputs().count()) === before)
  await page.keyboard.press('ControlOrMeta+z')
  await settle()
  check('undo brings it back', (await inputs().filter({ hasText: 'hello there' }).count()) === 1)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await settle()

  await page.mouse.dblclick(blank.x, blank.y)
  await settle()
  await palette.locator('[role="option"]', { hasText: 'Add media or text' }).first().click()
  await settle()
  await page.keyboard.press('Backspace')
  await settle()
  check('Backspace in an empty input removes it', (await inputs().count()) === before)

  // 3. A step: click its name, Backspace, undo.
  // NameUnder renders as a button.td-name (was historically a span).
  await node('lonely').locator('.td-name', { hasText: 'Second picture' }).click()
  await settle()
  check('clicking a step selects it', (await page.locator('.react-flow__node.selected[data-id="lonely"]').count()) === 1)
  await page.keyboard.press('Backspace')
  await settle()
  check('Backspace deletes the selected step', (await node('lonely').count()) === 0)
  await page.keyboard.press('ControlOrMeta+z')
  await settle()
  check('undo brings the step back', (await node('lonely').count()) === 1)

  // 4. One input takes many pictures, and text after them.
  const pictures = [
    [220, 60, 60],
    [60, 160, 90],
    [70, 110, 220],
    [230, 190, 60],
  ].map(([r, g, b], index) => ({
    name: `picture-${index + 1}.png`,
    mimeType: 'image/png',
    buffer: png(r, g, b),
  }))
  await node('left').locator('input[type="file"]').setInputFiles(pictures)
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        '[data-slot="patch-node"][data-node-id="left"] img',
      ).length === 4,
    undefined,
    { timeout: 10_000 },
  ).catch(() => {})
  check('four pictures added to one input all show in it', (await node('left').locator('img').count()) === 4, {
    pictures: await node('left').locator('img').count(),
  })
  await node('left').locator('textarea[aria-label="Add to this input"]').click()
  await page.keyboard.type('and a note after the pictures')
  await page.keyboard.press('Escape')
  await settle()
  check(
    'text can be added to an input that already holds pictures',
    (await node('left').locator('img').count()) === 4 &&
      (await node('left').locator('textarea[aria-label="Text"]').count()) === 2,
    { texts: await node('left').locator('textarea[aria-label="Text"]').count() },
  )
  await shot('use-many-pictures')

  // 5. Wiring is never refused: one to many, many to one, one source two ways.
  const wiresBefore = await wires()
  await flowNode('idea').hover()
  await drag(await center(outSocket('idea')), await center(node('lonely')))
  await flowNode('idea').hover()
  await drag(await center(outSocket('idea')), await center(node('together')))
  check('one input wired to two more steps (one source, many targets)', (await wires()) === wiresBefore + 2, {
    before: wiresBefore,
    after: await wires(),
  })
  // The same source again, into a named setting of a step it already feeds.
  await node('picture').locator('button[aria-label="Settings"]').click()
  await settle()
  const styleSocket = page
    .locator('.react-flow__node[data-id="picture"] .react-flow__handle.target[data-handleid^="param"]')
    .first()
  await flowNode('idea').hover()
  const from = await center(outSocket('idea'))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 30, from.y + 30, { steps: 4 })
  const to = await center(styleSocket)
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await settle(150)
  await page.mouse.up()
  await settle()
  check('the same source wired a second way, into a setting', (await wires()) === wiresBefore + 3, {
    after: await wires(),
  })
  check('a setting driven by a wire says so', (await node('picture').getByText('from a wire').count()) >= 1)
  await shot('use-wired')
  await node('picture').locator('button[aria-label="Settings"]').click()

  // 6. Put a result away, and get it back from the step.
  await card('picture').hover()
  await card('picture').locator('button[aria-label="Put away"]').click()
  await settle()
  check('a result card can be put away', (await card('picture').count()) === 0)
  await node('picture').locator('button[aria-label="Show what this made"]').click()
  await settle()
  check('and brought back from its step', (await card('picture').count()) === 1)

  // 7. Drag one input onto another: they become one.
  // Grab on the non-editable data preview inside `right` (in flat Plan view at <1x zoom,
  // `grab.y + 8` lands inside the top `textarea.nodrag`).
  const inputsNow = await inputs().count()
  const grab = await node('right').getByText('mood').boundingBox()
  const onto = await node('left').boundingBox()
  await drag(
    { x: grab.x + grab.width / 2, y: grab.y + grab.height / 2 },
    { x: onto.x + onto.width / 2, y: onto.y + onto.height / 2 },
    20,
  )
  check(
    'an input dragged onto another is added to it',
    (await inputs().count()) === inputsNow - 1 &&
      (await node('right').count()) === 0 &&
      (await node('left').getByText('mood').count()) >= 1,
    { inputs: await inputs().count(), was: inputsNow },
  )

  // 8. An input can be made wider.
  // Grab the right-edge resize control above the vertically centered output socket
  // (in flat Plan view, `height / 2` hits the output wire handle directly).
  const wide = await node('left').boundingBox()
  await drag(
    { x: wide.x + wide.width - 1, y: wide.y + 24 },
    { x: wide.x + wide.width + 160, y: wide.y + 24 },
  )
  const wider = await node('left').boundingBox()
  check('an input can be dragged wider', wider.width > wide.width + 100, {
    from: Math.round(wide.width),
    to: Math.round(wider.width),
  })
  await shot('use-end')
} catch (failure) {
  check('the script ran to the end', false, String(failure).slice(0, 1500))
  await shot('use-failed').catch(() => {})
} finally {
  await browser.close()
}

check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 5))
const failed = checks.filter((entry) => !entry.ok)
console.log(JSON.stringify({ out: OUT, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2))
process.exit(failed.length ? 1 : 0)
