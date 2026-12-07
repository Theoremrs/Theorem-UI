// The construction fixture in a real browser (WP3, TR-05/TR-22): the story
// route draws the scene in the workspace, the real composer floats over its
// foot, a mouse drag moves the object, and the scene says what changed.
//
// Run against a UI dev server of this worktree:
//   node node_modules/vite/bin/vite.js dev --port 3457 --strictPort &
//   E2E_UI_PORT=3457 node scripts/e2e/immersive-construction.mjs
//
// Chrome is the browser: `CHROME` names it, defaulting to the app on macOS.
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const UI = `http://localhost:${process.env.E2E_UI_PORT ?? 3457}`
const CHROME =
  process.env.CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SHOT = join(
  process.cwd(),
  'docs/plans/evidence/immersive-1.0/immersive-construction-wp3.png',
)

const checks = []
const check = (name, ok, detail) => {
  checks.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

const browser = await chromium.launch({ executablePath: CHROME })
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
})
const problems = []
page.on('pageerror', (error) => problems.push(String(error)))

await page.goto(`${UI}/story/immersive-construction`, {
  waitUntil: 'networkidle',
  timeout: 60_000,
})
await page.waitForSelector('[data-construction-surface]', { timeout: 30_000 })
await page.waitForTimeout(800)

const scene = await page.evaluate(() => {
  const canvas = document.querySelector('[data-construction-surface]')
  const box = canvas.getBoundingClientRect()
  return {
    width: Math.round(box.width),
    height: Math.round(box.height),
    nodes: [...document.querySelectorAll('[data-object-id]')].map((node) => ({
      id: node.dataset.objectId,
      role: node.getAttribute('role'),
      label: node.getAttribute('aria-label'),
      value: node.getAttribute('aria-valuetext'),
      tabIndex: node.tabIndex,
      motion: node.dataset.motion,
    })),
  }
})
// The scene is the column: the picture fills the frame.
check(
  'the scene fills the workspace',
  scene.width === 1280 && scene.height === 900,
  `${scene.width}x${scene.height}`,
)
check(
  'the objects are semantic nodes, with their own roles and words',
  scene.nodes.length === 2 &&
    scene.nodes.every(
      (node) => node.role === 'figure' && node.label === 'Mass',
    ),
  JSON.stringify(scene.nodes.map((node) => `${node.id} ${node.value}`)),
)
check(
  'every object is reachable by keyboard',
  scene.nodes.every((node) => node.tabIndex === 0),
)

// The real composer, in the float host, over the scene's foot.
const composer = await page.evaluate(() => {
  const floated = document.querySelector(
    '[data-composer-float] [data-appearance-part="composer"]',
  )
  const box = floated?.getBoundingClientRect()
  return box && { x: box.x, y: box.y, width: box.width, height: box.height }
})
check(
  'the real composer floats over the scene',
  Boolean(composer),
  composer
    ? `{x:${composer.x.toFixed(1)} y:${composer.y.toFixed(1)} w:${composer.width.toFixed(1)}}`
    : 'not floated',
)
check("it stands at the scene's foot", Boolean(composer) && composer.y > 700)

// A drag, as a person makes it: `mass/a` is 2 m left of the middle (100 px/m),
// and it is let go 3 m to the right of where it was.
const before = scene.nodes.find((node) => node.id === 'mass/a').value
await page.mouse.move(440, 450)
await page.mouse.down()
await page.mouse.move(540, 450, { steps: 5 })
await page.mouse.move(740, 450, { steps: 5 })
await page.mouse.up()
await page.waitForTimeout(400)

const after = await page.evaluate(() => ({
  value: document
    .querySelector('[data-object-id="mass/a"]')
    ?.getAttribute('aria-valuetext'),
  live: document.querySelector('[data-construction-live]')?.textContent,
  other: document
    .querySelector('[data-object-id="mass/b"]')
    ?.getAttribute('aria-valuetext'),
}))
check(
  'a pointer drag moves the object it grabbed',
  after.value === 'at 1 m right, 0 m up',
  `${before} → ${after.value}`,
)
check(
  'and nothing else moves',
  after.other === 'at 2 m right, 1 m up',
  after.other,
)
check(
  'the scene says what changed, once',
  after.live === 'Mass: at 1 m right, 0 m up',
  after.live,
)
check('no uncaught error reached the page', problems.length === 0, problems[0])

mkdirSync(join(process.cwd(), 'docs/plans/evidence/immersive-1.0'), {
  recursive: true,
})
await page.screenshot({ path: SHOT })
console.log(`screenshot ${SHOT}`)

await browser.close()
const failed = checks.filter((entry) => !entry.ok)
console.log(`${checks.length - failed.length}/${checks.length} checks`)
process.exit(failed.length === 0 ? 0 : 1)
