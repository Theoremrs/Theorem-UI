// The dark chat's three relationships, measured on the rendered story with the
// real composer and sidebar (recovery, 2026-12-16):
//   field     the sheet falls from its top toward near-black (no flat slab);
//   composer  the composer's body sits within a few levels of the sheet beside
//             it at the same height, and its top edge is no lit rim. The tone
//             is read on the empty new chat, where the backdrop is even: over
//             a transcript the glass shows the text behind it by design
//             (--lg-show), which a plate check must not count;
//   selection exactly one primary row, and the sidebar's highlight rests on it.
// Each is a diagnostic of the owner's live reference, not a beauty score. It
// fails on the regressions it was written for (a flat sheet, a grey composer
// slab with a bright rim, a highlight left on another row), so run it against
// both sides of a change. Read-only: it seeds an isolated browser context.
//
//   ORACLE_BASE=http://localhost:3000 node scripts/design-oracles/review-dark-chat.mjs
import { PNG } from 'pngjs'
import { launchReviewBrowser } from './review-browser.mjs'

const base = process.env.ORACLE_BASE ?? 'http://127.0.0.1:3117'
const story = process.env.ORACLE_STORY ?? 'reading-narrated-long'
const toneStory = process.env.ORACLE_TONE_STORY ?? 'new-chat'
const expectedThread = process.env.ORACLE_THREAD ?? 'thread-narrated-long'
const engine = process.env.ORACLE_ENGINE ?? 'chromium'

const PROFILES = {
  'fresh default': null,
  'expressive stone': {
    state: { preset: 'expressive', overrides: { palette: 'stone' } },
    version: 1,
  },
}

// Thresholds in 8-bit levels, from the supplied references: the live sheet
// falls 29 levels from 10% to 90% height and its composer sits 2 from the
// sheet; the rejected candidate fell 0 and sat 23 above it with a rim 65 above
// its body.
const LIMITS = { fieldFall: 8, composerTone: 8, rimLift: 12, selectionPx: 1 }

const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function sampler(png) {
  const at = (x, y) => {
    const i = (png.width * y + x) << 2
    return [png.data[i], png.data[i + 1], png.data[i + 2]]
  }
  return (x, y, dx = 9, dy = 9) => {
    const pixels = []
    for (let i = x - dx; i <= x + dx; i++)
      for (let j = y - dy; j <= y + dy; j++)
        if (i >= 0 && j >= 0 && i < png.width && j < png.height)
          pixels.push(at(i, j))
    return [0, 1, 2].map((c) => median(pixels.map((p) => p[c])))
  }
}

