// SOURCING: pixelmatch and pngjs (the story oracle's own), structure.mjs's ink-placement diff. The translation
// comparison for ledger row C01, the voice pill (t3code VoiceInputPill.tsx: the capsule and its level waveform),
// in the shape structure.mjs gives the diff stat label: one reader that runs in both pages, one comparison of
// what they saw, one ink diff, and a motion probe run in both pages with the same feed (src/stories/level-feed.ts).
// What the attributed file holds is gated: the capsule (layout kind, full rounding, 1px inset ring) and the
// waveform (24 bars, 2px wide on a 2px gap in a 16px track, right-aligned and clipped, centred origin, a 100ms
// ease-out transition on transform and opacity, the bar history each level sample leaves, reduced motion holding
// every bar still at one height). What the composition around it holds (the recording dot, the elapsed time,
// their order, sizes and colours) comes from another upstream file, so it is recorded, never gated.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { cropPng, inkPlacementImages } from './structure.mjs'

/**
 * Reads every case of the reference sheet as a voice pill: the capsule (the case's root), the waveform (the
 * hidden element whose children are all bars), each bar's computed height scale and opacity, the dot and the
 * elapsed time. Runs in the page, so it is self-contained; colours resolve through a canvas to the sRGB painted.
 */
export function readVoiceSheetInPage() {
  const sheet = document.querySelector('[data-reference-sheet]')
  if (!sheet) return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const rgbOf = (color) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000'
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
    return [r, g, b]
  }
  const hueOf = ([r, g, b]) => {
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    if (max - min < 24) return null
    const d = max - min
    const h =
      max === r
        ? ((g - b) / d) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4
    return Math.round((h * 60 + 360) % 360)
  }
  const round = (n, p = 100) => Math.round(n * p) / p
  const box = (el, origin) => {
    const r = el.getBoundingClientRect()
    return {
      x: round(r.x - (origin?.x ?? 0)),
      y: round(r.y - (origin?.y ?? 0)),
      width: round(r.width),
      height: round(r.height),
    }
  }
  const scaleY = (transform) => {
    if (!transform || transform === 'none') return 1
    const m = /matrix\(([^)]+)\)/.exec(transform)
    return m ? round(Number(m[1].split(',')[3]), 1000) : null
  }
  const sheetBox = sheet.getBoundingClientRect()
  return {
    sheet: box(sheet),
    cases: [...sheet.querySelectorAll('[data-reference-case]')].map((cell) => {
      const name = cell.getAttribute('data-reference-case')
      const root = cell.firstElementChild
      const cellBox = cell.getBoundingClientRect()
      if (!root) return { name, cell: box(cell, sheetBox), root: null }
      const cs = getComputedStyle(root)
      const rootRect = root.getBoundingClientRect()
      // The ring is the inset shadow with a spread: Tailwind stacks several shadows, most of them empty.
      const shadows = cs.boxShadow.split(/,(?![^(]*\))/)
      const ring = Math.max(
        0,
        ...shadows
          .filter((sh) => /inset/.test(sh))
          .map((sh) => Number(/0px 0px 0px ([\d.]+)px/.exec(sh)?.[1] ?? 0)),
      )
      const wave = [...root.querySelectorAll('[aria-hidden]')].find(
        (el) =>
          el.children.length >= 8 &&
          [...el.children].every((c) => c.tagName === 'SPAN'),
      )
      const waveRect = wave?.getBoundingClientRect()
      const bars = wave
        ? [...wave.children].map((bar) => {
            const s = getComputedStyle(bar)
            const r = bar.getBoundingClientRect()
            return {
              x: round(r.x - waveRect.x),
              width: round(r.width),
              visible:
                r.right > waveRect.left + 0.5 && r.left < waveRect.right - 0.5,
              scale: scaleY(s.transform),
              opacity: round(Number(s.opacity), 1000),
              radius: parseFloat(s.borderTopLeftRadius) || 0,
              origin: s.transformOrigin,
              rgb: rgbOf(s.backgroundColor),
            }
          })
        : []
      const barStyle = wave?.firstElementChild
        ? getComputedStyle(wave.firstElementChild)
        : null
      const leaves = [...root.querySelectorAll('*')].filter(
        (el) => el.children.length === 0,
      )
      const dot = leaves.find((el) => {
        const r = el.getBoundingClientRect()
        return (
          el.getAttribute('aria-hidden') !== null &&
          el.parentElement !== wave &&
          r.width > 0 &&
          r.width <= 12 &&
          Math.abs(r.width - r.height) < 0.5
        )
      })
      const timer = [...root.querySelectorAll('*')].find(
        (el) =>
          /^\d+:\d\d$/.test(el.textContent ?? '') &&
          ![...el.children].some((c) => /^\d+:\d\d$/.test(c.textContent ?? '')),
      )
      const ws = wave ? getComputedStyle(wave) : null
      const dotStyle = dot ? getComputedStyle(dot) : null
      const parts = [
        ['dot', dot],
        ['timer', timer],
        ['waveform', wave],
      ]
        .filter(([, el]) => el)
        .map(([part, el]) => [part, el.getBoundingClientRect().x])
        .sort((a, b) => a[1] - b[1])
        .map(([part]) => part)
      return {
        name,
        cell: box(cell, sheetBox),
        root: {
          tag: root.tagName.toLowerCase(),
          display: cs.display,
          align_items: cs.alignItems,
          box: box(root, cellBox),
          radius: parseFloat(cs.borderTopLeftRadius) || 0,
          ring_inset_px: ring,
          box_shadow: cs.boxShadow,
          padding: [
            cs.paddingTop,
            cs.paddingRight,
            cs.paddingBottom,
            cs.paddingLeft,
          ].map(parseFloat),
          gap: parseFloat(cs.columnGap) || 0,
          background: rgbOf(cs.backgroundColor),
        },
        waveform: wave
          ? {
              aria_hidden: wave.getAttribute('aria-hidden'),
              display: ws.display,
              justify_content: ws.justifyContent,
              align_items: ws.alignItems,
              overflow: ws.overflowX,
              gap: parseFloat(ws.columnGap) || 0,
              box: box(wave, rootRect),
              bar_count: bars.length,
              visible_count: bars.filter((b) => b.visible).length,
              transition: barStyle
                ? {
                    property: barStyle.transitionProperty,
                    duration: barStyle.transitionDuration,
                    timing: barStyle.transitionTimingFunction,
                  }
                : null,
              bar_hue: bars[0] ? hueOf(bars[0].rgb) : null,
              bars,
            }
          : null,
        dot: dot
          ? {
              box: box(dot, rootRect),
              rgb: rgbOf(dotStyle.backgroundColor),
              hue: hueOf(rgbOf(dotStyle.backgroundColor)),
              animation: dotStyle.animationName,
            }
          : null,
        timer: timer
          ? {
              text: timer.textContent,
              box: box(timer, rootRect),
              font_variant_numeric: getComputedStyle(timer).fontVariantNumeric,
              rgb: rgbOf(getComputedStyle(timer).color),
            }
          : null,
        status: Boolean(root.querySelector('[role="status"]')),
        order: parts,
      }
    }),
  }
}

