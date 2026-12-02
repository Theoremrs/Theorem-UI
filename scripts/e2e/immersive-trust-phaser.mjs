// The trust-rule toy in a real browser (TR-12/AC-12): a Phaser game playing the
// trust rule on its own clock, a Phaser scene drawing the model the run keeps,
// and a person — then an agent — changing one participant's rule or the hand
// that pays it, and watching the next encounters differ because of that change.
// What the unit tests substitute (a headless game, a canvas with no pixels) is
// what this run is for: the game has WEBGL here, the rounds play on its clock,
// and a context the page really loses is really rebuilt.
//
// Run against a UI dev server of this worktree:
//   node node_modules/vite/bin/vite.js dev --port 3474 --strictPort &
//   E2E_UI_PORT=3474 node scripts/e2e/immersive-trust-phaser.mjs
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const UI = `http://localhost:${process.env.E2E_UI_PORT ?? 3474}`
const CHROME =
  process.env.CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SHOT = join(
  process.cwd(),
  'docs/plans/evidence/immersive-1.0/immersive-trust-phaser.png',
)

const checks = []
const check = (name, ok, detail) => {
  checks.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

const browser = await chromium.launch({ executablePath: CHROME })
const page = await browser.newPage({
  viewport: { width: 1100, height: 820 },
  deviceScaleFactor: 2,
})
const problems = []
page.on('pageerror', (error) => problems.push(String(error)))

await page.goto(`${UI}/story/reference-trust-rule`, {
  waitUntil: 'networkidle',
  timeout: 90_000,
})
await page.waitForSelector('[data-reference="trust-rule"]', { timeout: 60_000 })
// A Phaser game that has drawn: the surface is a canvas with pixels and the
// model's participants each have an anchor.
await page.waitForFunction(
  () => {
    const scene = document.querySelector('[data-reference="trust-rule"]')
    const canvas = scene?.querySelector('canvas')
    return Boolean(
      canvas && canvas.width > 1 && scene?.getAttribute('data-participants'),
    )
  },
  { timeout: 60_000 },
)
await page.waitForTimeout(800)

const state = () =>
  page.evaluate(() => {
    const scene = document.querySelector('[data-reference="trust-rule"]')
    const readings = JSON.parse(scene?.getAttribute('data-readings') ?? '[]')
    const history = JSON.parse(scene?.getAttribute('data-history') ?? '[]')
    const canvas = scene?.querySelector('canvas')
    return {
      round: Number(scene?.getAttribute('data-round') ?? 0),
      digest: scene?.getAttribute('data-digest') ?? '',
      seed: scene?.getAttribute('data-seed') ?? '',
      participants: Number(scene?.getAttribute('data-participants') ?? 0),
      selection: scene?.getAttribute('data-selection') ?? '',
      playing: scene?.getAttribute('data-playing') ?? '',
      checkpoint: scene?.getAttribute('data-checkpoint') ?? '',
      resumed: scene?.getAttribute('data-resumed') ?? '',
      entry: scene?.getAttribute('data-entry') ?? '',
      extracted: scene?.getAttribute('data-extracted') ?? '',
      compared: scene?.getAttribute('data-compared') ?? '',
      health: scene?.getAttribute('data-surface-health') ?? '',
      recovery: scene?.getAttribute('data-recovery') ?? '',
      problem: scene?.getAttribute('data-problem') ?? '',
      revision: scene?.getAttribute('data-revision') ?? '',
      readings: Object.fromEntries(readings.map((one) => [one.id, one])),
      history,
      canvas: canvas
        ? {
            width: canvas.width,
            height: canvas.height,
            left: canvas.getBoundingClientRect().left,
            top: canvas.getBoundingClientRect().top,
            right: canvas.getBoundingClientRect().right,
            bottom: canvas.getBoundingClientRect().bottom,
          }
        : undefined,
    }
  })

const press = async (label) => {
  await page.getByRole('button', { name: label, exact: true }).first().click()
  await page.waitForTimeout(350)
}

/** Presses where the RENDERER projects a participant: its own anchor's centre. */
const pressSeat = async (id) => {
  const marker = page.locator(`[data-seat="${id}"]`).first()
  const box = await marker.boundingBox()
  if (!box) throw new Error(`${id} has no projected place`)
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(350)
}

// 1. The scene is real, and it is Phaser's own game.
const opening = await state()
check(
  'a Phaser surface drew the trust network',
  Boolean(opening.canvas && opening.canvas.width > 1),
  opening.canvas ? `${opening.canvas.width}x${opening.canvas.height}` : 'none',
)
check(
  'the chain opened with three participants and a seed',
  opening.participants === 3 && opening.seed.length > 0,
  `${opening.participants} participants, seed ${opening.seed}`,
)
check(
  'the run starts where it stands, and every seat has a reading',
  opening.round === 0 && Object.keys(opening.readings).length === 3,
  `round ${opening.round}`,
)

// 2. The engine's own clock plays the rounds, and stopping it stops them.
await press('Play')
await page.waitForTimeout(1200)
const playing = await state()
check(
  "Phaser's clock played rounds without a pointer",
  playing.round > opening.round && playing.playing === 'yes',
  `round ${opening.round} -> ${playing.round}`,
)
await press('Pause')
const paused = await state()
await page.waitForTimeout(700)
const standing = await state()
check(
  'a paused run stands still, exactly',
  standing.round === paused.round && standing.playing === 'no',
  `round ${paused.round}, then ${standing.round}`,
)

// 3. Save the run, replace the scene, and continue it — before anything is edited,
// so what resumes is the same experiment it was saved from.
await press('Save')
const saved = await state()
check(
  'the run was saved as a checkpoint',
  saved.checkpoint.length > 7,
  saved.checkpoint.slice(0, 18) || saved.problem,
)
await press('Reopen')
const reopened = await state()
check(
  'a replaced scene resumed the run where it stood',
  reopened.resumed.length > 0 && reopened.digest === saved.digest,
  `${saved.round} -> ${reopened.round}, ${reopened.resumed}`,
)
await press('Step')
const continued = await state()
check(
  'and it continues from there',
  continued.round > reopened.round && continued.digest !== reopened.digest,
  `round ${reopened.round} -> ${continued.round}`,
)

// 4. A person picks a participant and changes the rule it plays by.
const beforePick = await state()
await pressSeat('participant/b')
const picked = await state()
check(
  'a press picked the participant under it, by its own identity, and ran no round',
  picked.selection === 'participant/b' && picked.round === beforePick.round,
  `${picked.selection} at round ${picked.round}`,
)
const guarded = picked.readings['participant/b']
await press('open')
const opened = await state()
check(
  'the rule the person chose is the model\u2019s now',
  opened.readings['participant/b'].strategy === 'open' &&
    opened.entry.startsWith('participant.strategy accepted'),
  `${guarded.strategy} -> ${opened.readings['participant/b'].strategy}`,
)
await press('Step')
const afterRule = await state()
check(
  'the next round hands out what the new rule says — and says it in the numbers',
  afterRule.readings['participant/b'].entrusted === 0.8 &&
    guarded.entrusted !== 0.8,
  `entrusted ${guarded.entrusted} -> ${afterRule.readings['participant/b'].entrusted}`,
)

// 5. The causal arrangement, changed where the person chose: who pays whom.
const payerBefore = afterRule.readings['participant/c'].payer
await pressSeat('participant/c')
await press('Re-pay from\u2026')
await pressSeat('participant/a')
const repaid = await state()
check(
  'a person re-paid a participant from a hand they pointed at',
  repaid.readings['participant/c'].payer === 'participant/a' &&
    payerBefore === 'participant/b',
  `${payerBefore} -> ${repaid.readings['participant/c'].payer}`,
)
const wasPaid = repaid.readings['participant/c'].received
await press('Step')
const afterRepay = await state()
const paid = afterRepay.readings['participant/c']
const handOfA = afterRepay.readings['participant/a'].entrusted
check(
  'the consequence is the one that change implies: c\u2019s return is a\u2019s hand now',
  paid.received / handOfA >= 0.3 &&
    paid.received / handOfA <= 1 &&
    paid.received !== wasPaid,
  `${wasPaid} -> ${paid.received} received against ${handOfA} handed out by a`,
)

// 6. The same change, by an agent: one operation, a different entry.
await pressSeat('participant/c')
await press('Agent: open')
const agent = await state()
check(
  "an agent's change is the same act, at its own entry",
  agent.readings['participant/c'].strategy === 'open' &&
    agent.entry.startsWith('participant.strategy accepted'),
  agent.entry,
)

// 7. Another run of the same seed meets the same rules the same way.
await press('Compare seeds')
const compared = await state()
check(
  'a second run from the recorded seed agrees, round for round',
  compared.compared.startsWith('same at round'),
  compared.compared || compared.problem,
)

// 8. The context goes, and the scene is built again from the model.
const lost = await page.evaluate(() => {
  const canvas = document.querySelector('[data-reference="trust-rule"] canvas')
  const context = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl')
  const extension = context?.getExtension('WEBGL_lose_context')
  if (!extension) return { lost: false, renderer: context ? 'webgl' : 'none' }
  extension.loseContext()
  return { lost: true, renderer: 'webgl' }
})
await page.waitForTimeout(600)
await press('Rebuild')
const rebuilt = await state()
check(
  'the page lost its drawing context, and the scene was rebuilt from the model',
  lost.lost && rebuilt.recovery === 'live/rebuilt',
  `${JSON.stringify(lost)} · ${rebuilt.recovery}`,
)
const stillDrawn = await page.evaluate(() => {
  const canvas = document.querySelector('[data-reference="trust-rule"] canvas')
  return canvas ? canvas.width > 1 && canvas.height > 1 : false
})
check('a surface is drawing again after the rebuild', stillDrawn)

// 9. Reuse: the arrangement saved as a definition the scene offers.
await pressSeat('participant/a')
await press('Reuse')
const reused = await state()
check(
  'the arrangement was saved as a reusable definition',
  reused.extracted.length > 0,
  reused.extracted,
)

mkdirSync(join(SHOT, '..'), { recursive: true })
await page.screenshot({ path: SHOT, fullPage: false })
console.log(`screenshot: ${SHOT}`)

check('the page raised no error', problems.length === 0, problems.join(' | '))
const failed = checks.filter((one) => !one.ok)
await browser.close()
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) process.exitCode = 1
