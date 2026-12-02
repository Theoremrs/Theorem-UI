// The inspector-hidden construction journey in a real browser (TR-21): a person
// builds a working pendulum by CONVERSATION (the real composer, a scripted turn),
// by CONTROLS (the dock's rod length) and by DIRECT acts (create, duplicate,
// drag) — with no inspector panel anywhere — and the scene stays visible the
// whole time. Every press below is an ordinary pointer at the box a person sees:
// no handler is called on the person's behalf and no event is dispatched in
// their place, so reaching the control is as much of what passes as what the
// control then does.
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
      objects: root?.dataset.objects,
      bob: root?.dataset.bob,
      length: root?.dataset.length,
      revision: root?.dataset.revision,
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
    document.querySelector('[data-reference="pendulum"]')?.dataset.objects ===
    '2',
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
  built.objects === '2' && built.length === '1.6',
  `${built.objects} objects, rod ${built.length} m`,
)
check(
  'no inspector appeared while it was built',
  built.inspectors === 0 && built.dialogs === 0,
  `inspectors ${built.inspectors}`,
)

// --- the pendulum swings --------------------------------------------------
const bobAt = async () => (await scene()).bob
const rest = await bobAt()
await page.getByRole('button', { name: 'Play', exact: true }).click()
await page.waitForTimeout(1200)
await page.getByRole('button', { name: 'Pause', exact: true }).click()
const swung = await bobAt()
check(
  'the constructed pendulum swings',
  Boolean(rest) && Boolean(swung) && rest !== swung,
  `${rest} -> ${swung}`,
)

// --- CONTROLS: the rod length, from the dock's panel ----------------------
const network = page.getByRole('button', { name: 'Parameters' }).first()
await network.click()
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

// --- DIRECT: create and duplicate, then drag the bob ---------------------
await page.getByRole('button', { name: 'Add a bob', exact: true }).click()
await page.waitForTimeout(700)
const added = await scene()
check(
  'a direct create act adds a bob',
  added.objects === '3',
  `${built.objects} -> ${added.objects} objects`,
)
// The dock had to leave its preferred corner for the Parameters panel and the
// notes around it, and one of the corners it could take is the foot the composer
// floats over. Either way an ordinary press on its Duplicate button is the
// button's: the composer's own box is registered as the overlay it is
// (composer-float.tsx), so the dock keeps clear of it instead of opening under
// it and losing the press.
await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
await page.waitForTimeout(700)
const copied = await scene()
check(
  'a direct duplicate act copies it',
  copied.objects === '4',
  `${added.objects} -> ${copied.objects} objects`,
)

await page.screenshot({ path: join(SHOTS, 'immersive-journey.png') })

// A press on the bob itself: direct manipulation, the same validated path, with
// the browser's own hit-test. The point is checked to be the pendulum's surface
// before the press, so a composer or a panel over the bob would fail this check
// rather than be routed around.
const target = await page.evaluate(() => {
  const root = document.querySelector('[data-reference="pendulum"]')
  const node = document.querySelector('[data-object-id="pendulum/bob/1"]')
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
if (target.at) {
  await page.mouse.move(target.at.x, target.at.y)
  await page.mouse.down()
  await page.mouse.move(target.at.x - 90, target.at.y + 40, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(700)
}
const dragged = await scene()
check(
  'a direct drag moves the bob it grabbed',
  target.reachesScene === true && dragged.bob !== target.bob,
  `${target.bob} -> ${dragged.bob}${
    target.reachesScene ? '' : `, but the press reached ${target.reached}`
  }`,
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