const near = (a, b, tol) => Math.abs(a - b) <= tol
/** The visible bars, rightmost first: both waveforms are right-aligned, so the newest sample sits at the right edge. */
const fromRight = (wave) =>
  (wave?.bars ?? []).filter((b) => b.visible).reverse()
const sign = (d) => (Math.abs(d) < 0.005 ? 0 : Math.sign(d))

/**
 * What a translation of the attributed file must keep, case by case. `levels` names the cases fed a level
 * signal: the bar-history claims hold there; a silent case is where Theorem draws its ambient cadence (a gentle
 * drive when the recogniser gives no level), so its history is recorded beside the claims, not gated.
 */
export function compareVoice(ref, ours, { signalled }) {
  const checks = {}
  const failures = {}
  const claim = (name, test, only) => {
    const bad = []
    ref.cases.forEach((r, i) => {
      if (only && !only(r)) return
      const o = ours.cases[i]
      if (!o?.root || !r.root || !r.waveform || !o.waveform || !test(r, o))
        bad.push(r.name)
    })
    checks[name] = bad.length === 0
    if (bad.length) failures[name] = bad
  }
  checks['the same cases, in the same order'] =
    JSON.stringify(ref.cases.map((c) => c.name)) ===
    JSON.stringify(ours.cases.map((c) => c.name))
  checks['the sheet sits at the same origin (±0.5px)'] =
    near(ref.sheet.x, ours.sheet.x, 0.5) && near(ref.sheet.y, ours.sheet.y, 0.5)
  claim('each cell at the reference cell origin and size (±0.5px)', (r, o) =>
    ['x', 'y', 'width', 'height'].every((k) => near(r.cell[k], o.cell[k], 0.5)),
  )
  claim(
    'capsule: the same element and layout kind, centred on the cross axis',
    (r, o) =>
      r.root.tag === o.root.tag &&
      r.root.display === o.root.display &&
      r.root.align_items === o.root.align_items,
  )
  claim(
    'capsule: fully rounded (radius at least half its height) with the reference inset ring width',
    (r, o) =>
      o.root.radius >= o.root.box.height / 2 - 0.5 &&
      r.root.radius >= r.root.box.height / 2 - 0.5 &&
      r.root.ring_inset_px > 0 &&
      o.root.ring_inset_px === r.root.ring_inset_px,
  )
  claim(
    'waveform: hidden from the accessibility tree, a right-aligned clipped flex row centred on the cross axis',
    (r, o) =>
      [
        'aria_hidden',
        'display',
        'justify_content',
        'align_items',
        'overflow',
      ].every((k) =>
        k === 'aria_hidden'
          ? o.waveform[k] !== null && o.waveform[k] !== 'false'
          : o.waveform[k] === r.waveform[k],
      ),
  )
  claim(
    'waveform: the same bar count, track height and gap (±0.5px)',
    (r, o) =>
      o.waveform.bar_count === r.waveform.bar_count &&
      near(o.waveform.box.height, r.waveform.box.height, 0.5) &&
      near(o.waveform.gap, r.waveform.gap, 0.5),
  )
  claim(
    'bars: the reference width (±0.25px), fully rounded, scaled about the centre',
    (r, o) =>
      o.waveform.bars.every(
        (b, i) =>
          near(b.width, r.waveform.bars[i].width, 0.25) &&
          b.radius >= b.width / 2 &&
          b.origin === r.waveform.bars[i].origin,
      ),
  )
  claim(
    'reduced motion: the bars transition nothing, as the reference',
    (r, o) =>
      r.waveform.transition?.property === 'none' &&
      o.waveform.transition?.property === 'none',
  )
  claim(
    'bars: a neutral ink, as the reference (no hue)',
    (r, o) => r.waveform.bar_hue === null && o.waveform.bar_hue === null,
  )
  claim(
    'reduced motion: every bar held at one height',
    (r, o) =>
      new Set(r.waveform.bars.map((b) => b.scale)).size === 1 &&
      new Set(o.waveform.bars.map((b) => b.scale)).size === 1,
  )
  claim(
    'bar history: each visible bar, read from the right, brighter or dimmer than its neighbour as the reference is',
    (r, o) => {
      const a = fromRight(r.waveform)
      const b = fromRight(o.waveform)
      const n = Math.min(a.length, b.length)
      for (let k = 1; k < n; k++)
        if (
          sign(a[k].opacity - a[k - 1].opacity) !==
          sign(b[k].opacity - b[k - 1].opacity)
        )
          return false
      return n > 0
    },
    (r) => signalled.has(r.name),
  )
  claim(
    'elapsed time: the same text, in tabular numbers',
    (r, o) =>
      o.timer?.text === r.timer?.text &&
      /tabular-nums/.test(o.timer?.font_variant_numeric ?? '') &&
      /tabular-nums/.test(r.timer?.font_variant_numeric ?? ''),
  )
  claim('a status region is present', (r, o) => r.status && o.status)

  // Recorded, not gated: what the composition around the attributed file draws, and the token-level values.
  const recorded = ref.cases.map((r, i) => {
    const o = ours.cases[i]
    const a = fromRight(r.waveform)
    const b = fromRight(o?.waveform)
    const n = Math.min(a.length, b.length)
    return {
      case: r.name,
      order: { reference: r.order, ours: o?.order },
      capsule: {
        reference: {
          box: r.root?.box,
          padding: r.root?.padding,
          gap: r.root?.gap,
        },
        ours: {
          box: o?.root?.box,
          padding: o?.root?.padding,
          gap: o?.root?.gap,
        },
      },
      dot: { reference: r.dot, ours: o?.dot },
      timer_box: { reference: r.timer?.box, ours: o?.timer?.box },
      waveform_width: {
        reference: r.waveform?.box.width,
        ours: o?.waveform?.box.width,
      },
      visible_bars: {
        reference: r.waveform?.visible_count,
        ours: o?.waveform?.visible_count,
      },
      reduced_motion_scale: {
        reference: r.waveform?.bars[0]?.scale,
        ours: o?.waveform?.bars[0]?.scale,
      },
      opacity_from_right: {
        reference: a.slice(0, n).map((x) => x.opacity),
        ours: b.slice(0, n).map((x) => x.opacity),
      },
    }
  })
  return { checks, failures, recorded }
}

