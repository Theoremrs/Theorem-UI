// The inspector-hidden construction journey in a real browser (TR-21): a person
// builds a working pendulum by CONVERSATION (the real composer, a scripted turn),
// by CONTROLS (the bench's own rod length) and by DIRECT acts (another pendulum,
// a drag) — with no inspector panel anywhere — and the scene stays visible the
// whole time. Every press below is an ordinary pointer at the box a person sees:
// no handler is called on the person's behalf and no event is dispatched in their
// place, so reaching the control is as much of what passes as what the control
// then does.
//
//   E2E_UI_PORT=3462 node scripts/e2e/immersive-journey.mjs
//
// The script starts its own dev server of this worktree and stops it again.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startUi } from './serve.mjs'

const PORT = process.env.E2E_UI_PORT ?? '3462'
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

await page.goto(`${server.url}/story/immersive-journey`, {
  waitUntil: 'networkidle',
  timeout: 60_000,
})
await page.waitForSelector('[data-pendulum-surface]', { timeout: 30_000 })
await page.waitForTimeout(900)

const scene = () =>
  page.evaluate(() => {
    const canvas = document.querySelector('[data-pendulum-surface]')
    const root = document.querySelector('[data-reference="pendulum"]')
    const journey = document.querySelector('[data-journey]')
    const box = canvas?.getBoundingClientRect()
    const composer = document
      .querySelector('[data-composer-float] [data-appearance-part="composer"]')
      ?.getBoundingClientRect()
    return {
      width: Math.round(box?.width ?? 0),
      height: Math.round(box?.height ?? 0),
      arms: root?.dataset.arms,
      objects: root?.dataset.objects,
      bob: root?.dataset.bob,
      length: root?.dataset.length,
      revision: root?.dataset.revision,
      sample: root?.dataset.sample,
      playing: root?.dataset.playing,
      checkpoint: root?.dataset.checkpoint,
      composer: composer && {
        x: Math.round(composer.x),
        y: Math.round(composer.y),
      },
      // No inspector: nothing that looks like a panel of properties.
      inspectors: document.querySelectorAll(
        '[data-inspector], [aria-label*="Inspector"], [aria-label*="Properties"]',
      ).length,
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      transcript: journey ? document.body.innerText : '',
      canvasConnected: Boolean(canvas?.isConnected),
    }
  })

/**
 * Every control the bench keeps reachable, and what the browser's own hit test
 * finds at the middle of each: a control a person can see but not press is the
 * defect the composer float had, so the check is where the press lands.
 */
const reachable = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-controls] button')].map((button) => {
      const box = button.getBoundingClientRect()
      const at = document.elementFromPoint(
        Math.round(box.x + box.width / 2),
        Math.round(box.y + box.height / 2),
      )
      return {
        name: button.textContent,
        box: { x: Math.round(box.x), y: Math.round(box.y) },
        reaches: Boolean(at && (at === button || button.contains(at))),
        at: at
          ? `${at.tagName.toLowerCase()} ${String(at.className).slice(0, 40)}`
          : 'nothing',
      }
    }),
  )

const start = await scene()
check(
  'the bench starts empty, full-bleed, with the composer over its foot',
  start.objects === '0' &&
    start.width === 1280 &&
    start.height === 900 &&
    Boolean(start.composer) &&
    start.composer.y > 700,
  `${start.objects} objects, ${start.width}x${start.height}, composer ${JSON.stringify(start.composer)}`,
)
check(
  'there is no inspector panel',
  start.inspectors === 0 && start.dialogs === 0,
  `inspectors ${start.inspectors}, dialogs ${start.dialogs}`,
)

// --- CONVERSATION: the real composer, a scripted turn ---------------------
const editor = page.locator('.aui-composer-input').first()
const bobAt = async () => (await scene()).bob
await editor.click()
await page.keyboard.type('Build a pendulum 1.6 m long, please')
await page.keyboard.press('Enter')
// The scene is still drawn while the question is asked and answered.
const during = await scene()
check(
  'the scene stays visible while the question is asked',
  during.canvasConnected && during.width === 1280 && Boolean(during.composer),
  `${during.width}x${during.height}`,
)

await page.waitForFunction(
  () =>
    document.querySelector('[data-reference="pendulum"]')?.dataset.arms === '1',
  { timeout: 30_000 },
)
await page.waitForTimeout(900)
const built = await scene()
check(
  'the question reached the conversation',
  /pendulum/i.test(built.transcript) &&
    /Build a pendulum/i.test(built.transcript),
  built.transcript.split('\n').filter(Boolean).slice(0, 3).join(' | '),
)
check(
  'the agent built the pendulum through the construction acts',
  built.arms === '1' && built.length === '1.6',
  `${built.objects} objects, ${built.arms} arm(s), rod ${built.length} m`,
)
check(
  'no inspector appeared while it was built',
  built.inspectors === 0 && built.dialogs === 0,
  `inspectors ${built.inspectors}`,
)

