#!/usr/bin/env node
// Drives the real app against a real server in headless Chromium: a new canvas, four
// pictures in one input, that input wired to a model step, and what happens to the
// pictures afterwards (adding one is not saving it).
//
//   node test/acceptance/canvas-live.mjs [outDir]
//   CANVAS_UI_URL=http://127.0.0.1:3111 (default), a dev server pointed at the server
//
// Running a model step is tried only as far as the server allows: without a model key
// the check is that the canvas says so in plain words. Exits 1 when any check fails.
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
/** Every upload the page makes, with what it said about saving. */
const uploads = []
page.on('request', (request) => {
  const url = new URL(request.url())
  if (url.pathname.endsWith('/assets/upload'))
    uploads.push(url.searchParams.get('library'))
})

/** How a step says it is missing a picture. */
const ASKS = /needs (an? )?(image|picture)|(add|upload) an? (image|picture)/i
const settle = (ms = 400) => page.waitForTimeout(ms)
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
const inputs = () => page.locator('[data-slot="patch-node"][data-face="input"]')
const steps = () => page.locator('[data-slot="patch-node"]:not([data-face="input"])')
const saved = () =>
  page.evaluate(async () => {
    const answer = await fetch('/api/media/v1/assets')
    const body = await answer.json()
    return (body.assets ?? body.items ?? body).length
  })
const everything = () =>
  page.evaluate(async () => {
    const answer = await fetch('/api/media/v1/assets?scope=all')
    const body = await answer.json()
    return (body.assets ?? body.items ?? body).length
  })

