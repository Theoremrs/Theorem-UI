// SOURCING: pixelmatch and pngjs (already the story oracle's perceptual diff, scripts/story-oracle.mjs). The
// translation-lane comparison for a component drawn on the shared reference sheet (src/stories/reference-sheet.tsx):
// one reader that runs in both pages (the upstream harness at the pin, and our story), one comparison of what the
// two readers saw, and one ink-placement diff of the two screenshots. A translation re-expresses the upstream in
// Theorem's tokens, so colour, face and surface differ by design; what must not differ is the structure (cells,
// layout kind, column tracks in ch, gaps, alignment, text, sign order, colour role) and where ink falls.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

/**
 * Reads every case of the reference sheet: its cell, the component's root element and that root's children.
 * Runs in the page, so it is self-contained. Colours are resolved through a canvas, so an oklch() or
 * color-mix() token reads as the sRGB it paints.
 */
export function readSheetInPage() {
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
    if (max === min) return null
    const d = max - min
    const h =
      max === r
        ? ((g - b) / d) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4
    return Math.round((h * 60 + 360) % 360)
  }
  const round = (n) => Math.round(n * 100) / 100
  const box = (el, origin) => {
    const r = el.getBoundingClientRect()
    return {
      x: round(r.x - (origin?.x ?? 0)),
      y: round(r.y - (origin?.y ?? 0)),
      width: round(r.width),
      height: round(r.height),
    }
  }
  /** Width of a probe set in `el`'s own font: `1ch`, or a run of text. */
  const probe = (el, css, text = '') => {
    const p = document.createElement('span')
    p.style.cssText = `position:absolute;visibility:hidden;white-space:pre;${css}`
    p.textContent = text
    el.appendChild(p)
    const w = p.getBoundingClientRect().width
    p.remove()
    return w
  }
  const sheetBox = sheet.getBoundingClientRect()
  return {
    sheet: box(sheet),
    cases: [...sheet.querySelectorAll('[data-reference-case]')].map((cell) => {
      const root = cell.firstElementChild
      const cellBox = cell.getBoundingClientRect()
      if (!root)
        return {
          name: cell.getAttribute('data-reference-case'),
          cell: box(cell, sheetBox),
          root: null,
          children: [],
        }
      const cs = getComputedStyle(root)
      const ch = probe(root, 'width:1ch')
      const rootBox = root.getBoundingClientRect()
      const children = [...root.children].map((child) => {
        const c = getComputedStyle(child)
        const text = child.textContent
        const rgb = rgbOf(c.color)
        return {
          tag: child.tagName.toLowerCase(),
          text,
          aria_hidden: child.getAttribute('aria-hidden'),
          rgb,
          hue: hueOf(rgb),
          monospace:
            Math.abs(
              probe(child, '', 'iiiiiiiiii') - probe(child, '', 'MMMMMMMMMM'),
            ) < 0.5,
          font_family: c.fontFamily,
          box: box(child, rootBox),
        }
      })
      return {
        name: cell.getAttribute('data-reference-case'),
        cell: box(cell, sheetBox),
        root: {
          tag: root.tagName.toLowerCase(),
          role: root.getAttribute('role'),
          aria_label: root.getAttribute('aria-label'),
          display: cs.display,
          ch: round(ch),
          grid_columns_ch: cs.display.includes('grid')
            ? cs.gridTemplateColumns
                .split(' ')
                .map((v) => round(parseFloat(v) / ch))
            : null,
          column_gap: round(parseFloat(cs.columnGap) || 0),
          text_align: cs.textAlign,
          vertical_align: cs.verticalAlign,
          font_variant_numeric: cs.fontVariantNumeric,
          box: box(root, cellBox),
        },
        children,
      }
    }),
  }
}

