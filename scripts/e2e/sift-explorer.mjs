// Mounted browser smoke for @nteract/sift@0.8.0 + @nteract/sift-csv@0.4.0
// integration on GenerativeTable (`ui.present`) and CsvPanel (`builtinHandlers`).
//
//   bun run e2e:sift            against Vite dev server
//   bun run e2e:sift --built    against production Vite build (verifies ?url WASM + lazy chunk)
import assert from 'node:assert/strict'
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import { servePage } from './harness.mjs'

// Stubs the unused sibling lazy `./interactive-view` export in generative-ui.tsx
// (Observable/terminal/TanStack Start View, never rendered by this Table smoke)
// so standalone Vite dev and `--built` production bundling stay scoped to
// GenerativeTable, CsvPanel, styles.css, and real @nteract/sift + WASM.
const unrelatedSiblingStub = {
  name: 'e2e:unrelated-sibling-stub',
  enforce: 'pre',
  resolveId(id, importer) {
    if (
      id === './interactive-view' &&
      importer?.endsWith('generative-ui.tsx')
    ) {
      return '\0e2e-stub:interactive-view'
    }
  },
  load(id) {
    if (id === '\0e2e-stub:interactive-view') {
      return 'export const InteractiveView = () => null;\n'
    }
  },
}

const pageServer = await servePage('sift-explorer', [
  unrelatedSiblingStub,
  tailwindcss(),
  viteReact(),
])
const browser = await chromium.launch()

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 960 },
  })
  const page = await context.newPage()

  const pageErrors = []
  const consoleErrors = []
  const wasmRequests = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('response', (res) => {
    if (res.url().includes('.wasm')) {
      wasmRequests.push({ url: res.url(), status: res.status() })
    }
  })

  await page.goto(pageServer.url, { waitUntil: 'networkidle' })

  // 1. Lightweight initial render: ZERO WASM fetched, small table has no Explore toggle.
  await page.locator('#small-table [data-slot="data-table"]').waitFor()
  await page.locator('#large-table [data-slot="data-table"]').waitFor()
  await page.locator('#csv-valid tbody tr').first().waitFor()

  assert.equal(
    await page.locator('#small-table [data-slot="generative-table-mode"]').count(),
    0,
    'small table must not render Explore toolbar',
  )
  assert.equal(
    wasmRequests.length,
    0,
    `expected zero WASM requests before Explore click, got ${JSON.stringify(wasmRequests)}`,
  )
  assert.equal(
    await page.locator('.sift-root').count(),
    0,
    'expected zero .sift-root mounts before Explore click',
  )

  // 2. Click Explore on 12-row GenerativeTable: lazy-loads both WASM modules and mounts Sift.
  await page
    .locator('#large-table [data-slot="generative-table-mode"] button', {
      hasText: 'Explore',
    })
    .click()

  try {
    await page.locator('#large-table .sift-root .sift-row').first().waitFor({
      timeout: 15_000,
    })
  } catch (err) {
    const html = await page.locator('#large-table').innerHTML()
    console.error('DEBUG #large-table HTML:', html.slice(0, 1000))
    console.error('DEBUG wasmRequests:', wasmRequests)
    console.error('DEBUG pageErrors:', pageErrors)
    console.error('DEBUG consoleErrors:', consoleErrors)
    throw err
  }
  assert.ok(
    wasmRequests.some((r) => r.url.includes('sift_csv_wasm') && r.status === 200),
    `expected sift_csv_wasm fetch after Explore click, got ${JSON.stringify(wasmRequests)}`,
  )
  assert.ok(
    wasmRequests.some((r) => r.url.includes('sift_wasm') && r.status === 200),
    `expected sift_wasm fetch after Explore click, got ${JSON.stringify(wasmRequests)}`,
  )

  const initialSiftRows = await page.locator('#large-table .sift-row').count()
  assert.equal(initialSiftRows, 12, `expected 12 rows in Sift, got ${initialSiftRows}`)

  // 3. Theme token bridge verification in light and .dark modes.
  const lightTokens = await page.evaluate(() => {
    const root = document.querySelector('#large-table .sift-root')
    const rootStyle = getComputedStyle(document.documentElement)
    const siftStyle = root ? getComputedStyle(root) : null
    return {
      siftColorBg: rootStyle.getPropertyValue('--sift-color-bg').trim(),
      siftAccent: rootStyle.getPropertyValue('--sift-color-accent').trim(),
      computedBg: siftStyle?.backgroundColor ?? '',
      computedColor: siftStyle?.color ?? '',
    }
  })
  assert.ok(lightTokens.siftColorBg.length > 0, '--sift-color-bg must be defined on :root')
  assert.ok(lightTokens.siftAccent.length > 0, '--sift-color-accent must be defined on :root')

  await page.evaluate(() => document.documentElement.classList.add('dark'))
  const darkTokens = await page.evaluate(() => {
    const root = document.querySelector('#large-table .sift-root')
    const siftStyle = root ? getComputedStyle(root) : null
    return {
      computedBg: siftStyle?.backgroundColor ?? '',
      computedColor: siftStyle?.color ?? '',
    }
  })
  assert.notEqual(
    darkTokens.computedBg,
    lightTokens.computedBg,
    `expected .dark mode to change Sift background (${lightTokens.computedBg} vs ${darkTokens.computedBg})`,
  )
  await page.evaluate(() => document.documentElement.classList.remove('dark'))

  // 4. Interactive Sift filter semantics: click Active boolean bar, verify filtered rows + summary, then clear.
  const boolBar = page
    .locator('#large-table .sift-bool-true.sift-bool-clickable')
    .first()
  await boolBar.waitFor()
  await boolBar.click()

  await page.locator('#large-table [data-slot="sift-filter-summary"]').waitFor()
  const filterSummary = await page
    .locator('#large-table [data-slot="sift-filter-summary"]')
    .textContent()
  assert.ok(
    filterSummary && filterSummary.includes('Active is true'),
    `expected Sift filter summary "Active is true", got ${filterSummary}`,
  )
  const statusText = await page
    .locator('#large-table [data-slot="sift-explorer-status"]')
    .textContent()
  assert.ok(
    statusText && statusText.includes('6 of 12 rows'),
    `expected Sift status "6 of 12 rows", got ${statusText}`,
  )
  const visibleFilteredRows = await page
    .locator('#large-table .sift-row >> visible=true')
    .count()
  assert.equal(
    visibleFilteredRows,
    6,
    `expected 6 visible rows matching Active=true (half of 12), got ${visibleFilteredRows}`,
  )

  // Clear filter via Sift's native filter pill x button.
  await page.locator('#large-table .sift-filter-pill-x').first().click()
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('#large-table .sift-row')].filter(
        (el) => getComputedStyle(el).display !== 'none',
      ).length === 12,
  )

  // Also verify Region category popover opens as a body-portaled .sift-root overlay.
  await page
    .locator('#large-table .sift-th[data-col="1"] .sift-cat-summary-trigger')
    .click()
  const popoverCount = await page.locator('body > [data-radix-popper-content-wrapper] .sift-root').count()
  assert.ok(popoverCount >= 1, 'expected body-portaled .sift-root category popover')
  await page.keyboard.press('Escape')

  // 5. Interactive Sift sort: click Cost column header.
  await page.locator('#large-table .sift-th[data-col="2"] .sift-th-top').click()
  await page.locator('#large-table [data-slot="sift-sort-summary"]').waitFor()
  const sortSummary = await page
    .locator('#large-table [data-slot="sift-sort-summary"]')
    .textContent()
  assert.ok(
    sortSummary && sortSummary.includes('Cost'),
    `expected Sift sort summary for Cost, got ${sortSummary}`,
  )

  // 6. Roundtrip back to lightweight DataTable preserves original formatted data untouched.
  await page
    .locator('#large-table [data-slot="generative-table-mode"] button', {
      hasText: 'Table',
    })
    .click()
  await page.locator('#large-table [data-slot="data-table"]').waitFor()
  const tableText = await page.locator('#large-table').textContent()
  assert.ok(tableText?.includes('$1.25'), 'formatted currency preserved on return to Table')
  assert.ok(tableText?.includes('model-12'), 'all original rows preserved on return to Table')

  // 7. CsvPanel valid TSV Explore mode loads Sift cleanly and returns to lightweight table.
  await page
    .locator('#csv-valid [data-slot="csv-panel-mode"] button', {
      hasText: 'Explore',
    })
    .click()
  await page.locator('#csv-valid .sift-root .sift-row').first().waitFor({
    timeout: 15_000,
  })
  assert.equal(
    await page.locator('#csv-valid .sift-row >> visible=true').count(),
    6,
  )
  await page
    .locator('#csv-valid [data-slot="csv-panel-mode"] button', {
      hasText: 'Table',
    })
    .click()
  await page.locator('#csv-valid tbody tr').first().waitFor()

  // 8. CsvPanel malformed ragged CSV refuses cleanly in Sift and falls back without crashing.
  await page
    .locator('#csv-broken [data-slot="csv-panel-mode"] button', {
      hasText: 'Explore',
    })
    .click()
  await page.locator('#csv-broken [data-slot="sift-explorer-error"]').waitFor({
    timeout: 10_000,
  })
  await page
    .locator('#csv-broken [data-slot="sift-explorer-error"] button', {
      hasText: 'Return to lightweight table',
    })
    .click()
  await page.locator('#csv-broken tbody tr').first().waitFor()

  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`)
  console.log(
    `PASS e2e:sift (${pageServer.built ? 'built' : 'dev'}): lazy WASM verified (${wasmRequests.length} fetches after Explore), 12->6->12 filter/clear, body-portaled popover, sort, light/dark theme tokens, DataTable roundtrip, TSV Explore, ragged CSV graceful fallback`,
  )
} finally {
  await browser.close()
  await pageServer.close()
}