/** Per case, the visible waveform of each image, right-aligned to the narrower one, 20px tall about its centre. */
export function waveformRegions(ref, ours) {
  return ref.cases
    .map((r, i) => {
      const o = ours.cases[i]
      if (!r.waveform || !o?.waveform) return null
      const at = (c, sheet) => {
        const vis = c.waveform.bars.filter((b) => b.visible)
        const left = Math.min(...vis.map((b) => b.x))
        const right = Math.max(...vis.map((b) => b.x + b.width))
        const x = sheet.x + c.cell.x + c.root.box.x + c.waveform.box.x
        const cy =
          sheet.y +
          c.cell.y +
          c.root.box.y +
          c.waveform.box.y +
          c.waveform.box.height / 2
        return { left: x + left, right: x + right, cy }
      }
      const a = at(r, ref.sheet)
      const b = at(o, ours.sheet)
      const width = Math.floor(Math.min(a.right - a.left, b.right - b.left))
      return {
        case: r.name,
        reference: { x: a.right - width, y: a.cy - 10, width, height: 20 },
        ours: { x: b.right - width, y: b.cy - 10, width, height: 20 },
      }
    })
    .filter(Boolean)
}

/** Stacks images of one width (or pads to the widest) top to bottom. */
function stack(images) {
  const width = Math.max(...images.map((p) => p.width))
  const height = images.reduce((s, p) => s + p.height + 2, 0)
  const out = new PNG({ width, height })
  out.data.fill(16)
  let y = 0
  for (const p of images) {
    for (let row = 0; row < p.height; row++)
      p.data.copy(
        out.data,
        (y + row) * width * 4,
        row * p.width * 4,
        (row + 1) * p.width * 4,
      )
    y += p.height + 2
  }
  return out
}

