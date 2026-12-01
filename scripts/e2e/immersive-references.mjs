// The three reference constructions in a real browser (TR-20, the visual bar):
// each owns the whole screen, the dock floats over it, the real glass composer
// floats over the foot, and the scene is manipulable and announced. Screenshots
// are the receipt; the checks are what a picture cannot prove.
//
//   E2E_UI_PORT=3461 node scripts/e2e/immersive-references.mjs
//
// The script starts its own dev server of this worktree and stops it again.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startUi } from './serve.mjs'

const PORT = process.env.E2E_UI_PORT ?? '3461'
const CHROME =
  process.env.CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SHOTS = join(process.cwd(), 'docs/plans/evidence/immersive-1.0')
mkdirSync(SHOTS, { recursive: true })

const checks = []
const check = (name, ok, detail) => {
  checks.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

const server = await startUi(PORT)
const browser = await chromium.launch({ executablePath: CHROME })
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
})
const problems = []
page.on('pageerror', (error) => problems.push(String(error)))

/** Opens one story and waits for its scene to draw. */
async function open(story, surface) {
  await page.goto(`${server.url}/story/${story}`, {
    waitUntil: 'networkidle',
    timeout: 60_000,
  })
  await page.waitForSelector(surface, { timeout: 30_000 })
  await page.waitForTimeout(900)
}

/** What every reference scene must be: the screen, with the composer over it. */
async function frame(surface) {
  return page.evaluate((selector) => {
    const canvas = document.querySelector(selector)
    const box = canvas?.getBoundingClientRect()
    const composer = document
      .querySelector('[data-composer-float] [data-appearance-part="composer"]')
      ?.getBoundingClientRect()
    return {
      width: Math.round(box?.width ?? 0),
      height: Math.round(box?.height ?? 0),
      composer: composer && {
        x: Math.round(composer.x),
        y: Math.round(composer.y),
        width: Math.round(composer.width),
      },
      cards: document.querySelectorAll('[data-slot="card"]').length,
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      text: document.body.innerText,
    }
  }, surface)
}

// --- the gradient descent -------------------------------------------------
await open('reference-gradient-descent', '[data-descent-surface]')
const descent = await frame('[data-descent-surface]')
check(
  'the loss landscape fills the screen',
  descent.width === 1280 && descent.height === 900,
  `${descent.width}x${descent.height}`,
)
check(
  'the real composer floats over its foot',
  Boolean(descent.composer) && descent.composer.y > 700,
  JSON.stringify(descent.composer),
)
check(
  'no card and no dialog: the scene is the page',
  descent.cards === 0 && descent.dialogs === 0,
  `cards ${descent.cards}, dialogs ${descent.dialogs}`,
)
const notes = ['Start', 'Steep axis', 'Flat axis', 'The minimum', 'Step ']
check(
  'every semantic place has its note',
  notes.every((note) => descent.text.includes(note)),
  notes.filter((note) => !descent.text.includes(note)).join(', ') || 'all present',
)
const stepBefore = await page.evaluate(
  () => document.querySelector('[data-object-id="descent/point"]')?.getAttribute('aria-valuetext'),
)
await page.getByRole('button', { name: 'Play', exact: true }).click()
await page.waitForTimeout(1600)
await page.getByRole('button', { name: 'Pause', exact: true }).click()
const stepAfter = await page.evaluate(() => ({
  value: document
    .querySelector('[data-object-id="descent/point"]')
    ?.getAttribute('aria-valuetext'),
  step: [...document.querySelectorAll('body *')]
    .map((node) => node.textContent ?? '')
    .find((text) => /^Step \d+/.test(text)),
  live: document.querySelector('[data-reference-live]')?.textContent,
}))
check(
  'Play runs the descent: the iterate moves and the run says so',
  stepAfter.value !== stepBefore && Boolean(stepAfter.live),
  `${stepBefore} -> ${stepAfter.value}; live "${stepAfter.live}"`,
)
await page.screenshot({ path: join(SHOTS, 'reference-gradient-descent.png') })