const browser = await launchReviewBrowser(engine)
const results = []
try {
  for (const [label, saved] of Object.entries(PROFILES)) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
    })
    await context.addInitScript((value) => {
      if (value)
        localStorage.setItem('theorem-ui:appearance', JSON.stringify(value))
    }, saved)
    const page = await context.newPage()
    await page.goto(`${base}/story/${story}`, { waitUntil: 'load' })
    await page.locator('.appearance-composer-box').first().waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(1500)
    await page.mouse.move(0, 0)

    const measure = () =>
      page.evaluate((expected) => {
        const box = document
          .querySelector('.appearance-composer-box')
          .getBoundingClientRect()
        const nav = document.querySelector(
          '[role="navigation"][aria-label="Threads"]',
        )
        const primary = [
          ...(nav?.querySelectorAll('[data-organize-row="primary"]') ?? []),
        ].filter((el) => el.getBoundingClientRect().height > 0)
        const pill = [...(nav?.children ?? [])].find((el) =>
          el.matches('[aria-hidden="true"].bg-selected'),
        )
        const row = primary[0]?.getBoundingClientRect()
        const hl = pill?.getBoundingClientRect()
        const shown =
          !!hl && hl.height > 0 && Number(getComputedStyle(pill).opacity) > 0
        return {
          box: { x: box.x, y: box.y, w: box.width, h: box.height },
          primaryCount: primary.length,
          primaryHref: primary[0]?.getAttribute('href') ?? null,
          expectedHref: `/c/${encodeURIComponent(expected)}`,
          highlightShown: shown,
          offset:
            row && shown
              ? {
                  x: hl.left + hl.width / 2 - row.left - row.width / 2,
                  y: hl.top + hl.height / 2 - row.top - row.height / 2,
                }
              : null,
          state: {
            preset: document.documentElement.dataset.appearancePreset,
            palette: document.documentElement.dataset.palette,
            canvas: document.documentElement.dataset.materialCanvas,
            composer: document.documentElement.dataset.materialComposer,
          },
        }
      }, expectedThread)
    // The geometry and the pixels must describe one layout: measure on both
    // sides of the screenshot and retry until the composer has not moved.
    let geometry
    let png
    for (let attempt = 0; attempt < 6; attempt++) {
      const before = await measure()
      png = PNG.sync.read(await page.screenshot())
      geometry = await measure()
      if (
        Math.abs(before.box.y - geometry.box.y) < 0.25 &&
        Math.abs(before.box.h - geometry.box.h) < 0.25
      )
        break
      await page.waitForTimeout(400)
    }
    const sample = sampler(png)
    const s = png.width / 1440
    const clearX = Math.round(1300 * s)
    const sheetAt = (fraction) =>
      sample(clearX, Math.round(fraction * png.height))
    const fieldFall = luma(sheetAt(0.1)) - luma(sheetAt(0.9))
    const { box } = geometry
    const bodyY = Math.round((box.y + box.h * 0.42) * s)
    const bodyX = Math.round((box.x + box.w / 2) * s)
    const body = sample(bodyX, bodyY)
    // The composer's tone against the sheet beside it, on the even backdrop
    // of the empty new chat.
    const composerTone = await (async () => {
      await page.goto(`${base}/story/${toneStory}`, { waitUntil: 'load' })
      await page.locator('.appearance-composer-box').first().waitFor()
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(1500)
      await page.mouse.move(0, 0)
      const r = await page.evaluate(() => {
        const b = document
          .querySelector('.appearance-composer-box')
          .getBoundingClientRect()
        return { x: b.x, y: b.y, w: b.width, h: b.height }
      })
      const at = sampler(PNG.sync.read(await page.screenshot()))
      const y = Math.round((r.y + r.h * 0.42) * s)
      const inside = at(Math.round((r.x + r.w / 2) * s), y)
      const beside = at(clearX, y)
      return Math.max(...inside.map((v, i) => Math.abs(v - beside[i])))
    })()
    // The top edge's own pixel rows (one CSS pixel at the box's top), wide.
    const topRow = Math.round(box.y * s)
    const edge = Math.max(
      ...Array.from({ length: Math.ceil(s) }, (_, k) =>
        luma(sample(bodyX, topRow + k, Math.round(box.w * s * 0.3), 0)),
      ),
    )
    const rimLift = edge - luma(body)
    const offset = geometry.offset
    const checks = {
      field: {
        value: +fieldFall.toFixed(1),
        pass: fieldFall >= LIMITS.fieldFall,
      },
      composerTone: {
        value: composerTone,
        pass: composerTone <= LIMITS.composerTone,
      },
      composerRim: {
        value: +rimLift.toFixed(1),
        pass: rimLift <= LIMITS.rimLift,
      },
      selection: {
        value: {
          primaryCount: geometry.primaryCount,
          primaryHref: geometry.primaryHref,
          highlightShown: geometry.highlightShown,
          offset: offset && {
            x: +offset.x.toFixed(2),
            y: +offset.y.toFixed(2),
          },
        },
        pass:
          geometry.primaryCount === 1 &&
          geometry.primaryHref === geometry.expectedHref &&
          geometry.highlightShown &&
          Math.abs(offset.x) <= LIMITS.selectionPx &&
          Math.abs(offset.y) <= LIMITS.selectionPx,
      },
    }
    results.push({
      profile: label,
      engine,
      story,
      state: geometry.state,
      checks,
    })
    await context.close()
  }
} finally {
  await browser.close()
}

console.log(JSON.stringify({ base, limits: LIMITS, results }, null, 2))
const failed = results.flatMap((r) =>
  Object.entries(r.checks)
    .filter(([, c]) => !c.pass)
    .map(([name]) => `${r.profile}: ${name}`),
)
if (failed.length) {
  console.error(`FAIL ${failed.join(', ')}`)
  process.exit(1)
}
console.error('PASS')
