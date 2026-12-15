// SOURCING: pixelmatch and pngjs (the story oracle's own), structure.mjs's crop and ink-placement diff, and
// review-shell.mjs's step runner. The translation-lane structural and interaction oracle for ledger row C05 (the
// framework panel tabs): the page reader the capture lever and our scenario both run, the comparison against the
// reference's readback, and the interaction checks, so the reference's tab strip and ours are driven by the same
// clicks and keys.
//
// Upstream's tabs are not an ARIA tablist: each tab is a div holding a close button (the surface icon) and a title
// button with `aria-pressed`, and the strip has no arrow-key navigation. Theorem's theorem.tabs is a tablist
// (`role=tab`, `aria-selected`, roving tabindex, arrow/Home/End). The reader finds a tab either way (an ARIA tab
// where the page has a tablist, otherwise upstream's title button inside its `data-active-tab` root), and the
// arrow-key step is checked against Theorem's own tablist contract, with what the reference did recorded.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { runReviewShellStep } from './review-shell.mjs'
import { cropPng, inkPlacementImages } from './structure.mjs'

/**
 * Runs in the page (self-contained). For each sheet case: the case root, its tab bar (the row holding the tab
 * scroller, child of a flex column), the scroller (the nearest horizontally scrolling ancestor of the tabs), each
 * tab (root, title button, label span, close control, unsaved indicator, selected state), the bar's other
 * controls, the overflow controls, and the focused element.
 */
export function readPanelTabsInPage() {
  const sheet = document.querySelector('[data-reference-sheet]')
  if (!sheet) return null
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
  const nameOf = (b) =>
    b.getAttribute('aria-label') ||
    b.getAttribute('title') ||
    b.textContent.trim()
  const sheetBox = sheet.getBoundingClientRect()
  return {
    sheet: box(sheet),
    cases: [...sheet.querySelectorAll('[data-reference-case]')].map((cell) => {
      const name = cell.getAttribute('data-reference-case')
      const cellBox = cell.getBoundingClientRect()
      const root = cell.querySelector('[data-panel-tabs-case]')
      const aria = [...cell.querySelectorAll('[role="tab"]')]
      const titles = aria.length
        ? aria
        : [...cell.querySelectorAll('[data-active-tab] > button[aria-pressed]')]
      if (!root || !titles.length)
        return { name, cell: box(cell, sheetBox), root: null }
      let scroller = titles[0].parentElement
      while (
        scroller &&
        scroller !== root &&
        !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowX)
      )
        scroller = scroller.parentElement
      let bar = scroller
      while (
        bar?.parentElement &&
        bar.parentElement !== cell &&
        getComputedStyle(bar.parentElement).flexDirection !== 'column'
      )
        bar = bar.parentElement
      const barBox = bar.getBoundingClientRect()
      const scrollerBox = scroller.getBoundingClientRect()
      const bs = getComputedStyle(bar)
      const tabRoots = titles.map((t) => t.parentElement)
      const tabs = titles.map((title, i) => {
        const tabRoot = tabRoots[i]
        const label = [...title.querySelectorAll('span')].find(
          (s) => getComputedStyle(s).textOverflow === 'ellipsis',
        )
        const close = [...tabRoot.querySelectorAll('button')].find((b) =>
          (b.getAttribute('aria-label') ?? '').startsWith('Close '),
        )
        const ts = getComputedStyle(tabRoot)
        const after = getComputedStyle(tabRoot, '::after')
        const selected =
          title.getAttribute('aria-selected') === 'true' ||
          title.getAttribute('aria-pressed') === 'true'
        const rootBox = tabRoot.getBoundingClientRect()
        return {
          label: label?.textContent.trim() ?? title.textContent.trim(),
          selected,
          state_attribute: title.hasAttribute('aria-selected')
            ? 'aria-selected'
            : title.hasAttribute('aria-pressed')
              ? 'aria-pressed'
              : null,
          role: title.getAttribute('role'),
          tag: title.tagName.toLowerCase(),
          tabindex: title.tabIndex,
          box: box(tabRoot, barBox),
          abs: box(tabRoot),
          visible_in_scroller:
            rootBox.left >= scrollerBox.left - 0.5 &&
            rootBox.right <= scrollerBox.right + 0.5,
          label_box: label ? box(label) : null,
          truncated: label ? label.scrollWidth > label.clientWidth : false,
          font_size: parseFloat(getComputedStyle(title).fontSize),
          font_weight: Number(getComputedStyle(title).fontWeight),
          background: ts.backgroundColor,
          underline_px:
            after.content !== 'none' ? parseFloat(after.borderBottomWidth) : 0,
          close: close
            ? {
                label: close.getAttribute('aria-label'),
                tag: close.tagName.toLowerCase(),
                type: close.getAttribute('type'),
                before_label: Boolean(
                  close.compareDocumentPosition(title) &
                  Node.DOCUMENT_POSITION_FOLLOWING,
                ),
                box: box(close, rootBox),
                opacity: Number(getComputedStyle(close).opacity),
              }
            : null,
          unsaved: Boolean(
            tabRoot.querySelector('[aria-label="Unsaved changes"]'),
          ),
          // The lucide glyphs drawn in the tab (laid out, not fully transparent), by name.
          icons: [...tabRoot.querySelectorAll('svg')]
            .filter(
              (s) =>
                s.getBoundingClientRect().width > 0 &&
                Number(getComputedStyle(s.closest('button') ?? s).opacity) > 0,
            )
            .map(
              (s) =>
                (s.getAttribute('class') ?? '').match(
                  /\blucide-([a-z0-9-]+)/,
                )?.[1] ?? 'svg',
            ),
          focused: document.activeElement === title,
          focus_visible: title.matches(':focus-visible'),
          focus_indicator: (() => {
            const t = getComputedStyle(title)
            return (
              (t.outlineStyle !== 'none' && parseFloat(t.outlineWidth) > 0) ||
              t.boxShadow !== 'none'
            )
          })(),
        }
      })
      const inTab = (el) => tabRoots.some((t) => t.contains(el))
      const overflowGroup = [...bar.querySelectorAll('[role="group"]')].find(
        (g) => /scroll/i.test(g.getAttribute('aria-label') ?? ''),
      )
      const tablist = cell.querySelector('[role="tablist"]')
      const focused = document.activeElement
      return {
        name,
        cell: box(cell, sheetBox),
        root: { box: box(root, cellBox) },
        bar: {
          box: box(bar, cellBox),
          display: bs.display,
          flex_direction: bs.flexDirection,
          align_items: bs.alignItems,
          controls: [...bar.querySelectorAll('button')]
            .filter((b) => !inTab(b))
            .map(nameOf),
        },
        scroller: {
          box: box(scroller, barBox),
          overflow_x: getComputedStyle(scroller).overflowX,
          scroll_width: scroller.scrollWidth,
          client_width: scroller.clientWidth,
          scroll_left: scroller.scrollLeft,
          overflows: scroller.scrollWidth - scroller.clientWidth > 1,
        },
        tablist: tablist
          ? {
              label: tablist.getAttribute('aria-label'),
              orientation: tablist.getAttribute('aria-orientation'),
            }
          : null,
        tabs,
        overflow_controls: overflowGroup
          ? {
              label: overflowGroup.getAttribute('aria-label'),
              buttons: [...overflowGroup.querySelectorAll('button')].map(
                (b) => ({ label: nameOf(b), disabled: b.disabled }),
              ),
            }
          : null,
        focus:
          focused && cell.contains(focused)
            ? {
                name: nameOf(focused),
                role: focused.getAttribute('role'),
                focus_visible: focused.matches(':focus-visible'),
              }
            : null,
      }
    }),
  }
}