/** Ink placement over the waveforms only: each case's visible bars, right-aligned, both images. */
export function waveformInk(
  refPng,
  renderPng,
  regions,
  { radius, threshold, heatPath },
) {
  const per = regions.map((r) => {
    const { stats, heat } = inkPlacementImages(
      cropPng(refPng, r.reference),
      cropPng(renderPng, r.ours),
      { radius, threshold },
    )
    return { case: r.case, stats, heat }
  })
  if (heatPath && per.length)
    writeFileSync(heatPath, PNG.sync.write(stack(per.map((p) => p.heat))))
  const sum = (f) => per.reduce((s, p) => s + f(p.stats), 0)
  return {
    radius,
    regions,
    missing: sum((s) => s.off_placement.missing),
    extra: sum((s) => s.off_placement.extra),
    ink_pixels: {
      reference: sum((s) => s.ink_pixels.reference),
      render: sum((s) => s.ink_pixels.render),
    },
    per_case: per.map((p) => ({
      case: p.case,
      off_placement: p.stats.off_placement,
      ink_pixels: p.stats.ink_pixels,
    })),
  }
}

/**
 * The motion probe, run on a fresh page of `url` in a context with `reducedMotion`: the animations that run
 * over 400ms (named by animation or transitioned property, and by part: a waveform bar or another element),
 * two frames 400ms apart (pixels that differ inside the waveforms and elsewhere), and each bar's height scale in
 * either frame. With `settled`, the page is loaded without `?live`, and the probe returns the sheet's readback
 * once the feed has stopped.
 */
