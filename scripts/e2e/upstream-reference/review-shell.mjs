// SOURCING: pixelmatch and pngjs (the story oracle's own), structure.mjs's crop and ink-placement diff. The
// translation-lane structural and interaction oracle for ledger row C04 (the Review panel shell and its file
// collapse): the page reader the capture lever and our scenario both run, the comparison against the reference's
// readback, and the step runner both pages are driven by, so the reference's collapsed states and ours are reached
// by the same clicks and keys.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { cropPng, inkPlacementImages } from './structure.mjs'

/**
 * Runs in the page (self-contained). For each sheet case: the shell (the case wrapper's first child), and the
 * compared file (the wrapper's `data-compare`): its header row (the toggle's parent), the collapse toggle (the
 * button with `aria-expanded` whose label ends in the path), its chevron, the path, the stat label (a group named
 * by its counts), and the body (the row's next sibling, when there is one).
 */
export function readReviewShellInPage() {
  const sheet = document.querySelector('[data-reference-sheet]')
  if (!sheet) return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const rgbaOf = (color) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000'
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const over = ([r, g, b, a], [br, bg, bb]) => [
    r * a + br * (1 - a),
    g * a + bg * (1 - a),
    b * a + bb * (1 - a),
  ]
  /** The colour an element is painted over: its own background or its nearest painted ancestor's, composited. */
  const surfaceOf = (el) => {
    if (!el) return [0, 0, 0]
    const c = rgbaOf(getComputedStyle(el).backgroundColor)
    if (c[3] === 0) return surfaceOf(el.parentElement)
    return c[3] === 1 ? c.slice(0, 3) : over(c, surfaceOf(el.parentElement))
  }
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const round = (n) => Math.round(n * 100) / 100
  const contrastOn = (el) => {
    const surface = surfaceOf(el.parentElement)
    const ink = over(rgbaOf(getComputedStyle(el).color), surface)
    const [hi, lo] = [luminance(ink), luminance(surface)].sort((p, q) => q - p)
    return round((hi + 0.05) / (lo + 0.05))
  }
  const box = (el, origin) => {
    const r = el.getBoundingClientRect()
    return {
      x: round(r.x - (origin?.x ?? 0)),
      y: round(r.y - (origin?.y ?? 0)),
      width: round(r.width),
      height: round(r.height),
    }
  }
  const probe = (el, text) => {
    const p = document.createElement('span')
    p.style.cssText = 'position:absolute;visibility:hidden;white-space:pre'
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
      const name = cell.getAttribute('data-reference-case')
      const cellBox = cell.getBoundingClientRect()
      const wrap = cell.querySelector('[data-review-shell-case]')
      const compare = wrap?.getAttribute('data-compare') ?? null
      const shell = wrap?.firstElementChild
      const toggle =
        compare &&
        [...cell.querySelectorAll('button[aria-expanded]')].find((b) =>
          (b.getAttribute('aria-label') ?? '').endsWith(` ${compare}`),
        )
      if (!shell || !toggle)
        return { name, cell: box(cell, sheetBox), compare, root: null }
      const shellStyle = getComputedStyle(shell)
      const first = shell.firstElementChild
      const row = toggle.parentElement
      const rowBox = row.getBoundingClientRect()
      const rs = getComputedStyle(row)
      const toggleBox = toggle.getBoundingClientRect()
      const chevron = toggle.querySelector('svg')
      const direction =
        (chevron?.getAttribute('class') ?? '').match(
          /\blucide-chevron-(down|right|left|up)\b/,
        )?.[1] ?? null
      const pathEl = [...row.querySelectorAll('*')].find(
        (el) => el.children.length === 0 && el.textContent.trim() === compare,
      )
      const stat = row.querySelector('[role="group"][aria-label*="addition"]')
      const body = row.nextElementSibling
      const buttons = [...row.querySelectorAll('button')]
      const statIndex = stat
        ? buttons.findIndex(
            (b) =>
              stat.compareDocumentPosition(b) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          )
        : -1
      return {
        name,
        cell: box(cell, sheetBox),
        compare,
        root: {
          display: shellStyle.display,
          flex_direction: shellStyle.flexDirection,
          box: box(shell, cellBox),
          first_child: first
            ? {
                tag: first.tagName.toLowerCase(),
                box: box(first, shell.getBoundingClientRect()),
                border_bottom_width: parseFloat(
                  getComputedStyle(first).borderBottomWidth,
                ),
                contains_compared_row: first.contains(row),
              }
            : null,
        },
        row: {
          box: box(row, cellBox),
          display: rs.display,
          align_items: rs.alignItems,
          padding_left: parseFloat(rs.paddingLeft),
          padding_right: parseFloat(rs.paddingRight),
          column_gap: parseFloat(rs.columnGap) || 0,
          border_bottom_width: parseFloat(rs.borderBottomWidth),
          position: rs.position,
          controls: buttons.map(
            (b) =>
              b.getAttribute('aria-label') ||
              b.getAttribute('title') ||
              b.textContent.trim(),
          ),
          controls_after_stat: statIndex < 0 ? 0 : buttons.length - statIndex,
        },
        toggle: {
          tag: toggle.tagName.toLowerCase(),
          type: toggle.getAttribute('type'),
          index_in_row: [...row.children].indexOf(toggle),
          box: box(toggle, rowBox),
          abs: box(toggle),
          aria_expanded: toggle.getAttribute('aria-expanded'),
          aria_label: toggle.getAttribute('aria-label'),
          focused: document.activeElement === toggle,
          focus_visible: toggle.matches(':focus-visible'),
          focus_indicator: (() => {
            const t = getComputedStyle(toggle)
            return {
              outline: `${t.outlineStyle} ${t.outlineWidth} offset ${t.outlineOffset}`,
              box_shadow: t.boxShadow,
              shown:
                (t.outlineStyle !== 'none' && parseFloat(t.outlineWidth) > 0) ||
                t.boxShadow !== 'none',
            }
          })(),
        },
        chevron: chevron
          ? {
              direction,
              box: box(chevron, toggleBox),
              contrast: contrastOn(chevron),
            }
          : null,
        path: pathEl
          ? {
              text: pathEl.textContent.trim(),
              box: box(pathEl, rowBox),
              monospace:
                Math.abs(
                  probe(pathEl, 'iiiiiiiiii') - probe(pathEl, 'MMMMMMMMMM'),
                ) < 0.5,
              font_size: parseFloat(getComputedStyle(pathEl).fontSize),
              contrast: contrastOn(pathEl),
            }
          : null,
        stat: stat
          ? {
              label: stat.getAttribute('aria-label'),
              display: getComputedStyle(stat).display,
              box: box(stat, rowBox),
            }
          : null,
        body: body
          ? { present: true, box: box(body, rowBox) }
          : { present: false, box: null },
      }
    }),
  }
}

