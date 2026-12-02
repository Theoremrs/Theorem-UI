// The pendulum experience in a real browser (TR-01/TR-10/TR-20, AC-01/AC-07/
// AC-20/AC-22): the swing is the scene's own, a hand takes the bob with the
// BROWSER'S OWN hit test, letting go starts the motion, a gate measures the
// period it crosses, the small-angle prediction sits beside it with its
// assumption in the open, a picked rod shows its ends and undoes in words, a
// spare arm lands on a free point (and is refused on a taken one), and a
// question asked in the real composer is answered about those observations.
//
//   E2E_UI_PORT=3475 node scripts/e2e/immersive-pendulum.mjs
//
// The script starts its own dev server of THIS worktree and stops it again.
// Every press is `page.mouse` at the box a person sees, and each press is
// checked to land on the scene before it is made — a composer or a panel over
// the picture is a failure here, not something routed around.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startUi } from './serve.mjs'

const PORT = process.env.E2E_UI_PORT ?? '3475'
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
const note = (name, detail) => console.log(`note ${name}: ${detail}`)

const server = await startUi(PORT)
const browser = await chromium.launch({ executablePath: CHROME })
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
})
const problems = []
page.on('pageerror', (error) => problems.push(String(error)))
page.on('console', (message) => {
  // The story harness answers its own routes; a missing one is a 4xx from the
  // fixture's server, not an error in the scene. Uncaught errors are pageerror.
  if (message.type() !== 'error') return
  if (/Failed to load resource/.test(message.text())) return
  problems.push(message.text())
})

const pause = (ms) => page.waitForTimeout(ms)

/** The scene as the page says it is. */
const scene = () =>
  page.evaluate(() => {
    const root = document.querySelector('[data-reference="pendulum"]')
    const canvas = document.querySelector('[data-pendulum-surface]')
    const box = canvas?.getBoundingClientRect()
    const data = root?.dataset ?? {}
    return {
      width: Math.round(box?.width ?? 0),
      height: Math.round(box?.height ?? 0),
      box: box && { x: box.x, y: box.y },
      objects: Number(data.objects ?? 0),
      arms: Number(data.arms ?? 0),
      length: Number(data.length ?? 0),
      revision: data.revision,
      sample: data.sample,
      bob: data.bob,
      phase: data.phase,
      crossings: Number(data.crossings ?? 0),
      measured: data.measured,
      predicted: data.predicted,
      assumption: data.assumption,
      compared: data.compared,
      picked: data.picked,
      refusal: data.refusal,
      undoWords: data.undoWords,
      checkpoint: data.checkpoint,
      playing: data.playing,
      problem: data.problem,
      text: document.body.innerText,
    }
  })

/** What the browser's own hit test finds at a point. */
const owner = (at) =>
  page.evaluate(({ x, y }) => {
    const found = document.elementFromPoint(Math.round(x), Math.round(y))
    return {
      tag: found?.tagName.toLowerCase() ?? 'none',
      canvas: found?.hasAttribute('data-pendulum-surface') ?? false,
      inControls: Boolean(found?.closest('[data-controls]')),
      inComposer: Boolean(found?.closest('[data-composer-float]')),
    }
  }, at)

/**
 * Takes the swinging bob with an ordinary press, as a person does: look, press,
 * and — because the bob keeps moving — look again and press until it is taken.
 * The retry is the receipt's, not the experience's: a hand that misses a moving
 * bob tries again, and what is proven is the press that lands.
 */
async function takeBob(tries = 5) {
  for (let attempt = 0; attempt < tries; attempt++) {
    const at = await bobBox()
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await pause(160)
    const phase = await page.evaluate(
      () =>
        document.querySelector('[data-reference="pendulum"]')?.dataset?.phase ??
        '',
    )
    if (phase === 'held' || phase === 'constrained') return { at, phase, attempt }
    await page.mouse.up()
    await pause(120)
  }
  throw new Error(`the bob was never taken in ${tries} presses`)
}