export async function probeMotion(
  browser,
  url,
  { viewport, clip, colorScheme, reducedMotion, ready, settled = false },
) {
  const context = await browser.newContext({
    viewport,
    colorScheme,
    reducedMotion,
    deviceScaleFactor: 1,
  })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)))
    const target = new URL(url)
    if (!settled) target.searchParams.set('live', '')
    await page.goto(target.href, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector(ready, { state: 'attached', timeout: 90_000 })
    await page.waitForTimeout(800)
    if (settled)
      return {
        reducedMotion,
        sheet: await page.evaluate(readVoiceSheetInPage),
        errors,
      }
    const names = await page.evaluate(async () => {
      const seen = new Set()
      const end = performance.now() + 400
      while (performance.now() < end) {
        for (const a of document.getAnimations()) {
          const t = a.effect?.target
          const bar =
            t?.parentElement &&
            t.parentElement.children.length >= 8 &&
            t.parentElement.hasAttribute('aria-hidden')
          const name =
            a.animationName ??
            a.transitionProperty ??
            a.id ??
            a.constructor.name
          seen.add(
            `${bar ? 'waveform bar' : (t?.getAttribute('aria-hidden') !== null ? 'hidden ' : '') + (t?.tagName?.toLowerCase() ?? '?')}: ${name}`,
          )
        }
        await new Promise((r) => requestAnimationFrame(r))
      }
      return [...seen].sort()
    })
    const scales = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[data-reference-case]')].map((cell) => {
          const wave = [...cell.querySelectorAll('[aria-hidden]')].find(
            (el) => el.children.length >= 8,
          )
          return [...(wave?.children ?? [])].map((b) => {
            const m = /matrix\(([^)]+)\)/.exec(getComputedStyle(b).transform)
            return m ? Math.round(Number(m[1].split(',')[3]) * 1000) / 1000 : 1
          })
        }),
      )
    const waves = await page.evaluate(() =>
      [...document.querySelectorAll('[data-reference-case]')].map((cell) => {
        const wave = [...cell.querySelectorAll('[aria-hidden]')].find(
          (el) => el.children.length >= 8,
        )
        const r = wave.getBoundingClientRect()
        return { x: r.x, y: r.y, width: r.width, height: r.height }
      }),
    )
    const scalesA = await scales()
    const first = PNG.sync.read(await page.screenshot({ clip }))
    await page.waitForTimeout(400)
    const second = PNG.sync.read(await page.screenshot({ clip }))
    const scalesB = await scales()
    const out = new PNG({ width: first.width, height: first.height })
    pixelmatch(first.data, second.data, out.data, first.width, first.height, {
      threshold: 0.05,
      diffMask: true,
    })
    let inWave = 0
    let elsewhere = 0
    for (let y = 0; y < out.height; y++)
      for (let x = 0; x < out.width; x++) {
        const o = (y * out.width + x) * 4
        if (out.data[o + 3] === 0) continue
        const inside = waves.some(
          (w) =>
            x >= w.x - 1 &&
            x <= w.x + w.width + 1 &&
            y >= w.y - 1 &&
            y <= w.y + w.height + 1,
        )
        if (inside) inWave++
        else elsewhere++
      }
    const heights = (s) => s.map((bars) => [...new Set(bars)])
    return {
      reducedMotion,
      names,
      moved: { waveform: inWave, elsewhere },
      bar_heights_changed: JSON.stringify(scalesA) !== JSON.stringify(scalesB),
      distinct_bar_heights: {
        first: heights(scalesA),
        second: heights(scalesB),
      },
      frames: { first, second },
      errors,
    }
  } finally {
    await context.close()
  }
}

