// Product settings navigation and the actual glass renderer, not the dialog harness.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { launchReviewBrowser, reviewOutput } from './review-browser.mjs'
import { applyOverrides } from './browser-controls.mjs'

const base = process.env.ORACLE_BASE ?? 'http://127.0.0.1:3117'
await mkdir(reviewOutput, { recursive: true })
const browser = await launchReviewBrowser()
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const checks = []

const centre = (png) => {
  const offset =
    (Math.floor(png.height / 2) * png.width + Math.floor(png.width / 2)) * 4
  return [...png.data.slice(offset, offset + 3)]
}

/** A flat field of one colour for both modes, as the appearance store takes it. */
const flatField = (hex) => {
  const field = {
    version: 1,
    kind: 'solid',
    angleDeg: 180,
    interpolationSpace: 'oklab',
    depth: 1,
    solidColor: hex,
    stops: [],
    radialLobes: [],
  }
  return { presetId: 'custom', light: field, dark: field }
}

/** Remember the saved appearance, so a probe can put it back exactly. */
const rememberAppearance = (page) =>
  page.evaluate(async () => {
    const { useAppearance } = await import('/src/lib/appearance.ts')
    const { preset, overrides } = useAppearance.getState()
    window.__glassSaved = structuredClone({ preset, overrides })
  })
const restoreAppearance = (page) =>
  page.evaluate(async () => {
    const { useAppearance } = await import('/src/lib/appearance.ts')
    const result = useAppearance.getState().loadSelection(window.__glassSaved)
    if (!result.ok) throw new Error(result.reason)
  })
/** Change the shared background field through the appearance store. */
const setField = (page, hex) =>
  page.evaluate(async (field) => {
    const { useAppearance } = await import('/src/lib/appearance.ts')
    useAppearance.getState().setOverrides({ backgroundField: field })
  }, flatField(hex))

/**
 * The pane's centre pixel once it has redrawn: it must satisfy `accept` and
 * then hold still across two screenshots. Under load a redraw takes a while,
 * so this polls rather than sleeping a fixed time.
 */
async function settledPixel(page, shell, accept) {
  let last
  for (let attempt = 0; attempt < 80; attempt++) {
    const pixel = centre(PNG.sync.read(await shell.screenshot()))
    if (accept(pixel) && last && pixel.every((v, i) => Math.abs(v - last[i]) <= 3))
      return pixel
    last = pixel
    await page.waitForTimeout(250)
  }
  throw new Error(`the pane never settled: ${JSON.stringify(last)}`)
}