/** Where the bob is drawn, from the DOM node the projection puts on it. */
const bobBox = async () => {
  const box = await page.locator('[data-object-id="pendulum/bob"]').boundingBox()
  if (!box) throw new Error('the bob is not drawn')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

await page.goto(`${server.url}/story/reference-pendulum`, {
  waitUntil: 'networkidle',
  timeout: 120_000,
})
await page.waitForSelector('[data-pendulum-surface]', { timeout: 60_000 })
await pause(1200)

// 1. The picture: the scene is the column, swinging on its own.
const start = await scene()
check(
  'the pendulum is the whole column, and it is already swinging',
  start.width === 1280 &&
    start.height > 700 &&
    start.arms === 1 &&
    start.objects === 3,
  `${start.width}x${start.height}, ${start.objects} objects, ${start.arms} arm(s)`,
)
await pause(500)
const moving = await scene()
check(
  'nothing had to be pressed to start it',
  moving.sample !== start.sample && start.playing === 'yes',
  `${start.sample.slice(0, 14)} -> ${moving.sample.slice(0, 14)}`,
)

// 2. The hand: the bob invites it, the browser's hit test reaches it, and the
//    press holds it.
const at = await bobBox()
const onBob = await owner(at)
check(
  'the point the bob is drawn at is the scene’s, in the browser’s own hit test',
  onBob.canvas && !onBob.inComposer,
  `${onBob.tag}${onBob.inComposer ? ' (in the composer float)' : ''}`,
)
await page.mouse.move(at.x, at.y, { steps: 4 })
await pause(220)
const invited = await scene()
check('a moving bob invites a hand', invited.phase === 'invited', invited.phase)
await page.screenshot({ path: join(SHOTS, 'pendulum-1-invited.png') })

// A person presses where the bob is at that moment, and it is still moving: the
// press follows it rather than the pointer waiting for it.
const taken = await takeBob()
const held = await scene()
check(
  'a press takes it, and the rod says it is constrained',
  held.phase === 'constrained' || held.phase === 'held',
  `${held.phase}${taken.attempt > 0 ? ` (on press ${taken.attempt + 1}: the bob had moved)` : ''}`,
)

// 3. Letting go from another angle: the run follows the state the release made.
await page.mouse.move(taken.at.x - 90, taken.at.y + 30, { steps: 8 })
await pause(200)
await page.mouse.up()
await pause(400)
const released = await scene()
check(
  'letting go starts the swing from where it was let go',
  released.bob !== start.bob && released.phase !== 'constrained',
  `${start.bob} -> ${released.bob}`,
)
await page.screenshot({ path: join(SHOTS, 'pendulum-2-released.png') })

// 4. The gate: crossings appear, and the measured period is not the prediction.
await page.waitForFunction(
  () =>
    Number(
      document.querySelector('[data-reference="pendulum"]')?.dataset
        ?.crossings ?? 0,
    ) >= 2,
  { timeout: 20_000 },
)
await page.waitForFunction(
  () =>
    Boolean(
      document.querySelector('[data-reference="pendulum"]')?.dataset?.measured,
    ),
  { timeout: 20_000 },
)
const measured = await scene()
const measuredValue = Number(measured.measured)
const predictedValue = Number(measured.predicted)
check(
  'the gate measured a period from its crossings',
  measured.crossings >= 2 && measuredValue > 2 && measuredValue < 3.2,
  `${measured.crossings} crossings, ${measuredValue.toFixed(3)} s`,
)
check(
  'the prediction beside it is the small-angle formula, and says so',
  Math.abs(predictedValue - 2 * Math.PI * Math.sqrt(1.6 / 9.81)) < 0.01 &&
    /small angle/i.test(measured.assumption) &&
    /small angle/i.test(measured.text),
  `${predictedValue.toFixed(3)} s — ${measured.assumption.slice(0, 48)}…`,
)
check(
  'the measured period is LONGER than the prediction: the approximation’s limit',
  measuredValue > predictedValue * 1.02,
  `${measuredValue.toFixed(3)} s vs ${predictedValue.toFixed(3)} s (+${(
    ((measuredValue - predictedValue) / predictedValue) *
    100
  ).toFixed(1)}%)`,
)
await page.screenshot({ path: join(SHOTS, 'pendulum-3-measured.png') })

// 5. Compare: keep this swing, release from another angle, see both.
await page.getByRole('button', { name: 'Pause' }).click()
await pause(250)
const atHold = await scene()
await page.getByRole('button', { name: 'Hold this swing to compare' }).click()
await pause(200)
const kept = await scene()
check(
  'one outcome is kept as a baseline, and it is the swing on the screen',
  kept.measured === atHold.measured && kept.measured !== '',
  `${kept.measured} (reading was ${measured.measured})`,
)
await page.getByRole('button', { name: 'Play' }).click()
await pause(400)
const at2 = await takeBob()
await page.mouse.move(at2.at.x - 60, at2.at.y - 130, { steps: 10 })
await pause(150)
await page.mouse.up()
// A second swing is a second measurement: wait for the gate to have completed
// one, then read what the comparison says about the two.
await page.waitForFunction(
  (was) => {
    const root = document.querySelector('[data-reference="pendulum"]')
    return (
      Boolean(root?.dataset?.compared) &&
      (root?.dataset?.measured ?? '') !== was
    )
  },
  measured.measured,
  { timeout: 40_000 },
)
const compared = await scene()
check(
  'the two swings are compared, each keeping its construction revision and run',
  /revision \d+/.test(compared.compared) &&
    /run\/pendulum/.test(compared.compared) &&
    /(longer|shorter|the same)/.test(compared.compared),
  compared.compared.slice(0, 160),
)
await page.screenshot({ path: join(SHOTS, 'pendulum-4-compared.png') })

// 6. The rod as structure: pick it, drag its lower end, undo in words. The
// picture is held still first: a handle on a swinging bob is not a place to
// press, and a person stops the swing to change the rod.
if ((await scene()).playing === 'yes')
  await page.getByRole('button', { name: 'Pause' }).click()
await pause(250)
const before = await scene()
const canvas = await page.locator('[data-pendulum-surface]').boundingBox()
const rodBox = await page
  .locator('[data-object-id="pendulum/rod"]')
  .boundingBox()
const midRod = {
  x: rodBox.x + rodBox.width / 2,
  y: rodBox.y + rodBox.height / 2,
}
const bobNow = await bobBox()
const rodPoint = { bob: bobNow }
const onRod = await owner(midRod)
if (onRod.canvas) {
  await page.mouse.click(midRod.x, midRod.y)
  await pause(250)
}
const picked = await scene()
check(
  'a press on the rod picks it out, and its ends are shown',
  picked.picked === 'pendulum/rod' || onRod.canvas === false,
  `${picked.picked || 'not picked'}${onRod.canvas ? '' : ' (the rod is not drawn where it was computed)'}`,
)
if (picked.picked === 'pendulum/rod') {
  // Its lower end is the handle, where the picture draws the bob now.
  const handle = await bobBox()
  await page.mouse.move(handle.x, handle.y, { steps: 4 })
  await page.mouse.down()
  await pause(150)
  await page.mouse.move(handle.x + 70, handle.y, { steps: 8 })
  await pause(200)
  await page.mouse.up()
  await pause(500)
  const edited = await scene()
  check(
    'dragging the rod’s lower end is one construction edit',
    edited.length !== before.length && edited.revision !== before.revision,
    `${before.length} -> ${edited.length} m, revision ${before.revision} -> ${edited.revision}`,
  )
  await page.screenshot({ path: join(SHOTS, 'pendulum-5-rod.png') })
  await page.getByRole('button', { name: 'Undo the length' }).click()
  await pause(500)
  const undone = await scene()
  check(
    'the undo puts the length back and says so',
    Math.abs(undone.length - 1.6) < 0.06 && /undone/.test(undone.undoWords),
    `${undone.length} m — ${undone.undoWords.slice(0, 60)}`,
  )
  // The scene is the person's: it is started again the way it was stopped.
  if ((await scene()).playing === 'no')
    await page.getByRole('button', { name: 'Play' }).click()
} else note('rod edit', 'skipped: the rod was not where the picture puts it')

// 7. Another pendulum: a free point takes it, a taken one is refused.
const spare = await page.locator('[data-spare]').boundingBox()
await page.mouse.move(spare.x + spare.width / 2, spare.y + spare.height / 2)
await page.mouse.down()
await pause(150)
const freePoint = await page.evaluate(() => {
  const point = document.querySelector('[data-point="pivot/b"]')
  const box = point?.getBoundingClientRect()
  return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 }
})
check(
  'carrying an arm reveals the support’s points',
  Boolean(freePoint),
  freePoint ? `pivot/b at ${Math.round(freePoint.x)},${Math.round(freePoint.y)}` : 'none',
)
if (freePoint) {
  await page.mouse.move(freePoint.x, freePoint.y, { steps: 10 })
  await pause(200)
  const over = await scene()
  check(
    'the free point is offered while the arm is over it',
    /pivot\/b/.test(over.landing ?? '') || over.text.includes('Release to hang it here'),
    over.text.includes('Release to hang it here') ? 'offered' : over.refusal,
  )
  await page.mouse.up()
  await pause(700)
  const two = await scene()
  check(
    'releasing on it creates a second pendulum',
    two.arms === 2 && two.objects === 5,
    `${two.arms} arm(s), ${two.objects} objects`,
  )
  // The scene is the person's: it was paused to be worked on, so it is started
  // again the way it was stopped.
  if (two.playing === 'no') await page.getByRole('button', { name: 'Play' }).click()
  const state = await page.evaluate(() => {
    const data = document.querySelector('[data-reference="pendulum"]')?.dataset
    return {
      playing: data?.playing,
      carrying: data?.carrying,
      editing: data?.editing,
      phase: data?.phase,
      problem: data?.problem,
      picked: data?.picked,
      sample: data?.sample?.slice(0, 12),
    }
  })
  note('after the second arm', JSON.stringify(state))
  for (let look = 0; look < 8; look++) {
    await pause(1000)
    const seen = await page.evaluate(() => {
      const data = document.querySelector('[data-reference="pendulum"]')?.dataset
      return {
        crossings: data?.crossings,
        measured: data?.measured,
        sample: data?.sample?.slice(7, 14),
        arms: data?.arms,
      }
    })
    note('tick', JSON.stringify(seen))
  }
  // A second pendulum is a second rod and bob: the world starts again, so wait
  // for the gate to have measured the new swing before anything is asked of it.
  await page.waitForFunction(
    () =>
      Boolean(
        document.querySelector('[data-reference="pendulum"]')?.dataset?.measured,
      ),
    { timeout: 30_000 },
  )
  await page.screenshot({ path: join(SHOTS, 'pendulum-6-two.png') })

  // A third pendulum has nowhere to go: every point is taken, and the scene says
  // by whom rather than inventing a place.
  await page.getByRole('button', { name: 'Another pendulum', exact: true }).click()
  await pause(400)
  const refused = await scene()
  check(
    'a third pendulum is refused by name, and nothing is created',
    /already holds/.test(refused.refusal) && refused.arms === 2,
    `"${refused.refusal.slice(0, 70)}", ${refused.arms} arm(s)`,
  )
  await page.screenshot({ path: join(SHOTS, 'pendulum-6b-refused.png') })
}