/** The probe's record without its frames (those are written as files). */
export const motionRecord = ({ frames, ...rest }) => rest

/**
 * The motion claims, reference against ours. `declared` lists animations Theorem adds by decision (each named
 * with its reason in the row); every other name must match the reference's.
 */
export function compareMotion(ref, ours, declared = []) {
  const extra = declared.map((d) => d.name)
  const names = (m) => m.names.filter((n) => !extra.includes(n))
  const signal = (sheet, settledRef) =>
    sheet.cases.map((c, i) => ({
      case: c.name,
      from_right: fromRight(c.waveform).map((b) => b.scale),
      reference: fromRight(settledRef.cases[i]?.waveform).map((b) => b.scale),
    }))
  const history = signal(ours.settled.sheet, ref.settled.sheet)
  return {
    checks: {
      'motion: at no preference, the same animations run as in the reference (declared additions aside)':
        JSON.stringify(names(ours.live)) === JSON.stringify(ref.live.names) &&
        ref.live.names.length > 0,
      'motion: at no preference, two frames 400ms apart differ inside the waveform, as in the reference':
        ref.live.moved.waveform > 0 && ours.live.moved.waveform > 0,
      'motion: under reduced motion, no animation runs, as in the reference':
        ref.reduce.names.length === 0 && ours.reduce.names.length === 0,
      'motion: under reduced motion, bar heights never change and are one height':
        !ours.reduce.bar_heights_changed &&
        ours.reduce.distinct_bar_heights.first.every((h) => h.length === 1) &&
        !ref.reduce.bar_heights_changed,
      'motion: at no preference, the bars transition the reference properties for its duration and easing':
        ref.settled.sheet.cases.every(
          (c, i) =>
            c.waveform?.transition?.property !== 'none' &&
            JSON.stringify(
              ours.settled.sheet.cases[i]?.waveform?.transition,
            ) === JSON.stringify(c.waveform?.transition),
        ),
    },
    history,
  }
}

/** The settled bar heights at no preference, read from the right, equal to the reference's where a signal fed them. */
export function historyCheck(history, signalled) {
  const bad = history
    .filter((h) => signalled.has(h.case))
    .filter((h) => {
      const n = Math.min(h.from_right.length, h.reference.length)
      return (
        n === 0 ||
        h.from_right
          .slice(0, n)
          .some((s, k) => Math.abs(s - h.reference[k]) > 0.01)
      )
    })
    .map((h) => h.case)
  return {
    name: 'motion: at no preference, once the feed stops, each visible bar has the reference height (scaleY ±0.01), read from the right',
    ok: bad.length === 0,
    bad,
  }
}

/**
 * The story oracle's scenario for the voice pill (registered in scripts/story-oracle-code.mjs): the structural
 * comparison against the sidecar's readback, ink placement over the waveforms, and the motion probe in our page
 * against the sidecar's. Writes oracle.json, ink-placement.png and the motion frames into the evidence folder.
 */
