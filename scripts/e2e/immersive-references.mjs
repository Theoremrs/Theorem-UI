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

const CARD = '[data-composer-float] [data-appearance-part="composer"]'

/** The composer's own card, in CSS pixels. */
const composerBox = () =>
  page.evaluate((selector) => {
    const rect = document.querySelector(selector)?.getBoundingClientRect()
    return (
      rect && {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
    )
  }, CARD)

/**
 * What the composer is made of: the material the appearance store chose, the
 * renderer attached to it, and its paint. Flat is an opaque fill; glass is a
 * transparent surface with a backdrop filter and a lens over it.
 */
const composerMaterial = () =>
  page.evaluate((selector) => {
    const card = document.querySelector(selector)
    if (!card) return null
    const style = getComputedStyle(card)
    return {
      material: card.getAttribute('data-material'),
      liquid: card.getAttribute('data-liquid'),
      backdrop: style.backdropFilter || style.webkitBackdropFilter,
      background: style.backgroundColor,
      lenses: card.querySelectorAll('[data-liquid-canvas]').length,
    }
  }, CARD)

/**
 * Who owns a point of the page: the element the browser hands a press to.
 */
const owner = ({ x, y }) =>
  page.evaluate(
    (point) => {
      const at = document.elementFromPoint(point.x, point.y)
      if (!at) return null
      return {
        tag: at.tagName.toLowerCase(),
        composer: Boolean(at.closest('[data-appearance-part="composer"]')),
        scene: Boolean(
          at.closest(
            '[data-pendulum-surface], [data-descent-surface], [data-trust-surface]',
          ),
        ),
      }
    },
    { x, y },
  )

/**
 * Whether the scene shows through the composer, measured from the picture the
 * page paints: three clips of the composer's own box — as it is, with the card
 * hidden (the scene alone), and with the card forced flat (an opaque fill).
 *
 * `effect` is what the material does to each pixel of an identical card, so the
 * composer's own text and icons cancel out. An opaque surface leaves that effect
 * flat everywhere and following nothing; the glass one takes its contrast from
 * the scene behind it. `tracks` is the correlation between the two, and `reach`
 * how much of the scene's own spread arrives.
 */
async function transmission(clip) {
  const base64 = (one) => one.toString('base64')
  const glass = base64(await page.screenshot({ clip }))
  await page.evaluate((selector) => {
    document.querySelector(selector).style.visibility = 'hidden'
  }, CARD)
  const scene = base64(await page.screenshot({ clip }))
  await page.evaluate((selector) => {
    const card = document.querySelector(selector)
    card.style.visibility = ''
    // The material is put back from what the page had, not assumed.
    card.dataset.liquidMaterial = card.getAttribute('data-material') ?? ''
    card.dataset.material = 'flat'
    card
      .querySelectorAll('[data-liquid-canvas]')
      .forEach((canvas) => (canvas.style.display = 'none'))
  }, CARD)
  await page.waitForTimeout(200)
  const flat = base64(await page.screenshot({ clip }))
  // The composer goes back to what it was: what follows is the scene's, not the
  // measurement's.
  await page.evaluate((selector) => {
    const card = document.querySelector(selector)
    card.dataset.material = card.dataset.liquidMaterial ?? 'glass'
    card
      .querySelectorAll('[data-liquid-canvas]')
      .forEach((canvas) => (canvas.style.display = ''))
  }, CARD)
  await page.waitForTimeout(200)
  return page.evaluate(
    async (data) => {
      const pixels = async (given) => {
        const image = new Image()
        image.src = `data:image/png;base64,${given}`
        await image.decode()
        const canvas = Object.assign(document.createElement('canvas'), {
          width: image.width,
          height: image.height,
        })
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0)
        const { data: rgba } = context.getImageData(
          0,
          0,
          image.width,
          image.height,
        )
        return { rgba, width: image.width, height: image.height }
      }
      const luma = (rgba, at) =>
        0.2126 * rgba[at] + 0.7152 * rgba[at + 1] + 0.0722 * rgba[at + 2]
      const shown = await pixels(data.glass)
      const alone = await pixels(data.scene)
      const opaque = await pixels(data.flat)
      // Inside the card: past its own border and its rounded corners.
      const seen = []
      for (let y = 60; y < shown.height - 60; y++)
        for (let x = 80; x < shown.width - 80; x++) {
          const at = (y * shown.width + x) * 4
          seen.push({
            scene: luma(alone.rgba, at),
            effect: luma(shown.rgba, at) - luma(opaque.rgba, at),
          })
        }
      const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length
      const spread = (values) => {
        const middle = mean(values)
        return Math.sqrt(mean(values.map((one) => (one - middle) ** 2)))
      }
      const scene = seen.map((one) => one.scene)
      const effect = seen.map((one) => one.effect)
      const [sceneMean, effectMean] = [mean(scene), mean(effect)]
      let product = 0
      let along = 0
      let across = 0
      for (let at = 0; at < seen.length; at++) {
        product += (scene[at] - sceneMean) * (effect[at] - effectMean)
        along += (scene[at] - sceneMean) ** 2
        across += (effect[at] - effectMean) ** 2
      }
      return {
        sceneSpread: +spread(scene).toFixed(2),
        effectSpread: +spread(effect).toFixed(2),
        reach: +(spread(effect) / (spread(scene) || 1)).toFixed(2),
        tracks: +(product / Math.sqrt(along * across || 1)).toFixed(3),
      }
    },
    { glass, scene, flat },
  )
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
  notes.filter((note) => !descent.text.includes(note)).join(', ') ||
    'all present',
)
const stepBefore = await page.evaluate(() =>
  document
    .querySelector('[data-object-id="descent/point"]')
    ?.getAttribute('aria-valuetext'),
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
// What the composer is made of, and what the picture behind it does to it: the
// contour lines and the bowl's own gradient run under the writing surface here,
// so this is where the scene's transmission is measurable.
const descentMaterial = await composerMaterial()
const descentBox = await composerBox()
const descentTransmission = await transmission(descentBox)
await page.screenshot({
  path: join(SHOTS, 'reference-gradient-descent-composer.png'),
  clip: descentBox,
})
// A pointer at the scene is the scene's, and a pointer at the composer is the
// composer's: the float covers its own box and nothing else.
const besideComposer = await owner({
  x: descentBox.x + 120,
  y: descentBox.y - 40,
})
const onComposer = await owner({
  x: descentBox.x + descentBox.width / 2,
  y: descentBox.y + descentBox.height / 2,
})
check(
  'a press beside the composer is the scene’s, and one on it is the composer’s',
  besideComposer?.scene === true &&
    besideComposer?.composer === false &&
    onComposer?.composer === true &&
    onComposer?.scene === false,
  `${JSON.stringify(besideComposer)} / ${JSON.stringify(onComposer)}`,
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
const state = () =>
  page.evaluate(() => {
    const data = document.querySelector('[data-reference="pendulum"]')?.dataset
    return {
      bob: data?.bob,
      sample: data?.sample,
      checkpoint: data?.checkpoint,
    }
  })
// The bench's clock is its own: it swings as it is built, and a person stops it
// with one press.
const atFirst = (await state()).bob
await page.waitForTimeout(1200)
await page.getByRole('button', { name: 'Pause', exact: true }).click()
await page.waitForTimeout(300)
const moved = (await state()).bob
check(
  'the bob swings in a Rapier world',
  moved !== atFirst,
  `${atFirst} -> ${moved}`,
)
await page.getByRole('button', { name: 'Checkpoint', exact: true }).click()
await page.waitForTimeout(500)
const kept = await state()
await page.getByRole('button', { name: 'Play', exact: true }).click()
await page.waitForTimeout(900)
await page.getByRole('button', { name: 'Pause', exact: true }).click()
await page.waitForTimeout(300)
const drifted = await state()
await page.getByRole('button', { name: 'Restore', exact: true }).click()
await page.waitForTimeout(600)
const restored = await state()
check(
  'a checkpoint puts the world back where it was',
  Boolean(kept.checkpoint) &&
    drifted.sample !== kept.sample &&
    restored.sample === kept.sample,
  `checkpoint ${String(kept.checkpoint).slice(0, 16)}…, moment ${String(
    kept.sample,
  ).slice(7, 19)} -> ${String(drifted.sample).slice(
    7,
    19,
  )} -> ${String(restored.sample).slice(7, 19)}`,
)
const pendulumMaterial = await composerMaterial()
const pendulumBox = await composerBox()
const pendulumTransmission = await transmission(pendulumBox)
await page.screenshot({
  path: join(SHOTS, 'reference-pendulum-composer.png'),
  clip: pendulumBox,
})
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
const knots = () =>
  page.evaluate(() => document.querySelectorAll('[data-object-id]').length)
const before = await knots()
await page.getByRole('button', { name: 'Add', exact: true }).click()
await page.waitForTimeout(400)
const added = await knots()
check('Add creates a knot', added === before + 1, `${before} -> ${added}`)
await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
await page.waitForTimeout(400)
const copied = await knots()
check('Duplicate copies it', copied === added + 1, `${added} -> ${copied}`)
const toyMaterial = await composerMaterial()
const toyBox = await composerBox()
const toyTransmission = await transmission(toyBox)
await page.screenshot({
  path: join(SHOTS, 'reference-trust-toy-composer.png'),
  clip: toyBox,
})
await page.screenshot({ path: join(SHOTS, 'reference-trust-toy.png') })

// The workspace's composer is the app's glass in every reference scene, and the
// scene shows through it — measured, not assumed. What is under the foot differs
// by scene: the descent's contour lines and bowl gradient, the trust toy's grid,
// and under the pendulum a blank floor (which glass correctly shows as blank).
// The gate is the descent's, where the picture has the most to show.
const materials = [
  ['gradient descent', descentMaterial],
  ['pendulum', pendulumMaterial],
  ['trust toy', toyMaterial],
]
const glassy = (one) =>
  one &&
  (one.material === 'glass' || one.material === 'liquid') &&
  one.liquid === 'live' &&
  /blur\(/.test(one.backdrop) &&
  one.background === 'rgba(0, 0, 0, 0)' &&
  one.lenses > 0
check(
  'every reference scene is written on the app’s glass',
  materials.every(([, one]) => glassy(one)),
  materials
    .map(([name, one]) =>
      one ? `${name}: ${one.material}/${one.liquid}` : `${name}: none`,
    )
    .join(', '),
)
const transmissions = [
  ['gradient descent', descentTransmission],
  ['pendulum', pendulumTransmission],
  ['trust toy', toyTransmission],
]
const measured = (one) =>
  one.sceneSpread === 0
    ? 'blank'
    : `${one.tracks} of the scene's contrast tracked, ${one.reach} of it arriving`
check(
  'the scene shows through the composer',
  descentTransmission.tracks >= 0.5 && descentTransmission.reach >= 0.5,
  transmissions.map(([name, one]) => `${name}: ${measured(one)}`).join('; '),
)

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
await page.screenshot({
  path: join(SHOTS, 'presentation-gradient-descent.png'),
})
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

check(
  'no uncaught error reached the page',
  problems.length === 0,
  problems.join(' | '),
)

await browser.close()
server.stop()

const failed = checks.filter((one) => !one.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) process.exit(1)
