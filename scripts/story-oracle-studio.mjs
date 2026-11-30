// SOURCING: none — the scenario for `workbench-studio-fractal` (SIM-001 and SIM-002, docs/plans/theorem-workbench-0.2/acceptance-cases.json): the real wasm workbench over the fixture host, Studio opened by its chord, the Fractal Explorer driven by real key presses. The page is only read (the core's semantic tree, the grid's own cells); it also records what it saw in docs/plans/evidence/studio-browser/observed.json and takes its screenshots there.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../docs/plans/evidence/studio-browser',
)

/** The 32-bit digest the readout prints for the pane size, from the native pinned and computed values (terminal/crates/workbench-studio tests). */
const NATIVE = {
  // compute(Params::home(family), 115, 50 * 2).digest() >> 32, and the 80x24 pane, whose 80x48 samples are the pinned home digest 0x4ef4d1a7cb47cb15.
  '115x50': { Mandelbrot: 'e7cca58c', Julia: '1e5ce2a5' },
  '80x24': { Mandelbrot: '4ef4d1a7', Julia: '3bd4fd5f' },
}

export function scenarios(h) {
  const { pageText, CHORD } = h
  const READOUT =
    /^\s*(\w+) c=(-?[\d.]+),(-?[\d.]+)i zoom (\d+) iter (\d+) palette (\d+) rev (\d+) fp ([0-9a-f]{8})/

  const tree = (page) => page.evaluate(() => window.__storyTree().nodes)
  /** The Studio readout from the core's own status node, parsed. */
  const readout = async (page) => {
    const status = (await tree(page)).find((n) =>
      n.id.endsWith('studio/status'),
    )
    const text = status?.text ?? ''
    const m = READOUT.exec(text)
    return m
      ? {
          text,
          family: m[1],
          re: m[2],
          im: m[3],
          zoom: Number(m[4]),
          iter: Number(m[5]),
          palette: Number(m[6]),
          rev: Number(m[7]),
          fp: m[8],
        }
      : { text, family: null, rev: -1, fp: null }
  }
  /** Press a key, then wait for the readout to change (the revision moves) and return it. */
  const press = async (page, key, before) => {
    await page.keyboard.press(key)
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(100)
      const now = await readout(page)
      if (now.rev !== before.rev) return now
    }
    return readout(page)
  }
  /** What the page draws for the Studio region: every cell of the pane, read from the grid. */
  const cells = (page, rect) =>
    page.evaluate((r) => {
      const grid = document.querySelector('[id$=_ratzilla_grid]')
      const rows = Array.from(grid.children, (row) =>
        Array.from(row.children).map((c) =>
          (c.textContent || ' ').replace(/ /g, ' '),
        ),
      )
      const body = rows
        .slice(r.y, r.y + r.height - 1)
        .map((row) => row.slice(r.x, r.x + r.width))
      return {
        gridRows: rows.length,
        gridCols: Math.max(...rows.map((row) => row.length)),
        bodyRows: body.length,
        halfBlocks: body.flat().filter((c) => c === '▀').length,
        bodyCells: body.flat().length,
      }
    }, rect)

  return {
    'workbench-studio-fractal': [
      async (page) => {
        const checks = {}
        const shot = (name) =>
          page.screenshot({
            path: join(OUT, `${name}.png`),
            clip: { x: 0, y: 0, width: 1440, height: 900 },
          })
        mkdirSync(OUT, { recursive: true })
        await page.waitForTimeout(800)

        // Before: the workbench at rest, with no Studio.
        const nodesBefore = await tree(page)
        await shot('00-before-open')
        const tabListsBefore = nodesBefore.filter(
          (n) => n.role === 'tabList',
        ).length
        const textBoxesBefore = nodesBefore.filter(
          (n) => n.role === 'textBox',
        ).length
        checks['before: no Studio region, tab or readout is on the page'] =
          !nodesBefore.some(
            (n) => n.id.endsWith('studio') || n.binding?.type === 'studio',
          ) &&
          !(await pageText(page)).includes('Fractal') &&
          !(await pageText(page)).includes(' fp ')

        // Open Studio by its chord (Mod+Alt+U).
        await page.keyboard.press(`${CHORD}u`)
        let home = await readout(page)
        for (let i = 0; i < 40 && home.fp === null; i++) {
          await page.waitForTimeout(100)
          home = await readout(page)
        }
        await page.waitForTimeout(300)
        home = await readout(page)
        await shot('01-after-open-home')
        checks[
          'Mod+Alt+U opens Studio: the Fractal Explorer region and its readout exist'
        ] = home.fp !== null
        if (home.fp === null) return checks

        // SIM-001: the pane, read from the semantic tree and the drawn cells.
        const nodes = await tree(page)
        const region = nodes.find(
          (n) => n.id.endsWith('/studio') && n.role === 'region',
        )
        const tab = nodes.find(
          (n) => n.role === 'tab' && n.binding?.type === 'studio',
        )
        const strip = nodes.find(
          (n) => n.role === 'tabList' && n.children.includes(tab.id),
        )
        const drawn = await cells(page, region.rect)
        const size = `${region.rect.width}x${region.rect.height}`
        checks[
          'SIM-001 the Studio tab is in the dock’s own tab strip, below which the region starts'
        ] = region.rect.y === strip.rect.y + strip.rect.height
        checks[
          'SIM-001 the region spans the strip’s full width (the pane’s width)'
        ] =
          region.rect.x === strip.rect.x &&
          region.rect.width === strip.rect.width
        checks[
          'SIM-001 the region reaches the bottom row of the grid (the pane’s height)'
        ] = region.rect.y + region.rect.height === drawn.gridRows
        checks[
          'SIM-001 every cell above the readout row is a drawn fractal cell (nothing blank, no chrome inside the pane)'
        ] = drawn.bodyCells > 0 && drawn.halfBlocks === drawn.bodyCells
        const tabsAfter = nodes.filter((n) => n.role === 'tabList')
        checks[
          'SIM-001 the dock gained exactly one tab (Studio) and no further tab strip'
        ] =
          tabsAfter.length === tabListsBefore &&
          strip.children.filter((id) => id.startsWith('tab:')).length ===
            nodesBefore.find((n) => n.id === strip.id)?.children.length + 1
        // Theo's own composer leaves the page while its tab is behind Studio's; none is added, and none lies in the Studio pane.
        const inPane = (n) =>
          n.rect &&
          n.rect.x >= region.rect.x &&
          n.rect.x < region.rect.x + region.rect.width &&
          n.rect.y >= region.rect.y &&
          n.rect.y < region.rect.y + region.rect.height
        checks[
          'SIM-001 no text box was added (no composer), and none lies inside the Studio pane'
        ] =
          nodes.filter((n) => n.role === 'textBox').length <= textBoxesBefore &&
          !nodes.some(
            (n) =>
              n.role === 'textBox' && !nodesBefore.some((b) => b.id === n.id),
          ) &&
          !nodes.some((n) => n.role === 'textBox' && inPane(n))
        const own = nodes.filter((n) =>
          n.id.startsWith(`${tab.id.replace(/^tab:/, '')}/`),
        )
        checks[
          'SIM-001 the pane owns only its region and status node (no title, roster, list or avatar roles)'
        ] =
          own.length === 2 &&
          own.every((n) => ['region', 'status'].includes(n.role))
        const added = nodes
          .filter((n) => !nodesBefore.some((b) => b.id === n.id))
          .map((n) => `${n.role}:${n.id}`)
        checks[
          'SIM-001 the only nodes Studio adds are the dock’s own tab and tab body, and its region and status (no title, roster, list, image or text box)'
        ] =
          added.length === 4 &&
          added.every((s) => /^(tab:tab:|tabPanel:|region:|status:)/.test(s))

        // SIM-002: change one parameter at a time and read the readout again.
        const log = [{ step: 'home', key: null, ...home }]
        const record = (step, key, r) => log.push({ step, key, ...r })
        checks['home: Mandelbrot at zoom 0, 128 iterations, rev 0'] =
          home.family === 'Mandelbrot' &&
          home.zoom === 0 &&
          home.iter === 128 &&
          home.rev === 0
        checks[
          `home fp ${home.fp} equals the native digest for this ${size} pane (computed natively)`
        ] = NATIVE[size]?.Mandelbrot === home.fp
        if (size === '80x24')
          checks[
            'home fp is the top 32 bits of the pinned 0x4ef4d1a7cb47cb15'
          ] = home.fp === '4ef4d1a7'

        const zoomIn = await press(page, '+', home)
        record('zoom in', '+', zoomIn)
        await shot('02-zoom-in')
        checks['+ zooms in: zoom 1, rev increments, fp changes'] =
          zoomIn.zoom === home.zoom + 1 &&
          zoomIn.rev > home.rev &&
          zoomIn.fp !== home.fp

        const pan = await press(page, 'ArrowRight', zoomIn)
        record('pan right', 'ArrowRight', pan)
        await shot('03-pan-right')
        checks[
          'ArrowRight pans: the centre moves, rev increments, fp changes'
        ] = pan.re !== zoomIn.re && pan.rev > zoomIn.rev && pan.fp !== zoomIn.fp

        const panUp = await press(page, 'ArrowUp', pan)
        record('pan up', 'ArrowUp', panUp)
        checks[
          'ArrowUp pans: the imaginary centre moves, rev increments, fp changes'
        ] = panUp.im !== pan.im && panUp.rev > pan.rev && panUp.fp !== pan.fp

        const more = await press(page, ']', panUp)
        record('more iterations', ']', more)
        await shot('04-more-iterations')
        checks['] raises iterations, rev increments, fp changes'] =
          more.iter > panUp.iter && more.rev > panUp.rev && more.fp !== panUp.fp

        const fewer = await press(page, '[', more)
        record('fewer iterations', '[', fewer)
        checks[
          '[ lowers iterations back, rev increments, and the fp returns to the earlier value (same parameters, same field)'
        ] =
          fewer.iter === panUp.iter &&
          fewer.rev > more.rev &&
          fewer.fp === panUp.fp

        const out = await press(page, '-', fewer)
        record('zoom out', '-', out)
        checks['- zooms out, rev increments, fp changes'] =
          out.zoom === fewer.zoom - 1 &&
          out.rev > fewer.rev &&
          out.fp !== fewer.fp

        const family = await press(page, 'f', out)
        record('family', 'f', family)
        await shot('05-julia-family')
        checks['f switches family, rev increments, fp changes'] =
          family.family !== out.family &&
          family.rev > out.rev &&
          family.fp !== out.fp
        checks[
          `the Julia fp ${family.fp} equals the native digest of the Julia home view for this ${size} pane`
        ] =
          family.family === 'Julia' &&
          family.zoom === 0 &&
          NATIVE[size]?.Julia === family.fp

        const julia = await press(page, 'ArrowLeft', family)
        record('pan left (Julia)', 'ArrowLeft', julia)
        checks['ArrowLeft pans the Julia view: rev increments, fp changes'] =
          julia.rev > family.rev && julia.fp !== family.fp

        const reset = await press(page, 'r', julia)
        record('reset', 'r', reset)
        await shot('06-reset')
        checks[
          'r resets to the family’s home: rev increments and the fp is the Julia home fp again (reset at home is a no-op and moves nothing)'
        ] =
          reset.rev > julia.rev &&
          reset.family === 'Julia' &&
          reset.fp === family.fp &&
          reset.zoom === 0

        const back = await press(page, 'f', reset)
        record('family back', 'f', back)
        checks[
          'f again returns to Mandelbrot, whose home fp equals the first reading'
        ] =
          back.rev > reset.rev &&
          back.family === 'Mandelbrot' &&
          back.fp === home.fp

        const fps = log.map((l) => l.fp)
        checks[
          'every step’s readout was read from the page after a real key press (rev strictly increases)'
        ] = log.every((l, i) => i === 0 || l.rev > log[i - 1].rev)
        checks[
          'the fp values over the changed parameter sets are not all one value (real computed output)'
        ] = new Set(fps).size >= 6

        writeFileSync(
          join(OUT, 'observed.json'),
          `${JSON.stringify({ pane: region.rect, strip: strip.rect, drawn, added, log }, null, 2)}\n`,
        )
        return checks
      },
    ],
  }
}