export function voicePillScenario({ EVIDENCE, renderPath, listed }) {
  return async (page) => {
    const id = new URL(page.url()).pathname.split('/').pop()
    const story = listed().find((s) => s.id === id)
    if (!story?.reference) throw new Error(`${id}: no reference`)
    const refPath = join(EVIDENCE, 'refs', story.reference)
    const sidecar = JSON.parse(
      readFileSync(refPath.replace(/\.png$/, '.json'), 'utf8'),
    )
    const ours = await page.evaluate(readVoiceSheetInPage)
    if (!ours) return { 'the story draws the reference sheet': false }
    const signalled = new Set(
      sidecar.fixture.value.cases
        .filter((c) => c.props.levels.length > 0)
        .map((c) => c.name),
    )
    const compared = compareVoice(sidecar.structure, ours, { signalled })
    const render = renderPath(story.id)
    await page.screenshot({
      path: render,
      clip: { x: 0, y: 0, ...story.viewport },
    })
    const dir = join(EVIDENCE, story.evidenceDir ?? story.id)
    mkdirSync(join(dir, 'motion'), { recursive: true })
    const regions = waveformRegions(sidecar.structure, ours)
    const ink = waveformInk(
      PNG.sync.read(readFileSync(refPath)),
      PNG.sync.read(readFileSync(render)),
      regions,
      {
        radius: sidecar.ink_radius,
        threshold: story.tolerance?.threshold ?? 0.2,
        heatPath: join(dir, 'ink-placement.png'),
      },
    )
    const perceptual = (() => {
      const a = PNG.sync.read(readFileSync(refPath))
      const b = PNG.sync.read(readFileSync(render))
      const n = pixelmatch(a.data, b.data, null, a.width, a.height, {
        threshold: story.tolerance?.threshold ?? 0.2,
      })
      return {
        threshold: story.tolerance?.threshold ?? 0.2,
        differing: n,
        share: n / (a.width * a.height),
      }
    })()

    // Motion, in our page, as the lever probed the reference.
    const browser = page.context().browser()
    const container = sidecar.container
    const opts = {
      viewport: container.viewport,
      clip: container.clip,
      colorScheme: container.colorScheme,
      ready: '[data-story-ready]',
    }
    const url = page.url().split('?')[0]
    const live = await probeMotion(browser, url, {
      ...opts,
      reducedMotion: 'no-preference',
    })
    const reduce = await probeMotion(browser, url, {
      ...opts,
      reducedMotion: 'reduce',
    })
    const settled = await probeMotion(browser, url, {
      ...opts,
      reducedMotion: 'no-preference',
      settled: true,
    })
    for (const [name, probe] of [
      ['live', live],
      ['reduce', reduce],
    ]) {
      writeFileSync(
        join(dir, 'motion', `ours-${name}-a.png`),
        PNG.sync.write(probe.frames.first),
      )
      writeFileSync(
        join(dir, 'motion', `ours-${name}-b.png`),
        PNG.sync.write(probe.frames.second),
      )
    }
    const motion = compareMotion(
      sidecar.motion,
      { live, reduce, settled },
      sidecar.motion.declared,
    )
    const history = historyCheck(motion.history, signalled)

    const budget = sidecar.ink_budget_pixels
    const inkClaim = `ink placement over the waveforms: at most ${budget} px fall where the other image has no ink within ${ink.radius} px`
    const checks = {
      ...compared.checks,
      [inkClaim]: ink.missing + ink.extra <= budget,
      ...motion.checks,
      [history.name]: history.ok,
    }
    const failures = {
      ...compared.failures,
      ...(history.ok ? {} : { [history.name]: history.bad }),
    }
    const record = {
      story: story.id,
      reference: `docs/plans/evidence/refs/${story.reference}`,
      reference_sha256: createHash('sha256')
        .update(readFileSync(refPath))
        .digest('hex'),
      source_url: sidecar.source_url,
      tolerance: story.tolerance ?? null,
      checks,
      failures,
      recorded: compared.recorded,
      readback: ours,
      ink,
      ink_budget_pixels: budget,
      perceptual,
      motion: {
        declared: sidecar.motion.declared,
        reference: { live: sidecar.motion.live, reduce: sidecar.motion.reduce },
        ours: { live: motionRecord(live), reduce: motionRecord(reduce) },
        history: motion.history,
      },
    }
    writeFileSync(
      join(dir, 'oracle.json'),
      `${JSON.stringify(record, null, 2)}\n`,
    )
    console.error(
      `${story.id}: perceptual ${(perceptual.share * 100).toFixed(2)}% at ${perceptual.threshold}; waveform ink off-placement ${ink.missing + ink.extra} px at radius ${ink.radius}; motion names ours ${JSON.stringify(live.names)} vs reference ${JSON.stringify(sidecar.motion.live.names)}; moved in waveform ${live.moved.waveform} vs ${sidecar.motion.live.moved.waveform}`,
    )
    return checks
  }
}