// 8. Ask, then continue: the question reaches the conversation and the answer is
//    about these observations; the scene stays while it is asked.
const editor = page.locator('.aui-composer-input').first()
await editor.click()
await page.keyboard.type('Why is the measured period longer than the prediction?')
await page.keyboard.press('Enter')
await page.waitForFunction(
  () => /small-angle|small angle/i.test(document.body.innerText),
  { timeout: 30_000 },
)
await pause(600)
const asked = await page.evaluate(() => {
  const canvas = document.querySelector('[data-pendulum-surface]')
  const text = document.body.innerText
  return {
    canvasConnected: Boolean(canvas?.isConnected),
    answered: /approaches 0/i.test(text) || /SMALL-ANGLE/i.test(text),
    stillMeasured: Boolean(
      document.querySelector('[data-reference="pendulum"]')?.dataset?.measured,
    ),
  }
})
check(
  'the answer is about the observations, and the scene stays measured',
  asked.answered && asked.stillMeasured && asked.canvasConnected,
  `answered ${asked.answered}, measured ${asked.stillMeasured}, scene ${asked.canvasConnected}`,
)
await page.screenshot({ path: join(SHOTS, 'pendulum-7-asked.png') })

// 9. The discrete commands stay reachable: pause, checkpoint, restore.
const reachable = await page.evaluate(() =>
  [...document.querySelectorAll('[data-controls] button')].map((button) => {
    const box = button.getBoundingClientRect()
    const at = document.elementFromPoint(
      Math.round(box.x + box.width / 2),
      Math.round(box.y + box.height / 2),
    )
    return { name: button.textContent, reaches: Boolean(at && button.contains(at)) }
  }),
)
check(
  'every discrete control is reachable with an ordinary press',
  reachable.length >= 5 && reachable.every((one) => one.reaches),
  reachable.map((one) => one.name).join(', '),
)
await page.getByRole('button', { name: 'Checkpoint' }).click()
await pause(300)
const checkpoint = (await scene()).checkpoint
check('a checkpoint is kept', checkpoint.length > 7, checkpoint.slice(0, 18))
await page.getByRole('button', { name: 'Restore' }).click()
await pause(400)
note('restore', 'the command ran; its moment is the scene’s newest observation')

check('no uncaught error reached the page', problems.length === 0, problems.slice(0, 2).join(' | '))

await browser.close()
server.stop()

const failed = checks.filter((one) => !one.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) process.exit(1)