/** The steps the row config names, run on either page: a click on a selector, or a key to the focused element. */
export async function runReviewShellStep(page, step) {
  if (step.action === 'click') await page.locator(step.selector).first().click()
  else if (step.action === 'press') await page.keyboard.press(step.key)
  else throw new Error(`unknown interaction action ${step.action}`)
  // Off the toggle, so neither page is shot in its hover state.
  await page.mouse.move(0, 0)
  await page.waitForTimeout(300)
}

const near = (a, b, tol) => Math.abs(a - b) <= tol
/** Contrast is graded, not matched: muted ink means less contrast than the path's on the same row. */
const muted = (c) => c.chevron && c.path && c.chevron.contrast < c.path.contrast

/** The fold a readback shows for the compared file. */
function foldOf(c) {
  const verb = (c?.toggle?.aria_label ?? '').split(' ')[0]
  return {
    expanded: c?.toggle?.aria_expanded,
    verb,
    label_names_path: c?.toggle?.aria_label === `${verb} ${c?.compare}`,
    chevron: c?.chevron?.direction ?? null,
    body: Boolean(c?.body?.present),
    focused: Boolean(c?.toggle?.focused),
    focus_visible: Boolean(c?.toggle?.focus_visible),
    indicator: Boolean(c?.toggle?.focus_indicator?.shown),
  }
}

/**
 * Static comparison per case against the reference's own readback: shell, header row, toggle, chevron, path,
 * stat and body. `toggleOffset` is the declared tolerance on the toggle's left offset (upstream's -ms-0.5).
 */
