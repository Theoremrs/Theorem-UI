// The adapters in a real browser (WP4, TR-10/11/13): one construction, a Rapier
// world stepping it, and the same model drawn by three and by Phaser side by
// side. What the unit tests substitute (three's pixels, a headless Phaser game)
// is what this run is for — the surfaces are real, and the anchors are measured
// against the projection both renderers promise.
//
// Run against a UI dev server of this worktree:
//   node node_modules/vite/bin/vite.js dev --port 3457 --strictPort &
//   E2E_UI_PORT=3457 node scripts/e2e/immersive-adapters.mjs
//
// Chrome is the browser: `CHROME` names it, defaulting to the app on macOS.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { chromium } from 'playwright-core'

const UI = `http://localhost:${process.env.E2E_UI_PORT ?? 3457}`
const CHROME =
  process.env.CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SHOT = join(
  process.cwd(),
  'docs/plans/evidence/immersive-1.0/immersive-adapters-wp4.png',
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

await page.goto(`${UI}/story/immersive-adapters`, {
  waitUntil: 'networkidle',
  timeout: 60_000,
})
await page.waitForSelector('[data-adapters-story]', { timeout: 30_000 })
await page.waitForFunction(
  () =>
    [...document.querySelectorAll('figure[data-adapter-scene]')].filter((pane) =>
      pane.getAttribute('data-adapter-scene'),
    ).length === 2,
  { timeout: 30_000 },
)
// The world opens after its wasm has started; the readout names the moment it
// is sampled at.
await page.waitForFunction(
  () =>
    document.querySelector('[data-adapters-story]')?.getAttribute('data-run-index') !==
    '',
  { timeout: 30_000 },
)
await page.waitForTimeout(600)

const panes = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('figure[data-adapter-scene]')].map((pane) => {
      const canvas = pane.querySelector('canvas')
      const canvasBox = canvas?.getBoundingClientRect()
      const markers = [...pane.querySelectorAll('[data-anchor]')].map((marker) => {
        const rect = marker.getBoundingClientRect()
        // The anchors are the renderer's own coordinates, so they are read
        // against the canvas they were projected onto, not the page.
        return {
          id: marker.getAttribute('data-anchor'),
          visible: marker.getAttribute('data-visible') === 'true',
          x: rect.left + rect.width / 2 - (canvasBox?.left ?? 0),
          y: rect.top + rect.height / 2 - (canvasBox?.top ?? 0),
          radius: rect.width / 2,
        }
      })
      return {
        scene: pane.getAttribute('data-adapter-scene'),
        engine:
          pane
            .querySelector('figcaption')
            ?.textContent?.split('—')
            .at(-1)
            ?.trim() ?? '',
        width: Math.round(canvasBox?.width ?? 0),
        height: Math.round(canvasBox?.height ?? 0),
        hasCanvas: Boolean(canvas),
        markers: Object.fromEntries(markers.map((marker) => [marker.id, marker])),
      }
    }),
  )

const readStory = () =>
  page.evaluate(() => {
    const node = document.querySelector('[data-adapters-story]')
    return {
      revision: Number(node?.getAttribute('data-revision')),
      runIndex: node?.getAttribute('data-run-index'),
      runTime: node?.getAttribute('data-run-time'),
      digest: node?.getAttribute('data-run-digest'),
      checkpoint: node?.getAttribute('data-checkpoint'),
      intervention: node?.getAttribute('data-intervention-index'),
      kept: node?.getAttribute('data-kept'),
      problem: node?.getAttribute('data-problem'),
      readout: node?.querySelector('[data-adapter-readout]')?.textContent ?? '',
    }
  })

/** Where 12 metres of workspace puts a place, in a pane of this size. */
const projected = (pane, at) => ({
  x: pane.width / 2 + (at.x * pane.height) / 12,
  y: pane.height / 2 - (at.y * pane.height) / 12,
})

const near = (a, b) => Math.abs(a - b) <= 1.5

// 1. Both surfaces are real, and both engines drew the same model.
const first = await panes()
check('two renderer panes are mounted', first.length === 2, first.map((p) => p.engine).join(' | '))
check(
  'each pane has a canvas of the pane size',
  first.every((pane) => pane.hasCanvas && pane.width > 100 && pane.height > 100),
  first.map((pane) => `${pane.width}x${pane.height}`).join(' | '),
)
check(
  'the engines are two different ones',
  first[0]?.engine !== first[1]?.engine && first.every((pane) => /theorem\.(three|phaser)/.test(pane.engine)),
  first.map((pane) => pane.engine).join(' | '),
)

