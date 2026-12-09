// SOURCING: scripts/e2e/index-record-links.mjs (isolated Vite with the app's
// own plugins, playwright-core). The page mounts the real Settings, Appearance
// route with the app's stylesheet; the design is the file Platinum's Design Lab
// wrote (test/fixtures/design/calm-glass.theorem-ui.json). No backend.
//
//   E2E_CHROMIUM=<path to Chrome or Chromium> node scripts/e2e/design-projection.mjs
//
// The bun tests prove which attributes and properties the appearance owner
// writes. This proves what the browser resolves from them through palettes.css
// and appearance.css: every token's color, the ground's pixels, and the
// popover's material, in light and in dark, and that a refused design paints
// nothing. Screenshots and a report go to docs/plans/evidence/design-projection/.
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import svgr from 'vite-plugin-svgr'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '../..')
const output = resolve(root, 'docs/plans/evidence/design-projection')
mkdirSync(output, { recursive: true })
const fixtureText = readFileSync(
  resolve(root, 'test/fixtures/design/calm-glass.theorem-ui.json'),
  'utf8',
)
const fixture = JSON.parse(fixtureText)
const palette = fixture.overrides.customPalette
const tokens = Object.keys(palette.light).sort()

const report = {
  fixture: 'test/fixtures/design/calm-glass.theorem-ui.json',
  fixtureSha256: createHash('sha256').update(fixtureText).digest('hex'),
  viewport: { width: 1280, height: 900 },
  checks: [],
  errors: [],
}
const check = (name, pass, detail) => {
  report.checks.push({ name, pass, detail })
  console.log(
    `${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`,
  )
}

/** `#rrggbb` as the browser writes a computed sRGB color. */
const rgb = (hex) => {
  const n = Number.parseInt(hex.slice(1), 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}
const channels = (hex) => {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const cacheDir = mkdtempSync(resolve(tmpdir(), 'theorem-design-projection-'))
const server = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  cacheDir,
  resolve: {
    tsconfigPaths: true,
    alias: {
      '@tanstack/start-storage-context': resolve(
        root,
        'scripts/e2e/start-storage.ts',
      ),
    },
  },
  plugins: [react(), tailwind(), svgr()],
  optimizeDeps: { entries: ['scripts/e2e/design-projection/index.html'] },
  server: { host: '127.0.0.1', port: 0 },
})