export function compareReviewShell(ref, ours, { toggleOffset = 2 } = {}) {
  const checks = {}
  const failures = {}
  const recorded = []
  const pairs = ref.cases.map((r) => [
    r,
    ours.cases.find((o) => o.name === r.name),
  ])
  const claim = (name, test) => {
    const bad = pairs
      .filter(([r, o]) => !o || !o.root || !test(r, o))
      .map(([r]) => r.name)
    checks[name] = bad.length === 0
    if (bad.length) failures[name] = bad
  }
  claim(
    'cells: the same cases at the same origins',
    (r, o) =>
      ref.cases.length === ours.cases.length &&
      near(r.cell.x, o.cell.x, 0.5) &&
      near(r.cell.y, o.cell.y, 0.5),
  )
  claim('shell: a flex column filling its cell', (r, o) =>
    [r, o].every(
      (c) =>
        c.root.display === 'flex' &&
        c.root.flex_direction === 'column' &&
        near(c.root.box.x, 0, 0.5) &&
        near(c.root.box.y, 0, 0.5) &&
        near(c.root.box.width, c.cell.width, 0.5) &&
        near(c.root.box.height, c.cell.height, 0.5),
    ),
  )
  claim(
    "file header: a 32px flex row, items centred, the reference's left padding",
    (r, o) =>
      [r, o].every(
        (c) =>
          c.row.display === 'flex' &&
          c.row.align_items === 'center' &&
          near(c.row.box.height, 32, 0.5),
      ) && near(r.row.padding_left, o.row.padding_left, 0),
  )
  claim(
    `collapse toggle: a native button of 20x20 px, first in the row, its left offset within ${toggleOffset} px of the reference's`,
    (r, o) =>
      [r, o].every(
        (c) =>
          c.toggle.tag === 'button' &&
          c.toggle.type === 'button' &&
          c.toggle.index_in_row === 0 &&
          near(c.toggle.box.width, 20, 0.5) &&
          near(c.toggle.box.height, 20, 0.5),
      ) && near(r.toggle.box.x, o.toggle.box.x, toggleOffset),
  )
  claim(
    'collapse toggle: aria-expanded true and labelled "Collapse <path>" while expanded',
    (r, o) =>
      [r, o].every((c) => {
        const f = foldOf(c)
        return (
          f.expanded === 'true' && f.verb === 'Collapse' && f.label_names_path
        )
      }),
  )
  claim(
    'chevron: points down while expanded, in muted ink (less contrast than the path)',
    (r, o) => [r, o].every((c) => c.chevron?.direction === 'down' && muted(c)),
  )
  claim('path: the file path in a monospace face, after the toggle', (r, o) =>
    [r, o].every(
      (c) =>
        c.path?.monospace &&
        c.path.box.x >= c.toggle.box.x + c.toggle.box.width,
    ),
  )
  claim(
    'stat: DiffStatLabel (a group named by its counts) after the path, centred on the row',
    (r, o) =>
      [r, o].every(
        (c) =>
          c.stat &&
          c.path &&
          c.stat.box.x >= c.path.box.x + c.path.box.width - 0.5 &&
          near(c.stat.box.y + c.stat.box.height / 2, c.row.box.height / 2, 1),
      ),
  )
  claim('body: drawn below the header while expanded', (r, o) =>
    [r, o].every(
      (c) => c.body.present && c.body.box.y >= c.row.box.height - 0.5,
    ),
  )
  for (const [r, o] of pairs) {
    if (!o?.root) continue
    recorded.push({
      case: r.name,
      shell_first_child: {
        reference: r.root.first_child,
        ours: o.root.first_child,
      },
      row: {
        y_in_cell: { reference: r.row.box.y, ours: o.row.box.y },
        column_gap: { reference: r.row.column_gap, ours: o.row.column_gap },
        padding_right: {
          reference: r.row.padding_right,
          ours: o.row.padding_right,
        },
        border_bottom_width: {
          reference: r.row.border_bottom_width,
          ours: o.row.border_bottom_width,
        },
        position: { reference: r.row.position, ours: o.row.position },
        controls: { reference: r.row.controls, ours: o.row.controls },
        controls_after_stat: {
          reference: r.row.controls_after_stat,
          ours: o.row.controls_after_stat,
        },
      },
      toggle_dx: Math.round((o.toggle.box.x - r.toggle.box.x) * 100) / 100,
      chevron: { reference: r.chevron, ours: o.chevron },
      path: {
        font_size: { reference: r.path?.font_size, ours: o.path?.font_size },
        contrast: { reference: r.path?.contrast, ours: o.path?.contrast },
      },
      stat: { reference: r.stat, ours: o.stat },
    })
  }
  return { checks, failures, recorded }
}