const near = (a, b, tol) => Math.abs(a - b) <= tol
const hueDistance = (a, b) => {
  if (a === null || b === null) return a === b ? 0 : 180
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

/**
 * What a translation must keep, case by case. Each check is one claim over every case; `failures` names the
 * cases that broke it. Geometry in px is measured and returned, never gated here: the faces differ by design.
 */
export function compareStructure(ref, ours, { hueTolerance = 45 } = {}) {
  const checks = {}
  const failures = {}
  const claim = (name, test) => {
    const bad = []
    ref.cases.forEach((r, i) => {
      const o = ours.cases[i]
      if (!o || !r.root || !o.root || !test(r, o)) bad.push(r.name)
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
    'the root has the same element, role and layout kind (display)',
    (r, o) =>
      r.root.tag === o.root.tag &&
      r.root.role === o.root.role &&
      r.root.display === o.root.display,
  )
  claim(
    'grid column tracks equal in ch of the root (aligned: 4ch 4ch)',
    (r, o) =>
      JSON.stringify(r.root.grid_columns_ch) ===
      JSON.stringify(o.root.grid_columns_ch),
  )
  claim('the gap between the counts is equal (±0.5px)', (r, o) =>
    near(r.root.column_gap, o.root.column_gap, 0.5),
  )
  claim(
    'the same text alignment, vertical alignment and tabular numbers',
    (r, o) =>
      r.root.text_align === o.root.text_align &&
      r.root.vertical_align === o.root.vertical_align &&
      r.root.font_variant_numeric === o.root.font_variant_numeric,
  )
  claim(
    'the same signed counts, in the same order, each hidden from the accessibility tree',
    (r, o) =>
      JSON.stringify(r.children.map((c) => [c.tag, c.text, c.aria_hidden])) ===
      JSON.stringify(o.children.map((c) => [c.tag, c.text, c.aria_hidden])),
  )
  claim(
    'each count is set in a monospace face where the reference is',
    (r, o) =>
      r.children.every(
        (c, i) => o.children[i] && c.monospace === o.children[i].monospace,
      ),
  )
  claim(
    `each count plays the reference colour role (hue within ${hueTolerance} degrees)`,
    (r, o) =>
      r.children.every(
        (c, i) =>
          o.children[i] &&
          hueDistance(c.hue, o.children[i].hue) <= hueTolerance,
      ),
  )
  claim(
    'the counts read left to right in the reference order, on one line (±1px)',
    (r, o) => {
      const order = (cs) =>
        cs
          .map((c, i) => [c.box.x, i])
          .sort((a, b) => a[0] - b[0])
          .map(([, i]) => i)
          .join(',')
      const oneLine = (cs) =>
        cs.every((c) =>
          near(
            c.box.y + c.box.height / 2,
            cs[0].box.y + cs[0].box.height / 2,
            1,
          ),
        )
      return order(r.children) === order(o.children) && oneLine(o.children)
    },
  )
  claim('the summary label names both counts, in the same order', (r, o) => {
    const numbers = (s) => (s ?? '').match(/\d+/g)?.join(',') ?? ''
    return (
      Boolean(o.root.aria_label) &&
      numbers(r.root.aria_label) === numbers(o.root.aria_label)
    )
  })

  // Measured, not gated: how far each count lands from the reference, and the root ch each page's face gives.
  const deltas = ref.cases
    .flatMap((r, i) =>
      (r.children ?? []).map((c, j) => {
        const o = ours.cases[i]?.children?.[j]
        return o
          ? {
              case: r.name,
              child: j,
              dx: o.box.x - c.box.x,
              dy: o.box.y - c.box.y,
              dw: o.box.width - c.box.width,
              dh: o.box.height - c.box.height,
            }
          : null
      }),
    )
    .filter(Boolean)
  const max = (k) => Math.max(0, ...deltas.map((d) => Math.abs(d[k])))
  const ch = {
    reference: ref.cases[0]?.root?.ch ?? null,
    ours: ours.cases[0]?.root?.ch ?? null,
  }
  const labels = ref.cases
    .map((r, i) => ({
      case: r.name,
      reference: r.root?.aria_label,
      ours: ours.cases[i]?.root?.aria_label,
    }))
    .filter((l) => l.reference !== l.ours)
  return {
    checks,
    failures,
    geometry: {
      max_abs_px: {
        dx: max('dx'),
        dy: max('dy'),
        dw: max('dw'),
        dh: max('dh'),
      },
      root_ch_px: ch,
      deltas,
    },
    label_differences: labels,
  }
}

/** The largest displacement the declared face difference alone can cause: `tracks` ch-wide tracks of the root, plus 1px of anti-aliasing. */
export function faceRadius(ref, ours, tracks) {
  const a = ref.cases[0]?.root?.ch ?? 0
  const b = ours.cases[0]?.root?.ch ?? 0
  return Math.ceil(tracks * Math.abs(a - b) + 1)
}

function inkMask(png, threshold) {
  const { width, height, data } = png
  // The surface is the median of the border pixels; a pixel is ink when any channel is `threshold` off it.
  const border = []
  for (let x = 0; x < width; x++)
    border.push((0 * width + x) * 4, ((height - 1) * width + x) * 4)
  for (let y = 0; y < height; y++)
    border.push(y * width * 4, (y * width + width - 1) * 4)
  const median = [0, 1, 2].map((k) => {
    const v = border.map((i) => data[i + k]).sort((p, q) => p - q)
    return v[v.length >> 1]
  })
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    if (
      Math.max(
        Math.abs(data[o] - median[0]),
        Math.abs(data[o + 1] - median[1]),
        Math.abs(data[o + 2] - median[2]),
      ) > threshold
    )
      mask[i] = 1
  }
  return { mask, surface: median }
}

function dilate(mask, width, height, r) {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const yy = y + dy
          const xx = x + dx
          if (yy >= 0 && yy < height && xx >= 0 && xx < width)
            out[yy * width + xx] = 1
        }
    }
  return out
}