try {
  // An address from before the change does not open an old canvas.
  await page.goto(`${BASE}/spaces?program=left-over`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  })
  await page.getByRole('button', { name: /^New canvas$/ }).first().waitFor({ timeout: 60_000 })
  await settle(1500)
  check(
    'an old canvas address lands on the start screen',
    (await page.locator('[data-slot="patch-node"]').count()) === 0 && pageErrors.length === 0,
    pageErrors[0],
  )
  await shot('live-01-start')

  const savedBefore = await saved()
  const allBefore = await everything()

  await page.getByRole('button', { name: /^New canvas$/ }).first().click()
  await page.waitForURL(/[?&]patch=/, { timeout: 30_000 })
  // The canvas is ready when it is drawn and says how to start.
  await page.locator('[data-slot="patch-surface"] .react-flow__pane').waitFor({ timeout: 60_000 })
  await page.getByText(/Double-click to add a block/i).waitFor({ timeout: 60_000 })
  await settle(1500)

  // MG-P1-04: Canvas opens flat in Plan view by default; double-click empty canvas opens
  // the capability creation palette instead of spawning a stray empty input node.
  check(
    'canvas opens in flat Plan view by default',
    (await page.locator('[data-world="tilted"]').count()) === 0,
  )
  await page.mouse.dblclick(520, 220)
  await settle()
  const palette = page.locator('[data-slot="patch-palette"]')
  check(
    'double-click opens creation palette without spawning a stray input',
    (await palette.isVisible()) && (await inputs().count()) === 0,
  )
  await palette.locator('[role="option"]', { hasText: 'Add media or text' }).first().click()
  await settle()
  check('picking "Add media or text" creates an input', (await inputs().count()) === 1)
  // Stored files are kept by content, so each run brings pictures no run has brought.
  const shade = () => Math.floor(Math.random() * 256)
  const pictures = Array.from({ length: 4 }, () => [shade(), shade(), shade()]).map(([r, g, b], index) => ({
    name: `picture-${index + 1}.png`,
    mimeType: 'image/png',
    buffer: png(r, g, b),
  }))
  await inputs().first().locator('input[type="file"]').setInputFiles(pictures)
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-slot="patch-node"][data-face="input"] img').length >= 4,
    undefined,
    { timeout: 30_000 },
  )
  await settle(800)
  check('four pictures sit in the one input', (await inputs().first().locator('img').count()) === 4)
  check(
    'adding pictures did not ask to save them',
    uploads.length === 4 && uploads.every((flag) => flag === 'false'),
    uploads,
  )
  check('nothing was saved by adding', (await saved()) === savedBefore, {
    before: savedBefore,
    after: await saved(),
  })
  check('the pictures are held all the same', (await everything()) === allBefore + 4, {
    before: allBefore,
    after: await everything(),
  })
  await shot('live-02-four-pictures')

  // From the input, add the step that changes an image.
  await inputs().first().hover()
  await inputs().first().getByRole('button', { name: 'Do something with this' }).click()
  await settle()
  await shot('live-03-node-list')
  const firstView = await page.locator('[data-slot="patch-palette"] [role="option"]').allTextContents()
  const hasImageOps =
    firstView.some((text) => /Change an image/i.test(text)) &&
    firstView.some((text) => /Compare/i.test(text))
  check(
    'the contextual creation palette opens with image operations',
    firstView.length > 0 && hasImageOps,
    firstView.slice(0, 12),
  )
  await page.locator('[data-slot="patch-palette"] input').first().fill('change an image')
  await settle()
  await page.locator('[data-slot="patch-palette"] [role="option"]').filter({ hasText: 'Change an image' }).first().click()
  await settle(1500)
  check('the step is on the canvas', (await steps().count()) === 1)
  const wires = await page.locator('.react-flow__edge:not([data-id^="made~"])').count()
  check('the input is wired to it', wires >= 1, wires)
  await shot('live-04-wired')
  const stepText = await steps().first().innerText()
  check('the step does not ask for a picture it already has', !ASKS.test(stepText), stepText)

  // What is drawn is also what the server holds: open the same canvas afresh.
  await settle(1500)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-slot="patch-node"]', { timeout: 30_000 }).catch(() => {})
  await settle(2500)
  check(
    'the canvas is the same after opening it again',
    (await inputs().count()) === 1 &&
      (await steps().count()) === 1 &&
      (await inputs().first().locator('img').count()) === 4 &&
      (await page.locator('.react-flow__edge:not([data-id^="made~"])').count()) === wires,
    {
      inputs: await inputs().count(),
      steps: await steps().count(),
      pictures: await inputs().first().locator('img').count(),
    },
  )
  await shot('live-04b-reopened')

  // Run it. With no model key the server cannot make anything; it should say so plainly.
  const run = steps().first().getByRole('button', { name: /^Run$/ })
  if (await run.count()) {
    await run.click()
    await settle(6000)
    const after = await steps().first().innerText()
    await shot('live-05-after-run')
    check('running does not ask for a picture', !ASKS.test(after), after)
    check('Run says what happened', after !== stepText, after)
    // With a description it has all it needs. Check /api/media/v1/models first so we
    // assert the exact outcome strictly: configured models MUST approve inline and produce
    // a real loaded image; unconfigured servers MUST explain the missing model key.
    const defaultModelConfigured = await page.evaluate(async () => {
      const response = await fetch('/api/media/v1/models')
      if (!response.ok) return false
      const body = await response.json()
      const defaultId = body.defaultEditModelId ?? body.defaultGenerateModelId
      const entry = (body.models ?? []).find((m) => m.modelId === defaultId)
      return Boolean(entry?.configured)
    })
    await steps().first().getByPlaceholder('What to change').fill('make it night time')
    await page.keyboard.press('Tab')
    await settle(800)
    await steps().first().getByRole('button', { name: /^(Run|Another|Update)$/ }).first().click()

    if (defaultModelConfigured) {
      const approval = page.locator('[data-slot="node-program-approval"]')
      const resultImg = page.locator('[data-slot="result-node"] img').first()
      // Wait for inline approval quote (or auto-adopted result if already granted).
      await Promise.race([
        approval.waitFor({ timeout: 30_000 }).catch(() => {}),
        resultImg.waitFor({ timeout: 30_000 }).catch(() => {}),
      ])
      const sawApproval = await approval.isVisible()
      if (sawApproval) {
        await approval.getByRole('button', { name: /Approve and run/i }).click()
      }
      const produced = await resultImg
        .waitFor({ timeout: 120_000 })
        .then(() => true)
        .catch(() => false)
      await settle(1000)
      const ended = await steps().first().innerText()
      const loadedCount = await page
        .locator('[data-slot="result-node"] img')
        .evaluateAll((imgs) => imgs.filter((img) => img.complete && img.naturalWidth > 0).length)
      await shot('live-05b-after-described-run')
      check(
        'configured Run never leaks operation_not_running or external-approval refusal',
        !ended.includes('operation_not_running') && !/approve it there/i.test(ended),
        { ended },
      )
      check(
        'configured Run approves inline on canvas and produces a loaded image',
        produced && loadedCount > 0,
        { sawApproval, produced, loadedCount, ended },
      )
    } else {
      const over = await steps()
        .first()
        .getByRole('button', { name: /^(Run|Another|Update)$/ })
        .first()
        .waitFor({ timeout: 120_000 })
        .then(() => true)
        .catch(() => false)
      await settle(1500)
      const ended = await steps().first().innerText()
      await shot('live-05b-after-described-run')
      check(
        'unconfigured Run never leaks operation_not_running or external-approval refusal',
        !ended.includes('operation_not_running') && !/approve it there/i.test(ended),
        { ended },
      )
      check(
        'unconfigured server reports missing model key explicitly',
        over && /No model key is set up/i.test(ended),
        { over, ended },
      )
    }
  } else check('the step offers Run', false, stepText)

  // Saving is a thing a person does.
  const save = page.getByRole('button', { name: 'Save to your library' })
  await inputs().first().locator('img').first().hover()
  await settle()
  check('a picture offers saving', (await save.count()) > 0, await save.count())
  if (await save.count()) {
    await save.first().click({ force: true })
    await settle(1200)
    check('saving one picture saves one', (await saved()) === savedBefore + 1, await saved())
    await shot('live-06-saved-one')
    // Opened again, the canvas still knows which picture was saved.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-slot="patch-node"]', { timeout: 30_000 }).catch(() => {})
    await settle(3000)
    const marked = await page.getByRole('button', { name: 'Take out of your library' }).count()
    check('the saved picture still shows as saved after opening again', marked === 1, marked)
  }

  // The setting for people who want everything kept.
  await page.goto(`${BASE}/settings/canvas`, { waitUntil: 'domcontentloaded' })
  const toggle = page.getByRole('switch').first()
  await toggle.waitFor({ timeout: 30_000 })
  await settle(800)
  check('the setting starts off', (await toggle.getAttribute('aria-checked')) === 'false')
  await shot('live-07-setting')
  await toggle.click()
  await settle()
  check('the setting turns on', (await toggle.getAttribute('aria-checked')) === 'true')
  await toggle.click()
  await settle()
  check('and off again', (await toggle.getAttribute('aria-checked')) === 'false')

  check('no page errors', pageErrors.length === 0, pageErrors)
} catch (error) {
  check('the run finished', false, String(error).slice(0, 600))
  await shot('live-failed').catch(() => {})
} finally {
  await browser.close()
}

for (const entry of checks)
  console.log(
    `${entry.ok ? 'ok  ' : 'FAIL'} ${entry.name}${entry.detail === undefined ? '' : `\n     ${JSON.stringify(entry.detail)}`}`,
  )
const failed = checks.filter((entry) => !entry.ok).length
console.log(`${checks.length - failed}/${checks.length}`)
process.exit(failed ? 1 : 0)