// 2. Both project the same metre to the same pixel.
const anchorsFirst = first.map((pane) => ({
  pane,
  a: pane.markers['object:mass/a'],
  b: pane.markers['object:mass/b'],
}))
for (const { pane, a, b } of anchorsFirst) {
  const want = projected(pane, { x: -3, y: 4 })
  check(
    `${pane.engine}: mass/a projected where 12 m of workspace puts it`,
    Boolean(a?.visible) && near(a.x, want.x) && near(a.y, want.y),
    `marker ${a?.x?.toFixed(1)},${a?.y?.toFixed(1)} vs ${want.x.toFixed(1)},${want.y.toFixed(1)}`,
  )
  const wantB = projected(pane, { x: 3, y: 4 })
  check(
    `${pane.engine}: mass/b projected beside it`,
    Boolean(b?.visible) && near(b.x, wantB.x) && near(b.y, wantB.y),
    `marker ${b?.x?.toFixed(1)},${b?.y?.toFixed(1)} vs ${wantB.x.toFixed(1)},${wantB.y.toFixed(1)}`,
  )
}
check(
  'both renderers put mass/a on the same pixel',
  near(anchorsFirst[0].a.x, anchorsFirst[1].a.x) && near(anchorsFirst[0].a.y, anchorsFirst[1].a.y),
  `${anchorsFirst[0].a.x.toFixed(1)},${anchorsFirst[0].a.y.toFixed(1)} vs ${anchorsFirst[1].a.x.toFixed(1)},${anchorsFirst[1].a.y.toFixed(1)}`,
)

// 3. A resize keeps the scene: same surfaces, same objects, new framing.
await page.evaluate(() => {
  for (const canvas of document.querySelectorAll('figure[data-adapter-scene] canvas'))
    canvas.dataset.stamp = 'kept'
})
const sceneIds = first.map((pane) => pane.scene)
await page.setViewportSize({ width: 1100, height: 760 })
await page.waitForTimeout(500)
const resized = await panes()
check(
  'a resize keeps the same scenes',
  resized.map((pane) => pane.scene).join() === sceneIds.join(),
  resized.map((pane) => pane.scene).join(' | '),
)
check(
  'a resize keeps the same canvases',
  await page.evaluate(() =>
    [...document.querySelectorAll('figure[data-adapter-scene] canvas')].every(
      (canvas) => canvas.dataset.stamp === 'kept',
    ),
  ),
)
const reprojected = resized.map((pane) => ({
  pane,
  a: pane.markers['object:mass/a'],
}))
for (const { pane, a } of reprojected) {
  const want = projected(pane, { x: -3, y: 4 })
  check(
    `${pane.engine}: the anchors follow the new framing`,
    Boolean(a?.visible) && near(a.x, want.x) && near(a.y, want.y),
    `marker ${a?.x?.toFixed(1)},${a?.y?.toFixed(1)} vs ${want.x.toFixed(1)},${want.y.toFixed(1)}`,
  )
}

// 4. The run advances in the engine and the model does not move.
await page.click('[data-adapter-step]')
await page.waitForTimeout(400)
const stepped = await readStory()
check('a step samples the run', stepped.runIndex === '1' && stepped.runTime === '60', `run ${stepped.runIndex} at ${stepped.runTime}`)
check(
  'stepping the engine is not a construction edit',
  stepped.revision === 0,
  `revision ${stepped.revision}`,
)
const afterStep = await panes()
check(
  'the model has not moved in either renderer',
  afterStep.every((pane) => near(pane.markers['object:mass/a'].y, pane.height / 2 - (4 * pane.height) / 12)),
  afterStep.map((pane) => pane.markers['object:mass/a'].y.toFixed(1)).join(' | '),
)