/**
 * One interaction step against the reference's readback after the same step: the fold changed on both pages
 * (the positive control), and ours shows what the reference shows: expanded state and label, chevron direction,
 * body drawn or hidden, the header row unmoved, the toggle focused.
 */
export function compareStep(name, ref, refPrev, ours, oursPrev) {
  const r = ref.cases[0]
  const o = ours.cases[0]
  const rp = refPrev.cases[0]
  const op = oursPrev.cases[0]
  const rf = foldOf(r)
  const of = foldOf(o)
  const unmoved = (c, p) =>
    c?.row &&
    p?.row &&
    near(c.row.box.y, p.row.box.y, 0.5) &&
    near(c.row.box.height, p.row.box.height, 0.5)
  return {
    [`${name}: the fold changed on both pages`]:
      rf.expanded !== foldOf(rp).expanded &&
      of.expanded !== foldOf(op).expanded,
    [`${name}: aria-expanded ${rf.expanded} and labelled "${rf.verb} <path>", as the reference`]:
      of.expanded === rf.expanded && of.verb === rf.verb && of.label_names_path,
    [`${name}: the chevron points ${rf.chevron}, as the reference's`]:
      of.chevron === rf.chevron,
    [`${name}: the body ${rf.body ? 'drawn' : 'hidden'}, as the reference's`]:
      of.body === rf.body,
    [`${name}: the header row keeps its place and height, as the reference's`]:
      unmoved(r, rp) && unmoved(o, op),
    [`${name}: the toggle ${rf.focused ? 'keeps' : 'loses'} focus, as the reference's`]:
      of.focused === rf.focused,
    [`${name}: ${rf.focus_visible ? 'a' : 'no'} focus indicator drawn (:focus-visible ${rf.focus_visible}), as the reference's`]:
      of.focus_visible === rf.focus_visible && of.indicator === rf.indicator,
  }
}

/**
 * Ink placement of the chevron: each page cropped at its own toggle box, `inset` px in from every side, so the
 * crop holds the chevron and not the focus indicator (upstream's is an inset ring; the focus check covers it).
 */
function toggleInk(
  refPng,
  oursPng,
  ref,
  ours,
  { radius, threshold, inset, heatPath },
) {
  const shrink = (b) => ({
    x: b.x + inset,
    y: b.y + inset,
    width: b.width - 2 * inset,
    height: b.height - 2 * inset,
  })
  const r = shrink(ref.cases[0].toggle.abs)
  const o = shrink(ours.cases[0].toggle.abs)
  const { stats, heat } = inkPlacementImages(
    cropPng(refPng, r),
    cropPng(oursPng, { ...o, width: r.width, height: r.height }),
    { radius, threshold },
  )
  writeFileSync(heatPath, PNG.sync.write(heat))
  return {
    radius,
    inset,
    region: { reference: r, ours: o },
    missing: stats.off_placement.missing,
    extra: stats.off_placement.extra,
    ink_pixels: stats.ink_pixels,
  }
}