let browser
try {
  await server.listen()
  const { port } = server.httpServer.address()
  browser = await chromium.launch({
    ...(process.env.E2E_CHROMIUM
      ? { executablePath: process.env.E2E_CHROMIUM }
      : { channel: 'chromium' }),
    args: ['--force-color-profile=srgb'],
  })
  report.browser = `Chromium ${browser.version()}`
  const context = await browser.newContext({
    viewport: report.viewport,
    deviceScaleFactor: 1,
  })
  await context.route('**/*', (route) => {
    const target = new URL(route.request().url())
    return target.hostname === '127.0.0.1' && target.port === String(port)
      ? route.continue()
      : route.abort('blockedbyclient')
  })
  const page = await context.newPage()
  page.on('pageerror', (error) =>
    report.errors.push(`Page error: ${error.message}`),
  )
  page.on('console', (message) => {
    if (message.type() === 'error')
      report.errors.push(`Console: ${message.text()}`)
  })
  await page.goto(
    `http://127.0.0.1:${port}/scripts/e2e/design-projection/index.html`,
  )
  // The import field sits in a closed disclosure; a person opens it first.
  await page
    .locator('.appearance-import > summary', { hasText: 'Custom appearance' })
    .click()
  const field = page.getByLabel('Custom appearance JSON')
  await field.waitFor()

  /** Each token's color as the browser resolved it on its probe. */
  const resolved = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('[data-token]')].map((probe) => [
          probe.dataset.token,
          getComputedStyle(probe).backgroundColor,
        ]),
      ),
    )
  /** The ground probe's centre pixel, from a screenshot. */
  const groundPixel = async () => {
    const png = await page.locator('[data-probe="ground"]').screenshot()
    return page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = Object.assign(document.createElement('canvas'), {
        width: image.width,
        height: image.height,
      })
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      const x = Math.floor(image.width / 2)
      const y = Math.floor(image.height / 2)
      return [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]
    }, png.toString('base64'))
  }
  const rootState = () =>
    page.evaluate(() => {
      const root = document.documentElement
      const popover = document.querySelector('[data-probe="popover"]')
      return {
        palette: root.dataset.palette ?? null,
        materialPopover: root.getAttribute('data-material-popover'),
        popoverBackdrop: getComputedStyle(popover).backdropFilter,
        liquidBlur: getComputedStyle(root)
          .getPropertyValue('--liquid-see-blur')
          .trim(),
      }
    })
  const setScheme = (scheme) =>
    page.evaluate((dark) => {
      document.documentElement.classList.toggle('dark', dark)
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
    }, scheme === 'dark')
  const matching = (seen, scheme) =>
    tokens.filter((token) => seen[token] === rgb(palette[scheme][token]))

  await setScheme('light')
  const before = await resolved()
  const beforeState = await rootState()
  await page.screenshot({
    path: resolve(output, 'before-light.png'),
    fullPage: true,
  })
  const differing = tokens.filter(
    (token) => before[token] !== rgb(palette.light[token]),
  )
  check(
    'before applying, the page does not already paint the design (control)',
    differing.length > 0,
    { tokensThatDiffer: differing.length, of: tokens.length },
  )

  // A design the contrast gate refuses paints nothing.
  const refused = JSON.parse(fixtureText)
  refused.overrides.customPalette.light.ink =
    refused.overrides.customPalette.light['surface-neutral']
  await field.fill(JSON.stringify(refused))
  await page.getByRole('button', { name: 'Apply custom appearance' }).click()
  const alert = page.locator('.appearance-import [role="alert"]')
  await alert.waitFor()
  const alertText = (await alert.textContent()) ?? ''
  check(
    'a design that fails the contrast gate is refused with its message',
    /primary on canvas needs 4.5:1 contrast/.test(alertText),
    alertText.slice(0, 160),
  )
  const afterRefusal = await resolved()
  check(
    'the refused design changes no color the browser paints',
    tokens.every((token) => afterRefusal[token] === before[token]),
    {
      changed: tokens.filter((token) => afterRefusal[token] !== before[token]),
    },
  )
  check(
    'the refused design leaves the palette as it was',
    (await rootState()).palette === beforeState.palette,
    { before: beforeState.palette, after: (await rootState()).palette },
  )

  // The design as Platinum wrote it.
  await field.fill(fixtureText)
  await page.getByRole('button', { name: 'Apply custom appearance' }).click()
  const status = page.locator('.appearance-import [role="status"]')
  await status.waitFor()
  const expectedStatus = `Applied the design "${palette.name}" from Platinum. ${fixture.unsupported.length} effects are not drawn on the web; see the list below.`
  check(
    'Settings says the design was applied and counts what the web does not draw',
    (await status.textContent()) === expectedStatus,
    await status.textContent(),
  )
  const notes = page.getByLabel('Not drawn on the web').locator('li')
  const noteBoxes = await notes.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().height),
  )
  check(
    'every effect the web does not draw is listed, and each line is laid out',
    noteBoxes.length === fixture.unsupported.length &&
      noteBoxes.every((height) => height > 0),
    { listed: noteBoxes.length, expected: fixture.unsupported.length },
  )

  for (const scheme of ['light', 'dark']) {
    await setScheme(scheme)
    const seen = await resolved()
    const matched = matching(seen, scheme)
    check(
      `${scheme}: every token resolves through the stylesheet to the design's color`,
      matched.length === tokens.length,
      {
        matched: matched.length,
        of: tokens.length,
        mismatched: tokens
          .filter((token) => !matched.includes(token))
          .map((token) => ({
            token,
            want: rgb(palette[scheme][token]),
            got: seen[token],
          })),
      },
    )
    const pixel = await groundPixel()
    const want = channels(palette[scheme]['surface-neutral'])
    check(
      `${scheme}: the ground's pixels are the design's surface-neutral`,
      pixel.every((value, index) => Math.abs(value - want[index]) <= 1),
      { pixel, want },
    )
    const state = await rootState()
    check(
      `${scheme}: the popover takes the design's material and the browser draws its backdrop blur`,
      state.palette === 'custom' &&
        state.materialPopover === fixture.overrides.materials.popover &&
        state.popoverBackdrop === `blur(${state.liquidBlur})`,
      { ...state, before: beforeState.popoverBackdrop },
    )
    await page.screenshot({
      path: resolve(output, `applied-${scheme}.png`),
      fullPage: true,
    })
  }
  check('no page or console errors', report.errors.length === 0, report.errors)
} catch (error) {
  report.errors.push(String(error?.stack ?? error))
  check('the scenario ran to the end', false, String(error?.message ?? error))
} finally {
  await browser?.close()
  await server.close()
  rmSync(cacheDir, { recursive: true, force: true })
}

writeFileSync(
  resolve(output, 'report.json'),
  `${JSON.stringify(report, null, 2)}\n`,
)
const failed = report.checks.filter((each) => !each.pass)
console.log(
  `${report.checks.length - failed.length} of ${report.checks.length} checks passed`,
)
process.exit(failed.length === 0 ? 0 : 1)