// --- the pendulum ---------------------------------------------------------
await open('reference-pendulum', '[data-pendulum-surface]')
const pendulum = await frame('[data-pendulum-surface]')
check(
  'the pendulum scene fills the screen',
  pendulum.width === 1280 && pendulum.height === 900,
  `${pendulum.width}x${pendulum.height}`,
)
check(
  'its composer floats over the foot',
  Boolean(pendulum.composer) && pendulum.composer.y > 700,
  JSON.stringify(pendulum.composer),
)
const swung = async () => page.evaluate(() => document.querySelector('[data-reference="pendulum"]')?.dataset.bob)
const atRest = await swung()
await page.getByRole('button', { name: 'Play', exact: true }).click()
await page.waitForTimeout(1200)
await page.getByRole('button', { name: 'Pause', exact: true }).click()
const moved = await swung()
check('the bob swings in a Rapier world', moved !== atRest, `${atRest} -> ${moved}`)
await page.getByRole('button', { name: 'Checkpoint', exact: true }).click()
await page.waitForTimeout(600)
const checkpoint = await page.evaluate(
  () => document.querySelector('[data-reference="pendulum"]')?.dataset.checkpoint,
)
await page.getByRole('button', { name: 'Play', exact: true }).click()
await page.waitForTimeout(700)
await page.getByRole('button', { name: 'Pause', exact: true }).click()
const drifted = await swung()
await page.getByRole('button', { name: 'Restore', exact: true }).click()
await page.waitForTimeout(600)
const restored = await page.evaluate(() => ({
  sample: document.querySelector('[data-reference="pendulum"]')?.dataset.sample,
  bob: document.querySelector('[data-reference="pendulum"]')?.dataset.bob,
}))
check(
  'a checkpoint puts the world back where it was',
  Boolean(checkpoint) && drifted !== moved && restored.bob === moved,
  `checkpoint ${String(checkpoint).slice(0, 16)}…, bob back to ${restored.bob}`,
)
await page.screenshot({ path: join(SHOTS, 'reference-pendulum.png') })

// --- the trust toy --------------------------------------------------------
await open('reference-trust-toy', '[data-trust-surface]')
const toy = await frame('[data-trust-surface]')
check(
  'the network fills the screen',
  toy.width === 1280 && toy.height === 900,
  `${toy.width}x${toy.height}`,
)
check(
  'its composer floats over the foot',
  Boolean(toy.composer) && toy.composer.y > 700,
  JSON.stringify(toy.composer),
)
const knots = () => page.evaluate(() => document.querySelectorAll('[data-object-id]').length)
const before = await knots()
await page.getByRole('button', { name: 'Add', exact: true }).click()
await page.waitForTimeout(400)
const added = await knots()
check('Add creates a knot', added === before + 1, `${before} -> ${added}`)
await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
await page.waitForTimeout(400)
const copied = await knots()
check('Duplicate copies it', copied === added + 1, `${added} -> ${copied}`)
await page.screenshot({ path: join(SHOTS, 'reference-trust-toy.png') })

// --- the exemplar, re-shot on its corrected axes --------------------------
await page.goto(`${server.url}/story/presentation-gradient-descent`, {
  waitUntil: 'networkidle',
  timeout: 60_000,
})
await page.getByRole('button', { name: 'Open panel' }).first().click()
// The exemplar is an App document: it draws inside the frame the host gives it.
const exemplarFrame = page.frameLocator('iframe').first()
await exemplarFrame.locator('[data-slot="stage"]').waitFor({ timeout: 45_000 })
await page.waitForTimeout(2000)
await page.screenshot({ path: join(SHOTS, 'presentation-gradient-descent.png') })
const drawn = await exemplarFrame
  .locator('canvas')
  .first()
  .evaluate((canvas) => ({ width: canvas.width, height: canvas.height }))
  .catch(() => null)
check(
  'the exemplar still draws, on its corrected axes',
  Boolean(drawn && drawn.width > 100),
  JSON.stringify(drawn),
)

check('no uncaught error reached the page', problems.length === 0, problems.join(' | '))

await browser.close()
server.stop()

const failed = checks.filter((one) => !one.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) process.exit(1)