const near = (a, b, tol) => Math.abs(a - b) <= tol
const labels = (c) => (c?.tabs ?? []).map((t) => t.label)
const activeOf = (c) => (c?.tabs ?? []).filter((t) => t.selected)
const fullLabels = (fixtureCase) => fixtureCase.props.tabs.map((t) => t.label)

/**
 * Static comparison per case against the reference's readback. `centreTolerance` is the declared tolerance on a
 * tab's vertical centre against its bar's (upstream's 24px tab in a 52px bar, ours a 32px tab filling a 32px bar).
 */
export function comparePanelTabs(
  ref,
  ours,
  fixture,
  { centreTolerance = 1 } = {},
) {
  const checks = {}
  const failures = {}
  const recorded = []
  const pairs = ref.cases.map((r) => [
    r,
    ours.cases.find((o) => o.name === r.name),
    fixture.cases.find((f) => f.name === r.name),
  ])
  const claim = (name, test) => {
    const bad = pairs
      .filter(([r, o, f]) => !o || !o.root || !r.root || !test(r, o, f))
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
  claim('tab bar: one flex row, items centred, as wide as the case', (r, o) =>
    [r, o].every(
      (c) =>
        c.bar.display === 'flex' &&
        c.bar.flex_direction === 'row' &&
        c.bar.align_items === 'center' &&
        near(c.bar.box.width, c.root.box.width, 0.5),
    ),
  )
  claim(
    "tabs: the fixture's tabs, in its order, with its labels, as the reference's",
    (r, o, f) =>
      JSON.stringify(labels(r)) === JSON.stringify(fullLabels(f)) &&
      JSON.stringify(labels(o)) === JSON.stringify(fullLabels(f)),
  )
  claim(
    `tabs: one row, every tab's vertical centre within ${centreTolerance} px of its bar's`,
    (r, o) =>
      [r, o].every((c) =>
        c.tabs.every((t) =>
          near(
            t.box.y + t.box.height / 2,
            c.bar.box.height / 2,
            centreTolerance,
          ),
        ),
      ),
  )
  claim("tabs: each a native button, at the reference's 12px type", (r, o) =>
    [r, o].every((c) =>
      c.tabs.every(
        (t) => t.tag === 'button' && near(t.font_size, r.tabs[0].font_size, 0),
      ),
    ),
  )
  claim(
    "selection: exactly one tab exposed as selected to assistive technology (aria-pressed upstream, aria-selected ours), the fixture's active tab",
    (r, o, f) => {
      const want = f.props.tabs.find((t) => t.id === f.props.active).label
      return [r, o].every(
        (c) =>
          activeOf(c).length === 1 &&
          activeOf(c)[0].label === want &&
          c.tabs.every((t) => t.state_attribute),
      )
    },
  )
  claim(
    'close: every tab carries a native button named "Close <label>", as the reference\'s',
    (r, o) =>
      [r, o].every((c) =>
        c.tabs.every(
          (t) =>
            t.close &&
            t.close.tag === 'button' &&
            t.close.type === 'button' &&
            t.close.label === `Close ${t.label}`,
        ),
      ),
  )
  claim(
    'truncation: a label wider than its tab ends in an ellipsis on both pages where the reference truncates it',
    (r, o) => r.tabs.every((t, i) => !t.truncated || o.tabs[i]?.truncated),
  )
  claim(
    "overflow: where the reference's strip overflows ours does too, stays one scrolling row, and keeps the active tab in view",
    (r, o) =>
      !r.scroller.overflows ||
      (o.scroller.overflows &&
        ['auto', 'scroll'].includes(o.scroller.overflow_x) &&
        activeOf(o).every((t) => t.visible_in_scroller) &&
        activeOf(r).every((t) => t.visible_in_scroller)),
  )
  // Positive control: the overflow claim must not pass on a fixture where nothing overflows.
  checks[
    'overflow: the fixture has a case whose strip overflows on both pages (positive control)'
  ] = pairs.some(([r, o]) => r.scroller?.overflows && o?.scroller?.overflows)
  // Theorem's own contract, declared additions the reference does not have.
  claim(
    'Theorem contract (not in the reference): a tablist whose tabs are role=tab with a roving tabindex (the selected tab 0, the rest -1)',
    (_r, o) =>
      o.tablist &&
      o.tabs.every(
        (t) => t.role === 'tab' && t.tabindex === (t.selected ? 0 : -1),
      ),
  )
  claim(
    'Theorem contract (not in the reference): the selected tab carries a non-colour cue (an underline of at least 2px or a heavier weight) that no other tab carries',
    (_r, o) => {
      const cue = (t) => t.underline_px >= 2
      const weight = (t) => t.font_weight
      const sel = activeOf(o)[0]
      const rest = o.tabs.filter((t) => !t.selected)
      return (
        sel &&
        (cue(sel) || rest.every((t) => weight(sel) > weight(t))) &&
        rest.every((t) => !cue(t))
      )
    },
  )
  for (const [r, o] of pairs) {
    if (!o?.root || !r.root) continue
    recorded.push({
      case: r.name,
      bar: {
        height: { reference: r.bar.box.height, ours: o.bar.box.height },
        controls: { reference: r.bar.controls, ours: o.bar.controls },
      },
      tab_heights: {
        reference: r.tabs.map((t) => t.box.height),
        ours: o.tabs.map((t) => t.box.height),
      },
      tab_widths: {
        reference: r.tabs.map((t) => t.box.width),
        ours: o.tabs.map((t) => t.box.width),
      },
      tab_x: {
        reference: r.tabs.map((t) => t.box.x),
        ours: o.tabs.map((t) => t.box.x),
      },
      selected_cue: {
        reference: activeOf(r).map((t) => ({
          background: t.background,
          underline_px: t.underline_px,
          font_weight: t.font_weight,
        })),
        ours: activeOf(o).map((t) => ({
          background: t.background,
          underline_px: t.underline_px,
          font_weight: t.font_weight,
        })),
      },
      close_before_label: {
        reference: r.tabs.map((t) => t.close?.before_label),
        ours: o.tabs.map((t) => t.close?.before_label),
      },
      close_opacity: {
        reference: r.tabs.map((t) => t.close?.opacity),
        ours: o.tabs.map((t) => t.close?.opacity),
      },
      icons: {
        reference: r.tabs.map((t) => t.icons),
        ours: o.tabs.map((t) => t.icons),
      },
      unsaved_indicator: {
        reference: r.tabs.map((t) => t.unsaved),
        ours: o.tabs.map((t) => t.unsaved),
      },
      truncated: {
        reference: r.tabs.map((t) => t.truncated),
        ours: o.tabs.map((t) => t.truncated),
      },
      tab_stops: {
        reference: r.tabs.map((t) => t.tabindex),
        ours: o.tabs.map((t) => t.tabindex),
      },
      scroller: { reference: r.scroller, ours: o.scroller },
      overflow_controls: {
        reference: r.overflow_controls,
        ours: o.overflow_controls,
      },
    })
  }
  return { checks, failures, recorded }
}

/**
 * One interaction step, read on the first case (where every step acts), against the reference's readback after
 * the same step. `kind` names what the step is: `select` (a click on a tab), `arrow` (a key the reference has no
 * handler for, checked against Theorem's tablist contract), `close` (a click on an inactive tab's close control).
 */
export function compareTabsStep(step, ref, refPrev, ours, oursPrev) {
  const name = step.name
  const r = ref.cases[0]
  const o = ours.cases[0]
  const rp = refPrev.cases[0]
  const op = oursPrev.cases[0]
  const active = (c) => activeOf(c).map((t) => t.label)
  const focusedTab = (c) => c?.tabs.find((t) => t.focused) ?? null
  if (step.kind === 'select') {
    const want = step.label
    return {
      [`${name}: the active tab changed on both pages`]:
        active(r)[0] !== active(rp)[0] && active(o)[0] !== active(op)[0],
      [`${name}: "${want}" is the one selected tab, as the reference's`]:
        JSON.stringify(active(r)) === JSON.stringify([want]) &&
        JSON.stringify(active(o)) === JSON.stringify([want]),
      [`${name}: the clicked tab holds focus, ${focusedTab(r)?.focus_visible ? 'with' : 'without'} a focus indicator, as the reference's`]:
        focusedTab(o)?.label === want &&
        focusedTab(r)?.label === want &&
        focusedTab(o).focus_visible === focusedTab(r).focus_visible,
      [`${name}: the tabs keep their order, as the reference's`]:
        JSON.stringify(labels(o)) === JSON.stringify(labels(op)) &&
        JSON.stringify(labels(r)) === JSON.stringify(labels(rp)),
    }
  }
  if (step.kind === 'arrow') {
    const i = labels(op).indexOf(active(op)[0])
    const next =
      labels(op)[
        (i + (step.key === 'ArrowLeft' ? -1 : 1) + labels(op).length) %
          labels(op).length
      ]
    return {
      [`${name}: the tabs keep their order on both pages`]:
        JSON.stringify(labels(o)) === JSON.stringify(labels(op)) &&
        JSON.stringify(labels(r)) === JSON.stringify(labels(rp)),
      [`${name}: Theorem contract (not in the reference): ${step.key} selects the ${step.key === 'ArrowLeft' ? 'previous' : 'next'} tab ("${next}") and moves the focus to it`]:
        JSON.stringify(active(o)) === JSON.stringify([next]) &&
        focusedTab(o)?.label === next,
      [`${name}: Theorem contract (not in the reference): the selection moved with aria-selected and the roving tabindex`]:
        o.tabs.every(
          (t) =>
            t.state_attribute === 'aria-selected' &&
            t.tabindex === (t.selected ? 0 : -1),
        ),
      [`${name}: the focused tab matches :focus-visible and draws a focus indicator after the key, as the reference's focused tab does`]:
        Boolean(
          focusedTab(r)?.focus_visible &&
          focusedTab(r)?.focus_indicator &&
          focusedTab(o)?.focus_visible &&
          focusedTab(o)?.focus_indicator,
        ),
    }
  }
  if (step.kind === 'close') {
    const gone = step.label
    const without = (c) => labels(c).filter((l) => l !== gone)
    return {
      [`${name}: one tab fewer on both pages`]:
        labels(r).length === labels(rp).length - 1 &&
        labels(o).length === labels(op).length - 1,
      [`${name}: "${gone}" closed on both pages, the rest in the reference's order`]:
        !labels(r).includes(gone) &&
        !labels(o).includes(gone) &&
        JSON.stringify(labels(o)) === JSON.stringify(labels(r)) &&
        JSON.stringify(labels(r)) === JSON.stringify(without(rp)),
      [`${name}: closing an inactive tab leaves each page's selected tab selected`]:
        JSON.stringify(active(r)) === JSON.stringify(active(rp)) &&
        JSON.stringify(active(o)) === JSON.stringify(active(op)),
    }
  }
  throw new Error(`unknown step kind ${step.kind}`)
}

/**
 * Ink placement of the selected tab's label: each page cropped at its own label span's left edge and vertical
 * centre, both crops the reference's label width (plus `pad` px a side) and `height` px tall.
 */
function labelInk(
  refPng,
  oursPng,
  ref,
  ours,
  { radius, threshold, pad, height, heatPath },
) {
  const r = activeOf(ref.cases[0])[0].label_box
  const o = activeOf(ours.cases[0])[0].label_box
  const crop = (b) => ({
    x: b.x - pad,
    y: b.y + b.height / 2 - height / 2,
    width: r.width + 2 * pad,
    height,
  })
  const { stats, heat } = inkPlacementImages(
    cropPng(refPng, crop(r)),
    cropPng(oursPng, crop(o)),
    { radius, threshold },
  )
  writeFileSync(heatPath, PNG.sync.write(heat))
  return {
    radius,
    region: { reference: crop(r), ours: crop(o) },
    missing: stats.off_placement.missing,
    extra: stats.off_placement.extra,
    ink_pixels: stats.ink_pixels,
  }
}

export function panelTabsScenario({ EVIDENCE, renderPath, listed }) {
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
    const opts = sidecar.oracle_options ?? {}
    const clip = { x: 0, y: 0, ...story.viewport }

    const ours = await page.evaluate(readPanelTabsInPage)
    if (!ours?.cases?.length || ours.cases.some((c) => !c.root))
      return { 'the story draws the panel tabs on the reference sheet': false }
    const compared = comparePanelTabs(
      sidecar.structure,
      ours,
      sidecar.fixture.value,
      { centreTolerance: opts.centreTolerancePx },
    )
    const render = renderPath(story.id)
    await page.screenshot({ path: render, clip })
    const refPng = PNG.sync.read(readFileSync(refPath))
    const oursPng = PNG.sync.read(readFileSync(render))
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
    const perceptual = {
      threshold,
      differing: n,
      share: n / (refPng.width * refPng.height),
    }
    const inkOpts = {
      radius,
      threshold,
      pad: opts.labelInkPadPx ?? 2,
      height: opts.labelInkHeightPx ?? 16,
    }
    const ink = {
      drawn: labelInk(refPng, oursPng, sidecar.structure, ours, {
        ...inkOpts,
        heatPath: join(dir, 'ink-placement.png'),
      }),
    }

    const steps = []
    const stepChecks = {}
    let refPrev = sidecar.structure
    let oursPrev = ours
    for (const step of sidecar.interactions ?? []) {
      await runReviewShellStep(page, step)
      const after = await page.evaluate(readPanelTabsInPage)
      const shot = join(dir, 'interaction', `ours-${step.name}.png`)
      await page.screenshot({ path: shot, clip })
      Object.assign(
        stepChecks,
        compareTabsStep(step, step.structure, refPrev, after, oursPrev),
      )
      if (step.kind === 'select')
        ink[step.name] = labelInk(
          PNG.sync.read(
            readFileSync(join(EVIDENCE, '..', '..', '..', step.png)),
          ),
          PNG.sync.read(readFileSync(shot)),
          step.structure,
          after,
          {
            ...inkOpts,
            heatPath: join(
              dir,
              'interaction',
              `ink-placement-${step.name}.png`,
            ),
          },
        )
      steps.push({
        name: step.name,
        kind: step.kind,
        action: step.action,
        key: step.key,
        reference_after: {
          active: activeOf(step.structure.cases[0]).map((t) => t.label),
          tabs: labels(step.structure.cases[0]),
          focus: step.structure.cases[0].focus,
        },
        readback: after,
      })
      refPrev = step.structure
      oursPrev = after
    }

    const inkClaim = `ink placement of the selected tab's label, drawn and after the click: at most ${budget} px fall where the other image has no ink within ${radius} px`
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
      source_loaded: sidecar.source_loaded ?? true,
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
      `${story.id}: perceptual ${(perceptual.share * 100).toFixed(2)}% at ${threshold}; label ink off-placement ${Object.entries(
        ink,
      )
        .map(([k, i]) => `${k} ${i.missing + i.extra} px`)
        .join(', ')} at radius ${radius}; ${steps.length} interaction steps`,
    )
    return checks
  }
}