// --- the pendulum swings, and Pause holds it ------------------------------
// Its clock is its own: the scene runs as it is built, so a person looking at a
// number can stop it. Both are ordinary presses.
const rest = await bobAt()
await page.waitForTimeout(900)
const swung = await bobAt()
check(
  'the constructed pendulum swings',
  Boolean(rest) && Boolean(swung) && rest !== swung,
  `${rest} -> ${swung}`,
)
await page.getByRole('button', { name: 'Pause', exact: true }).click()
await page.waitForTimeout(500)
const held = await scene()
await page.waitForTimeout(600)
const still = await scene()
check(
  'Pause holds it still, and says so',
  held.playing === 'no' && still.bob === held.bob,
  `playing ${held.playing}, ${held.bob} -> ${still.bob}`,
)

// --- the controls are where a person's pointer reaches them ---------------
// The composer floats over the same foot of the column (z-31); it takes presses
// over its own card only, and tells the frame where that is, so nothing the
// person can see is under it.
const controls = await reachable()
check(
  'every control the bench shows is a press away',
  controls.length > 0 && controls.every((one) => one.reaches),
  controls
    .map((one) => `${one.name}: ${one.reaches ? 'reachable' : one.at}`)
    .join(', '),
)

// --- CONTROLS: the rod length, from the bench's own panel -----------------
await page.getByRole('button', { name: 'Rod length', exact: true }).click()
await page.waitForTimeout(300)
const slider = page.locator('[data-slot="dock-panel"] [role="slider"]').first()
await slider.focus()
for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowRight')
await page.waitForTimeout(600)
const controlled = await scene()
check(
  'the controls change the rod, as a construction edit',
  controlled.length !== built.length && controlled.revision !== built.revision,
  `rod ${built.length} -> ${controlled.length}, revision ${built.revision} -> ${controlled.revision}`,
)

// The rod panel is a sheet over the picture and it opens over the row below it,
// so it is closed the way it was opened before another control is reached for.
await page.getByRole('button', { name: 'Rod length', exact: true }).click()
await page.waitForTimeout(300)

// --- DIRECT: another pendulum, then drag its bob -------------------------
// Exactly the control, not the spare arm a hand drags onto the support: that one
// carries the same two words in its label.
await page
  .getByRole('button', { name: 'Another pendulum', exact: true })
  .click()
await page.waitForTimeout(900)
const added = await scene()
check(
  'a direct create act hangs another pendulum',
  added.arms === '2' && Number(added.objects) > Number(controlled.objects),
  `${controlled.arms} -> ${added.arms} arm(s), ${controlled.objects} -> ${added.objects} objects`,
)

await page.screenshot({ path: join(SHOTS, 'immersive-journey.png') })

// A press on the bob itself: direct manipulation, the same validated path, with
// the browser's own hit-test. The picture is stopped first — a hand takes hold of
// what it can see, and a bob swinging past is not a place to press — and the
// point is checked to be the pendulum's surface before the press, so a composer
// or a panel over the bob would fail this check rather than be routed around.
const target = await page.evaluate(() => {
  const root = document.querySelector('[data-reference="pendulum"]')
  const node = document.querySelector('[data-object-id="pendulum/bob"]')
  const canvas = document.querySelector('[data-pendulum-surface]')
  const box = node?.getBoundingClientRect()
  if (!box) return { bob: root?.dataset.bob }
  const at = {
    x: Math.round(box.x + box.width / 2),
    y: Math.round(box.y + box.height / 2),
  }
  const reached = document.elementFromPoint(at.x, at.y)
  return {
    bob: root?.dataset.bob,
    at,
    reachesScene: reached === canvas,
    reached: reached
      ? `${reached.tagName.toLowerCase()} ${String(reached.className)}`
      : 'nothing',
  }
})
// The bob is still swinging: the press follows it from where the last look found
// it, with nothing between the look and the press.
await page.mouse.move(target.at.x, target.at.y)
await page.mouse.down()
const tookHold = await page.evaluate(
  () =>
    document.querySelector('[data-reference="pendulum"]')?.dataset.phase ?? '',
)
await page.mouse.move(target.at.x - 90, target.at.y + 40, { steps: 8 })
await page.waitForTimeout(200)
await page.mouse.up()
await page.waitForTimeout(700)
const dragged = await scene()
check(
  'a direct drag moves the bob it grabbed',
  target.reachesScene === true &&
    (tookHold === 'held' || tookHold === 'constrained') &&
    dragged.bob !== target.bob,
  `${target.bob} -> ${dragged.bob}, press took it (${tookHold})${
    target.reachesScene ? '' : `, but the press reached ${target.reached}`
  }`,
)

// --- the composer still takes its own input ------------------------------
// The float sits over the bench and the bench keeps its presses: the same
// column, two surfaces, each with the input that is its own.
const before = (await scene()).transcript
await editor.click()
await page.keyboard.type('How long does it take to swing?')
await page.keyboard.press('Enter')
await page.waitForFunction(
  (was) => document.body.innerText.length > was,
  before.length,
  { timeout: 30_000 },
)
await page.waitForTimeout(600)
const after = await scene()
check(
  'the composer still takes its own input, and the scene stays',
  /How long does it take to swing\?/i.test(after.transcript) &&
    after.canvasConnected &&
    after.composer !== undefined,
  `${after.transcript.length} characters, scene ${after.canvasConnected ? 'still drawn' : 'gone'}`,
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