try {
  await page.goto(`${base}/story/shell-compare`)
  await page
    .locator('[data-story-ready]')
    .waitFor({ state: 'attached', timeout: 60_000 })
  await page.locator('[data-story-appearance-controls]').evaluate((node) => {
    node.hidden = true
  })
  const editor = page
    .getByRole('textbox', { name: 'Message input', exact: true })
    .filter({ visible: true })
    .first()
  await editor.fill('Keep my glass composer draft.')
  await editor.evaluate((node) => {
    window.__glassEditor = node
  })
  await page.evaluate(async () => {
    const { useAppearance } = await import('/src/lib/appearance.ts')
    useAppearance
      .getState()
      .loadSelection({ preset: 'expressive', overrides: { palette: 'stone' } })
  })
  // Clearly named controls keep accessible names without hover popups.
  for (const name of [/Switch to (light|dark) mode/, 'Terminal']) {
    const control = page
      .getByRole('button', { name, exact: true })
      .filter({ visible: true })
      .first()
    await control.hover()
    await page.waitForTimeout(1100)
    assert.equal(await page.getByRole('tooltip').count(), 0)
  }
  await page.mouse.move(0, 0)
  checks.push({ tooltips: 'theme and terminal have no hover popup' })

  await page.evaluate(async () => {
    const { useLifeControls } = await import('/src/lib/life/store.ts')
    const { onLifeFrame } = await import('/src/components/life/frames.ts')
    useLifeControls.setState({ companion: false, shown: true })
    window.__glassFieldFrames = 0
    window.__stopGlassFieldFrames = onLifeFrame(
      () => window.__glassFieldFrames++,
    )
  })
  await page.waitForFunction(() => window.__glassFieldFrames >= 2)
  await page.evaluate(() => window.__stopGlassFieldFrames())
  checks.push({ field: 'glass receives frames with the companion off' })
  for (const material of ['glass', 'liquid']) {
    await page.evaluate(async (material) => {
      const { useAppearance } = await import('/src/lib/appearance.ts')
      useAppearance
        .getState()
        .setOverrides({ materials: { composer: material } })
    }, material)
    for (const dark of [true, false]) {
      const toggle = page
        .getByRole('button', { name: /Switch to (light|dark) mode/ })
        .filter({ visible: true })
        .first()
      if (
        (await toggle.getAttribute('aria-label')) ===
        `Switch to ${dark ? 'dark' : 'light'} mode`
      )
        await toggle.click()
      await page.waitForFunction(
        (dark) => document.documentElement.classList.contains('dark') === dark,
        dark,
      )
      assert.equal(
        await page.getByRole('dialog', { name: 'Appearance settings' }).count(),
        0,
      )
      const shell = page
        .locator('[data-slot="aui_composer-shell"]')
        .filter({ visible: true })
        .first()
      await shell.locator('[data-liquid-canvas]').waitFor({ state: 'attached' })
      await page.waitForFunction(() => document.fonts.status === 'loaded')
      const paint = await shell.evaluate((node) => {
        const style = getComputedStyle(node)
        const planes = [
          ...node.querySelectorAll('.appearance-reading-plane'),
        ].map((plane) => ({
          background: getComputedStyle(plane).backgroundColor,
          ink: getComputedStyle(plane).color,
        }))
        const canvas = node.querySelector('[data-liquid-canvas]')
        return {
          material: node.dataset.material,
          live: node.dataset.liquid,
          ink: style.color,
          backdrop: style.backdropFilter,
          planes,
          canvas: canvas && { width: canvas.width, height: canvas.height },
        }
      })
      assert.equal(paint.material, material)
      assert(paint.planes.length >= 5)
      assert(
        paint.planes.every(
          (plane) =>
            plane.background === 'rgba(0, 0, 0, 0)' && plane.ink === paint.ink,
        ),
        JSON.stringify(paint),
      )
      // A live pane draws its own field in WebGL and takes no second blur from
      // the browser, so what is behind it in the DOM (transcript text) cannot
      // bleed through. (`.surface-liquid[data-liquid='live']` in appearance.css.)
      assert.equal(paint.backdrop, 'none')
      assert.equal(paint.live, 'live')
      assert(paint.canvas.width > 0 && paint.canvas.height > 0)

      // A canvas alone does not establish that the pane shows the field. Change
      // the shared background field between two clearly different colours and
      // require the rendered interior to follow it. Over the stone palette the
      // interior moves by 90 to 176 on the matching channel (light 90 and 121,
      // dark 125 and 176; the pane's contrast repair keeps it from reaching the
      // field's own value), while two screenshots of a settled pane differ by
      // at most 3. So a difference of 60 is far above noise and below what the
      // product produces.
      await rememberAppearance(page)
      await setField(page, '#c01818')
      const redField = await settledPixel(page, shell, (px) => px[0] > px[2] + 60)
      await setField(page, '#1818c0')
      const blueField = await settledPixel(page, shell, (px) => px[2] > px[0] + 60)
      assert(
        redField[0] > blueField[0] + 60 && blueField[2] > redField[2] + 60,
        JSON.stringify({ redField, blueField }),
      )

      // And what is behind the pane in the DOM must not show through it: with
      // the field fixed, put a red and then a blue element behind the pane.
      await shell.evaluate((node) => {
        const backdrop = document.createElement('div')
        backdrop.dataset.glassProbe = ''
        Object.assign(backdrop.style, {
          position: 'absolute',
          inset: '0',
          background: '#ff0000',
          pointerEvents: 'none',
        })
        node.before(backdrop)
      })
      // The probe has to lie under the pane's whole box, or this proves nothing.
      // Both are positioned with no z-index, so the one earlier in the document
      // paints below. (Hit testing would skip the probe: it takes no pointer.)
      const placement = await shell.evaluate((node) => {
        const probe = document.querySelector('[data-glass-probe]')
        const box = node.getBoundingClientRect()
        const under = probe.getBoundingClientRect()
        return {
          covers:
            under.left <= box.left + 0.5 &&
            under.top <= box.top + 0.5 &&
            under.right >= box.right - 0.5 &&
            under.bottom >= box.bottom - 0.5,
          below:
            probe.nextElementSibling === node &&
            getComputedStyle(probe).zIndex === 'auto' &&
            getComputedStyle(node).zIndex === 'auto' &&
            getComputedStyle(node).position !== 'static',
        }
      })
      assert(placement.covers && placement.below, JSON.stringify(placement))
      // The Life field behind the pane keeps moving, so one pixel drifts by up to
      // about 15 on a channel between two screenshots whatever is behind it.
      // Alternate the probe three times and compare the means: a pane that lets
      // the DOM through moves by more than 30 between red and blue (what the
      // earlier red/blue probe required), while drift has no direction and its
      // mean stays well under 10.
      const reds = []
      const blues = []
      for (let round = 0; round < 3; round++) {
        await page.locator('[data-glass-probe]').evaluate((node) => {
          node.style.background = '#ff0000'
        })
        reds.push(centre(PNG.sync.read(await shell.screenshot())))
        await page.locator('[data-glass-probe]').evaluate((node) => {
          node.style.background = '#0000ff'
        })
        blues.push(centre(PNG.sync.read(await shell.screenshot())))
      }
      const mean = (pixels) =>
        [0, 1, 2].map((i) => pixels.reduce((sum, px) => sum + px[i], 0) / pixels.length)
      const redPixel = mean(reds)
      const bluePixel = mean(blues)
      assert(
        redPixel.every((v, i) => Math.abs(v - bluePixel[i]) <= 10),
        JSON.stringify({ blueField, reds, blues }),
      )
      await page.locator('[data-glass-probe]').evaluate((node) => node.remove())
      await restoreAppearance(page)
      paint.field = { redField, blueField }
      paint.noBleed = { reds, blues }
      assert(await editor.evaluate((node) => node === window.__glassEditor))
      assert.equal(await editor.textContent(), 'Keep my glass composer draft.')
      checks.push({ material, dark, paint })
      await shell.screenshot({
        path: `${reviewOutput}/composer-${material}-${dark ? 'dark' : 'light'}.png`,
      })
      const message = page
        .locator('[data-slot="aui_user-message-root"]')
        .first()
      await message.hover()
      await message.locator('.aui-user-action-edit').click()
      const edit = page.locator('.aui-edit-composer-root')
      await edit.locator('[data-liquid-canvas]').waitFor({ state: 'attached' })
      await page.waitForFunction(
        () =>
          document.querySelector('.aui-edit-composer-root')?.dataset.liquid ===
          'live',
      )
      paint.editComposer = await edit.evaluate((node) => ({
        material: node.dataset.material,
        live: node.dataset.liquid,
        planes: [...node.querySelectorAll('.appearance-reading-plane')].map(
          (plane) => getComputedStyle(plane).backgroundColor,
        ),
      }))
      assert.equal(paint.editComposer.material, material)
      assert.equal(paint.editComposer.live, 'live')
      assert.equal(paint.editComposer.planes.length, 2)
      assert(
        paint.editComposer.planes.every(
          (color) => color === 'rgba(0, 0, 0, 0)',
        ),
      )
      await edit.getByRole('button', { name: 'Cancel', exact: true }).click()
      assert(await editor.evaluate((node) => node === window.__glassEditor))
      assert.equal(await editor.textContent(), 'Keep my glass composer draft.')
    }
  }
  // Without WebGL the pane keeps its CSS frost, and that frost must still blur
  // what is behind it, so the composer stays readable. Stub the context before
  // the page loads, in a page of its own.
  const plain = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  try {
    await plain.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        if (/webgl/i.test(String(kind))) return null
        return real.call(this, kind, ...rest)
      }
    })
    await plain.goto(`${base}/story/shell-compare`)
    await plain
      .locator('[data-story-ready]')
      .waitFor({ state: 'attached', timeout: 60_000 })
    for (const material of ['glass', 'liquid']) {
      await plain.evaluate(async (material) => {
        const { useAppearance } = await import('/src/lib/appearance.ts')
        useAppearance
          .getState()
          .setOverrides({ materials: { composer: material } })
      }, material)
      for (const dark of [true, false]) {
        await plain.evaluate((dark) => {
          document.documentElement.classList.toggle('dark', dark)
        }, dark)
        const frost = plain
          .locator('[data-slot="aui_composer-shell"]')
          .filter({ visible: true })
          .first()
        await plain.waitForFunction(
          (material) =>
            [
              ...document.querySelectorAll('[data-slot="aui_composer-shell"]'),
            ].some((node) => node.dataset.material === material),
          material,
        )
        const frosted = await frost.evaluate((node) => ({
          material: node.dataset.material,
          live: node.dataset.liquid,
          backdrop: getComputedStyle(node).backdropFilter,
          canvases: node.querySelectorAll('[data-liquid-canvas]').length,
        }))
        assert.equal(frosted.material, material)
        assert.notEqual(frosted.live, 'live', JSON.stringify(frosted))
        assert.notEqual(frosted.backdrop, 'none', JSON.stringify(frosted))
        assert.equal(frosted.canvases, 0, JSON.stringify(frosted))
        checks.push({ material, dark, withoutWebGL: frosted })
      }
    }
  } finally {
    await plain.close()
  }

  await page.emulateMedia({ forcedColors: 'active' })
  assert.notEqual(
    await editor.evaluate(
      (node) =>
        getComputedStyle(node.closest('.appearance-reading-plane'))
          .backgroundColor,
    ),
    'rgba(0, 0, 0, 0)',
  )
  await page.emulateMedia({ forcedColors: 'none' })
  checks.push({ forcedColors: 'opaque reading plane retained' })

  await page.setViewportSize({ width: 390, height: 844 })
  await page
    .getByRole('button', { name: 'Switch to dark mode' })
    .filter({ visible: true })
    .first()
    .click()
  await page.waitForFunction(() =>
    document.documentElement.classList.contains('dark'),
  )
  await page
    .getByRole('button', { name: 'Switch to light mode' })
    .filter({ visible: true })
    .first()
    .click()
  await page.waitForFunction(
    () => !document.documentElement.classList.contains('dark'),
  )
  assert.equal(
    await page.getByRole('dialog', { name: 'Appearance settings' }).count(),
    0,
  )
  assert.equal(await editor.textContent(), 'Keep my glass composer draft.')
  checks.push({ phone: 'Header toggles only mode and preserves the draft' })
  await page.setViewportSize({ width: 1440, height: 1000 })

  // Follow the product's account menu and real settings routes.
  await page
    .getByRole('button', { name: /^Account/ })
    .filter({ visible: true })
    .first()
    .click()
  assert.equal(await page.getByRole('menuitemradio').count(), 0)
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
  await page.waitForURL('**/settings/appearance')
  await page
    .getByRole('link', { name: 'Appearance', exact: true })
    .filter({ visible: true })
    .first()
    .click()
  await page.waitForURL('**/settings/appearance')
  await applyOverrides(page, page, { materials: { composer: 'glass' } })
  await page.waitForFunction(
    () => document.documentElement.dataset.materialComposer === 'glass',
  )
  assert.equal(
    await page.getByRole('dialog', { name: 'Appearance settings' }).count(),
    0,
  )
  assert.equal(
    await page.locator('[data-story-appearance-controls]').count(),
    0,
  )
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await page.waitForFunction(() =>
    document.documentElement.classList.contains('dark'),
  )
  checks.push({
    settings:
      'Account → Settings → Appearance controls update the real preferences',
  })
  await page.screenshot({
    path: `${reviewOutput}/appearance-dedicated-page.png`,
  })
  console.log(`PASS ${checks.length} theme, glass and settings checks`)
} finally {
  await writeFile(
    `${reviewOutput}/theme-glass.json`,
    JSON.stringify({ checks }, null, 2) + '\n',
  )
  await browser.close()
}