/** A rectangle of a decoded PNG, as a new PNG; the rectangle is clamped to the image. */
export function cropPng(png, { x, y, width, height }) {
  const x0 = Math.max(0, Math.round(x))
  const y0 = Math.max(0, Math.round(y))
  const w = Math.max(1, Math.min(png.width - x0, Math.round(width)))
  const h = Math.max(1, Math.min(png.height - y0, Math.round(height)))
  const out = new PNG({ width: w, height: h })
  for (let row = 0; row < h; row++)
    png.data.copy(
      out.data,
      row * w * 4,
      ((y0 + row) * png.width + x0) * 4,
      ((y0 + row) * png.width + x0 + w) * 4,
    )
  return out
}

/**
 * Where ink falls, colour aside, over two decoded images of one size: a pixel counts against the translation
 * when one image has ink there and the other has none within `radius` px. Surface, colour and stroke weight
 * cancel; a moved, missing or extra glyph does not. Returns the counts and a heatmap (red: reference ink the
 * render lacks; blue: render ink the reference lacks), plus the full perceptual share at `threshold`.
 */
export function inkPlacementImages(
  a,
  b,
  { radius, inkThreshold = 40, threshold = 0.2 },
) {
  if (a.width !== b.width || a.height !== b.height)
    throw new Error(
      `size differs: reference ${a.width}x${a.height}, render ${b.width}x${b.height}`,
    )
  const { width, height } = a
  const ra = inkMask(a, inkThreshold)
  const rb = inkMask(b, inkThreshold)
  const da = dilate(ra.mask, width, height, radius)
  const db = dilate(rb.mask, width, height, radius)
  const heat = new PNG({ width, height })
  let missing = 0
  let extra = 0
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    const lum = 0.3 * a.data[o] + 0.59 * a.data[o + 1] + 0.11 * a.data[o + 2]
    const base = 40 + lum * 0.25
    let px = [base, base, base]
    if (ra.mask[i] && !db[i]) {
      missing++
      px = [255, 40, 40]
    } else if (rb.mask[i] && !da[i]) {
      extra++
      px = [60, 120, 255]
    }
    heat.data.set([...px, 255], o)
  }
  const perceptual = pixelmatch(a.data, b.data, null, width, height, {
    threshold,
  })
  const total = width * height
  return {
    stats: {
      radius,
      ink_threshold: inkThreshold,
      surfaces: { reference: ra.surface, render: rb.surface },
      ink_pixels: {
        reference: ra.mask.reduce((s, v) => s + v, 0),
        render: rb.mask.reduce((s, v) => s + v, 0),
      },
      off_placement: { missing, extra, share: (missing + extra) / total },
      perceptual: {
        threshold,
        differing: perceptual,
        share: perceptual / total,
      },
      pixels: total,
    },
    heat,
  }
}