export function reviewShellScenario({ EVIDENCE, renderPath, listed }) {
  return async (page) => {
    const id = new URL(page.url()).pathname.split('/').pop()
    const story = listed().find((s) => s.id === id)
    if (!story?.reference) throw new Error(`${id}: no reference`)
    const refPath = join(EVIDENCE, 'refs', story.reference)
    const sidecar = JSON.parse(
      readFileSync(refPath.replace(/\.png$/, '.json'), 'utf8'),
    )
    const dir = join(EVIDENCE, story.evidenceDir ?? story.id)
    mkdirSync(join(dir, 'interaction'), { recursive: true })
    const threshold = story.tolerance?.threshold ?? 0.2
    const radius = sidecar.ink_radius
    const budget = sidecar.ink_budget_pixels
    const inset = sidecar.oracle_options?.inkInsetPx ?? 0
    const clip = { x: 0, y: 0, ...story.viewport }

    const ours = await page.evaluate(readReviewShellInPage)
    if (!ours?.cases?.length || ours.cases.some((c) => !c.root))
      return {
        'the story draws the review shell on the reference sheet': false,
      }
    const compared = compareReviewShell(sidecar.structure, ours, {
      toggleOffset: sidecar.oracle_options?.toggleOffsetPx,
    })
    const render = renderPath(story.id)
    await page.screenshot({ path: render, clip })
    const refPng = PNG.sync.read(readFileSync(refPath))
    const oursPng = PNG.sync.read(readFileSync(render))
    const perceptual = (() => {
      const n = pixelmatch(
        refPng.data,
        oursPng.data,
        null,
        refPng.width,
        refPng.height,
        {
          threshold,
        },
      )
      return {
        threshold,
        differing: n,
        share: n / (refPng.width * refPng.height),
      }
    })()
    const ink = {
      expanded: toggleInk(refPng, oursPng, sidecar.structure, ours, {
        radius,
        threshold,
        inset,
        heatPath: join(dir, 'ink-placement.png'),
      }),
    }

    const steps = []
    const stepChecks = {}
    let refPrev = sidecar.structure
    let oursPrev = ours
    for (const step of sidecar.interactions ?? []) {
      await runReviewShellStep(page, step)
      const after = await page.evaluate(readReviewShellInPage)
      const shot = join(dir, 'interaction', `ours-${step.name}.png`)
      await page.screenshot({ path: shot, clip })
      Object.assign(
        stepChecks,
        compareStep(step.name, step.structure, refPrev, after, oursPrev),
      )
      if (step.structure.cases[0].toggle.aria_expanded === 'false')
        ink[step.name] = toggleInk(
          PNG.sync.read(
            readFileSync(join(EVIDENCE, '..', '..', '..', step.png)),
          ),
          PNG.sync.read(readFileSync(shot)),
          step.structure,
          after,
          {
            radius,
            threshold,
            inset,
            heatPath: join(
              dir,
              'interaction',
              `ink-placement-${step.name}.png`,
            ),
          },
        )
      steps.push({
        name: step.name,
        action: step.action,
        key: step.key,
        readback: after,
      })
      refPrev = step.structure
      oursPrev = after
    }

    const inkClaim = `ink placement of the chevron (the toggle ${inset} px in from each side), expanded and after each collapse: at most ${budget} px fall where the other image has no ink within ${radius} px`
    const checks = {
      ...compared.checks,
      [`interaction: the reference recorded ${sidecar.interactions?.length ?? 0} steps and ours ran them all`]:
        (sidecar.interactions?.length ?? 0) > 0 &&
        steps.length === sidecar.interactions.length,
      ...stepChecks,
      // Ink on both sides of every crop, or the placement count would pass on an empty region.
      [inkClaim]: Object.values(ink).every(
        (i) =>
          i.ink_pixels.reference > 0 &&
          i.ink_pixels.render > 0 &&
          i.missing + i.extra <= budget,
      ),
    }
    const record = {
      story: story.id,
      reference: `docs/plans/evidence/refs/${story.reference}`,
      reference_sha256: createHash('sha256')
        .update(readFileSync(refPath))
        .digest('hex'),
      source_url: sidecar.source_url,
      tolerance: story.tolerance ?? null,
      oracle_options: sidecar.oracle_options,
      checks,
      failures: compared.failures,
      recorded: compared.recorded,
      readback: ours,
      steps,
      ink,
      ink_budget_pixels: budget,
      perceptual,
    }
    writeFileSync(
      join(dir, 'oracle.json'),
      `${JSON.stringify(record, null, 2)}\n`,
    )
    console.error(
      `${story.id}: perceptual ${(perceptual.share * 100).toFixed(2)}% at ${threshold}; toggle ink off-placement ${Object.entries(
        ink,
      )
        .map(([k, i]) => `${k} ${i.missing + i.extra} px`)
        .join(', ')} at radius ${radius}; ${steps.length} interaction steps`,
    )
    return checks
  }
}