// 5. Keeping the run is one dispatch, and both renderers draw the new place.
await page.click('[data-adapter-keep]')
await page.waitForTimeout(400)
const kept = await readStory()
check('keeping the run makes one construction edit', kept.revision === 1, `revision ${kept.revision}`)
check('the receipt says so', /kept at revision 1/.test(kept.readout), kept.kept)
const afterKeep = await panes()
check(
  'both renderers moved the mass to the run\'s place',
  afterKeep.every((pane) => pane.markers['object:mass/a'].y > pane.height / 2 - (4 * pane.height) / 12 + 1),
  afterKeep.map((pane) => pane.markers['object:mass/a'].y.toFixed(1)).join(' | '),
)

// 6. A checkpoint resumes the world where it was taken.
await page.click('[data-adapter-checkpoint]')
await page.waitForTimeout(300)
const checked = await readStory()
check('a checkpoint is captured', (checked.checkpoint ?? '').startsWith('sha256:'), checked.checkpoint)
await page.click('[data-adapter-step]')
await page.waitForTimeout(300)
const further = await readStory()
check('the run goes on past it', further.runIndex === '2', `run ${further.runIndex} at ${further.runTime}`)
await page.click('[data-adapter-restore]')
await page.waitForTimeout(300)
const restored = await readStory()
check(
  'restoring returns to the checkpoint\'s moment and state',
  restored.runIndex === '1' && restored.digest === stepped.digest,
  `run ${restored.runIndex}, digest ${restored.digest === stepped.digest ? 'equal' : 'different'}`,
)

// 7. An intervention is the run's, not the construction's.
await page.click('[data-adapter-intervene]')
await page.waitForTimeout(300)
const intervened = await readStory()
check(
  'an intervention is sampled into the run',
  intervened.intervention !== '' && intervened.revision === 1,
  `sample ${intervened.intervention}, revision ${intervened.revision}`,
)

// 8. Nothing threw at the page.
check('no uncaught error reached the page', problems.length === 0, problems.join(' | '))
check('nothing was refused', (kept.problem ?? '') === '', kept.problem)

mkdirSync(join(process.cwd(), 'docs/plans/evidence/immersive-1.0'), {
  recursive: true,
})
await page.screenshot({ path: SHOT })

// 9. The pixels are the engines' own: with the anchor markers taken out of the
// page, what is left is what three and Phaser drew, and it stands where the
// anchors they projected say it does.
const baked = await panes()
await page.evaluate(() => {
  for (const marker of document.querySelectorAll('[data-anchor]')) marker.remove()
})
const budget = await page.evaluate(() => devicePixelRatio)
const figures = await page.$$('figure[data-adapter-scene]')
const isAmber = (png, x, y) => {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return false
  const at = (png.width * y + x) << 2
  const [r, g, b] = [png.data[at], png.data[at + 1], png.data[at + 2]]
  return r > 180 && g > 100 && g < 210 && b < 90
}
for (const [index, figure] of figures.entries()) {
  const pane = baked[index]
  const png = PNG.sync.read(await figure.screenshot())
  const anchorOf = (id) => pane.markers[id]
  for (const id of ['object:mass/a', 'object:mass/b']) {
    const anchor = anchorOf(id)
    // The window is the anchor's own box, a pixel wider each way: what the
    // engine drew inside the circle the renderer projected.
    let ink = 0
    for (let y = Math.floor((anchor.y - anchor.radius - 1) * budget); y <= Math.ceil((anchor.y + anchor.radius + 1) * budget); y++)
      for (let x = Math.floor((anchor.x - anchor.radius - 1) * budget); x <= Math.ceil((anchor.x + anchor.radius + 1) * budget); x++)
        if (isAmber(png, x, y)) ink++
    const area = Math.PI * (anchor.radius * budget) ** 2
    check(
      `${pane.engine}: drew ${id} itself, not the page`,
      ink > area * 0.5,
      `${ink} pixels in a circle of ${Math.round(area)}`,
    )
  }
  // And nothing elsewhere: the ink is the object, not a wash over the surface.
  let elsewhere = 0
  for (let y = 0; y < 40 * budget; y++)
    for (let x = png.width - 40 * budget; x < png.width; x++)
      if (isAmber(png, x, y)) elsewhere++
  check(
    `${pane.engine}: drew nothing where the model has nothing`,
    elsewhere === 0,
    `${elsewhere} stray pixels`,
  )
}

await browser.close()

const failed = checks.filter((one) => !one.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks · ${SHOT}`)
process.exit(failed.length === 0 ? 0 : 1)