/** inkPlacementImages over two PNG files, writing the heatmap to `heatPath`. */
export function inkPlacementDiff(
  referencePath,
  renderPath,
  { radius, inkThreshold = 40, threshold = 0.2, heatPath },
) {
  const { stats, heat } = inkPlacementImages(
    PNG.sync.read(readFileSync(referencePath)),
    PNG.sync.read(readFileSync(renderPath)),
    { radius, inkThreshold, threshold },
  )
  if (heatPath) writeFileSync(heatPath, PNG.sync.write(heat))
  return stats
}

/**
 * The story oracle's scenario for a translation-lane story with an upstream reference (registered per story in
 * scripts/story-oracle-code.mjs): reads our sheet with the same reader the harness used, compares it with the
 * sidecar's structure, shoots the render and diffs where ink falls. Writes oracle.json and ink-placement.png
 * into the story's evidence folder. The checks are the claim; the numbers are the record.
 */
export function upstreamReferenceScenario({ EVIDENCE, renderPath, listed }) {
  return async (page) => {
    const id = new URL(page.url()).pathname.split('/').pop()
    const story = listed().find((s) => s.id === id)
    if (!story?.reference) throw new Error(`${id}: no reference`)
    const refPng = join(EVIDENCE, 'refs', story.reference)
    const sidecar = JSON.parse(
      readFileSync(refPng.replace(/\.png$/, '.json'), 'utf8'),
    )
    const ours = await page.evaluate(readSheetInPage)
    if (!ours) return { 'the story draws the reference sheet': false }
    const compared = compareStructure(sidecar.structure, ours)
    const render = renderPath(story.id)
    await page.screenshot({
      path: render,
      clip: { x: 0, y: 0, ...story.viewport },
    })
    const dir = join(EVIDENCE, story.evidenceDir ?? story.id)
    mkdirSync(dir, { recursive: true })
    const radius = faceRadius(sidecar.structure, ours, sidecar.face_tracks)
    const ink = inkPlacementDiff(refPng, render, {
      radius,
      threshold: story.tolerance?.threshold ?? 0.2,
      heatPath: join(dir, 'ink-placement.png'),
    })
    const budget = sidecar.ink_budget_pixels
    const inkClaim = `ink placement: at most ${budget} px fall where the other image has no ink within ${radius} px`
    const checks = {
      ...compared.checks,
      [inkClaim]: ink.off_placement.missing + ink.off_placement.extra <= budget,
    }
    const record = {
      story: story.id,
      reference: `docs/plans/evidence/refs/${story.reference}`,
      reference_sha256: createHash('sha256')
        .update(readFileSync(refPng))
        .digest('hex'),
      source_url: sidecar.source_url,
      tolerance: story.tolerance ?? null,
      checks,
      failures: compared.failures,
      geometry: compared.geometry,
      label_differences: compared.label_differences,
      ink,
      ink_budget_pixels: budget,
    }
    writeFileSync(
      join(dir, 'oracle.json'),
      `${JSON.stringify(record, null, 2)}\n`,
    )
    console.error(
      `${story.id}: perceptual ${(ink.perceptual.share * 100).toFixed(2)}% at ${ink.perceptual.threshold}; ink off-placement ${ink.off_placement.missing + ink.off_placement.extra} px (${(ink.off_placement.share * 100).toFixed(3)}%) at radius ${radius}; geometry max |dx| ${compared.geometry.max_abs_px.dx}px, root ch ${compared.geometry.root_ch_px.reference} vs ${compared.geometry.root_ch_px.ours}`,
    )
    return checks
  }
}
