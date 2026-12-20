// SOURCING: playwright-core through scripts/e2e/lib.mjs, the real runtime host,
// and one committed notebook publication (src/stories/fixtures/notebook-zigzag.json)
// that both boundaries send: the story mounts it, and the real stack's scripted
// agent writes it with `write_app`.
//
// AP-11 asks that one Observable example and one supported Python-backed example
// satisfy the same sizing, identity, cleanup and context requirements as an App,
// and that a static export advertises its limits. A notebook is only a notebook
// inside a frame the host owns, so this drives the real host — inline, the
// panel, the focused workspace — and reads what the frame itself reports.
//
// Two boundaries, one script:
//
//   node scripts/e2e/presentation-notebook.mjs            the real stack
//                                                        (scripts/e2e/stack.mjs):
//                                                        the real composer, the
//                                                        portal host, and an
//                                                        agent turn that writes
//                                                        the notebook
//                                                        (scripted-model.mjs).
//   E2E_UI_PORT=3000 node scripts/e2e/presentation-notebook.mjs --story
//                                                        `bun run dev`:
//                                                        /story/presentation-notebook
//                                                        (Observable) and
//                                                        /story/presentation-marimo
//                                                        (the recorded Python
//                                                        export), with the real
//                                                        host, panel and
//                                                        workspace, and no
//                                                        composer.
//
// Receipts are kept apart as contract §9 asks, and what a boundary cannot show is
// reported unavailable once (AP-14) rather than claimed: the marimo recording's
// static limits are a story fixture (the real stack has no recorded run for a
// notebook an agent just wrote), and the panel surface is proven at the story
// boundary (a bare notebook in the real answer offers the workspace, not the
// dock).
import { join } from 'node:path'
import { UI } from './config.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'

const STORY = process.argv.includes('--story')
const NOTEBOOK_STORY = '/story/presentation-notebook'
const MARIMO_STORY = '/story/presentation-marimo'
/** What the agent is asked, so the scripted model writes the exemplar. */
const ASK_FOR_NOTEBOOK = 'Show the zig-zag notebook.'

const session = await open(STORY ? NOTEBOOK_STORY : '/')
const { page } = session

// --------------------------------------------------------------- receipts

const receipts = {
  source: 'not checked at this boundary',
  build: 'not checked at this boundary',
  runtime: 'not checked yet',
  surface: 'not checked yet',
  interaction: 'not checked at this boundary',
}
const receipt = (name, what) => {
  receipts[name] = what
  log(`receipt ${name}: ${what}`)
}
const unavailable = (what, why) => {
  log(`UNAVAILABLE ${what}: ${why}`)
}

// ----------------------------------------------------------------- helpers

const pause = (ms) => page.waitForTimeout(ms)

const rect = (box) =>
  box && {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.width),
    height: Math.round(box.height),
  }

const close = (a, b, slack = 2) =>
  Boolean(a && b) &&
  Math.abs(a.x - b.x) <= slack &&
  Math.abs(a.y - b.y) <= slack &&
  Math.abs(a.width - b.width) <= slack &&
  Math.abs(a.height - b.height) <= slack

/** The notebook's frame, once its cells have drawn. */
async function notebookFrame(looks = 240) {
  for (let look = 0; look < looks; look++) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue
      const cells = await frame
        .evaluate(() => document.querySelectorAll('.cell').length)
        .catch(() => 0)
      if (cells > 0) return frame
    }
    await pause(250)
  }
  return undefined
}

/** What the frame says about itself: the cells, the stage, the control, the scroll. */
const frameReport = (frame) =>
  frame.evaluate(() => {
    const box = (element) => {
      if (!element) return null
      const r = element.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    const style = getComputedStyle(document.documentElement)
    const stage = document.querySelector('.cell[data-stage]')
    const eta = document.querySelector('.cell[data-cell-id="eta"]')
    const body = getComputedStyle(document.body)
    const padding = {
      top: parseFloat(body.paddingTop),
      right: parseFloat(body.paddingRight),
      bottom: parseFloat(body.paddingBottom),
      left: parseFloat(body.paddingLeft),
    }
    return {
      // The document's own content box: what a filling stage spans.
      content: {
        width: document.body.clientWidth - padding.left - padding.right,
        height: window.innerHeight - padding.top - padding.bottom,
      },
      padding,
      presentation: document.documentElement.dataset.theoremPresentation,
      available: {
        width: parseFloat(style.getPropertyValue('--theorem-available-width')),
        height: parseFloat(
          style.getPropertyValue('--theorem-available-height'),
        ),
      },
      inner: { width: window.innerWidth, height: window.innerHeight },
      cells: [...document.querySelectorAll('.cell')].map((cell) => ({
        id: cell.dataset.cellId,
        stage: cell.hasAttribute('data-stage'),
        box: box(cell),
      })),
      stage: box(stage),
      svg: box(stage?.querySelector('svg')),
      stageHeight: stage && getComputedStyle(stage).height,
      runs: Number(document.documentElement.dataset.zigStageRuns ?? 0),
      controls: (globalThis.theorem?.controls?.list?.() ?? []).map(
        (control) => control.name,
      ),
      params: document.querySelectorAll('.tv-param').length,
      inputs: eta?.querySelectorAll('input[type="range"]').length ?? 0,
      pickable: document.querySelectorAll('[data-entity-id]').length,
      images: document.querySelectorAll('img, svg').length,
      scroll: {
        height: document.scrollingElement.scrollHeight,
        client: document.scrollingElement.clientHeight,
        owner:
          document.scrollingElement === document.documentElement
            ? 'document'
            : 'body',
      },
      status: document.querySelector('[data-slot="notebook"] [role="status"]')
        ?.textContent,
      ask: Boolean(
        [...document.querySelectorAll('[data-slot="notebook"] button')].find(
          (button) => /^Ask about/.test(button.textContent ?? ''),
        ),
      ),
    }
  })

/** What the page says about the runtime the frame belongs to. */
const hostReport = () =>
  page.evaluate(() => {
    const box = (element) => {
      if (!element) return null
      const r = element.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    const runtime = document.querySelector('[data-slot="artifact-runtime"]')
    const slot = document.querySelector('[data-slot="artifact-runtime-slot"]')
    const iframe = runtime?.querySelector('iframe')
    return {
      runtimeId: runtime?.dataset.runtimeId ?? null,
      visible: runtime?.dataset.visible ?? null,
      overflow: runtime ? getComputedStyle(runtime).overflow : null,
      runtimeScroll: runtime
        ? { height: runtime.scrollHeight, client: runtime.clientHeight }
        : null,
      runtime: box(runtime),
      slot: box(slot),
      iframe: box(iframe),
      probe: iframe?.dataset.nbProbe ?? null,
      iframes: document.querySelectorAll('iframe').length,
      views: [
        ...document.querySelectorAll('[data-slot="artifact-runtime-view"]'),
      ]
        .map((view) => view.dataset.viewId)
        .filter(Boolean),
      workspace: box(document.querySelector('[data-workspace-surface]')),
      focused: box(
        document.querySelector('[data-slot="artifact-runtime-focused"]'),
      ),
      pageScroll: {
        height: document.scrollingElement.scrollHeight,
        client: document.scrollingElement.clientHeight,
      },
    }
  })

/** Marks the frame's iframe, so a reload or a second frame is caught. */
const probeFrame = async (probe) =>
  page.evaluate((id) => {
    const iframe = document.querySelector(
      '[data-slot="artifact-runtime"] iframe',
    )
    if (!iframe) return false
    iframe.dataset.nbProbe = id
    return true
  }, probe)

/** Opens the panel and moves the runtime into it, the way a person does. */
async function moveToPanel() {
  await page.getByRole('button', { name: 'Open panel' }).click()
  const passive = page.locator('[data-slot="artifact-runtime-passive"]').first()
  await passive.waitFor({ state: 'visible', timeout: 20_000 })
  await passive.getByRole('button', { name: 'Move here' }).click()
  await page
    .waitForFunction(
      () =>
        document
          .querySelector(
            '[data-slot="artifact-runtime-view"][data-interactive]',
          )
          ?.getAttribute('data-view-id')
          ?.startsWith('docked:') ?? false,
      undefined,
      { timeout: 20_000 },
    )
    .catch(() => undefined)
  await pause(800)
}

/** Gives the runtime back to the answer. */
async function moveToAnswer() {
  const closePanel = page.getByRole('button', { name: 'Close panel' })
  if (await closePanel.count()) await closePanel.click()
  const passive = page.locator('[data-slot="artifact-runtime-passive"]').first()
  if (await passive.count()) {
    await passive.waitFor({ state: 'visible', timeout: 20_000 })
    await passive.getByRole('button', { name: 'Move here' }).click()
  }
  await page
    .waitForFunction(
      () =>
        document
          .querySelector(
            '[data-slot="artifact-runtime-view"][data-interactive]',
          )
          ?.getAttribute('data-view-id')
          ?.startsWith('inline:') ?? false,
      undefined,
      { timeout: 20_000 },
    )
    .catch(() => undefined)
  await pause(800)
}

/** The host's own way into the workspace: the notebook's Open control. */
async function openWorkspace() {
  if (await page.locator('[data-slot="artifact-runtime-focused"]').count())
    return
  const open = page.getByRole('button', { name: 'Open in larger view' }).first()
  await open.focus()
  await open.press('Enter')
  await page
    .locator('[data-slot="artifact-runtime-focused"]')
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
  await pause(800)
}

async function closeWorkspace() {
  await page.getByRole('button', { name: 'Show conversation' }).first().click()
  await page
    .locator('[data-slot="artifact-runtime-focused"]')
    .first()
    .waitFor({ state: 'detached', timeout: 30_000 })
  await pause(800)
}

/** Moves the notebook's own input, as a person drags it. */
async function moveInput(frame, value) {
  await frame.evaluate((next) => {
    const input = document.querySelector(
      '.cell[data-cell-id="eta"] input[type="range"]',
    )
    input.value = next
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
  await pause(900)
}

// ------------------------------------------------------- the notebook arrives

let frame
if (STORY) {
  frame = await notebookFrame()
  receipt(
    'source',
    'the exemplar is a story fixture compiled by the dev server, from src/stories/fixtures/notebook-zigzag.json',
  )
} else {
  const { turns } = await import('./turns.mjs')
  const { SCRIPTED_MODEL } = await import('./config.mjs')
  const thread = turns(session)
  await thread.setPreferences(
    [],
    `${SCRIPTED_MODEL.provider}/${SCRIPTED_MODEL.model}`,
  )
  const composer = page.getByRole('textbox', {
    name: 'Message input',
    exact: true,
  })
  log('asking the agent for the notebook')
  await thread.send(ASK_FOR_NOTEBOOK, {
    box: composer,
    keys: 'ControlOrMeta+Enter',
  })
  const run = await thread.ended()
  check(
    'AP-13 the turn that writes the notebook ended',
    Boolean(run?.outcome),
    run?.outcome,
  )
  await pause(2_000)
  frame = await notebookFrame()
  receipt(
    'source',
    'the agent wrote the notebook with write_app (artifact form observable); its document is the answer\u2019s',
  )
}

check('AP-11 the notebook\u2019s frame mounted in the host', Boolean(frame))
if (!frame) {
  await page.screenshot({
    path: join(SHOTS, 'presentation-notebook-no-frame.png'),
  })
  await finish(session)
}

const probe = `nb-${Date.now()}`
const framed = await probeFrame(probe)
const first = await hostReport()
receipt(
  'runtime',
  `runtime ${first.runtimeId}, frame marked ${probe}, view ${first.views.join(', ')}`,
)
check(
  'AP-11 the notebook is a real iframe in one runtime element',
  framed && first.iframes === 1,
  `${first.iframes} iframe(s)`,
)
if (!STORY) {
  const named = await page.evaluate(() => {
    const dialog = document.querySelector('[data-slot="inline-artifact"]')
    const runtime = document.querySelector('[data-slot="artifact-runtime"]')
    const view = document.querySelector(
      '[data-slot="artifact-runtime-view"][data-interactive]',
    )
    return {
      artifactId: dialog?.getAttribute('data-artifact-id') ?? null,
      view: view?.getAttribute('data-view-id') ?? null,
      runtimeId: runtime?.dataset.runtimeId ?? null,
    }
  })
  receipt(
    'surface',
    named.artifactId
      ? `artifact ${named.artifactId} on the answer's inline surface, runtime ${named.runtimeId}`
      : `the notebook is drawn bare in the answer (view ${named.view}), runtime ${named.runtimeId}`,
  )
}

// ------------------------------------------------- AP-11: inline is a document

// The cells run, draw and register their controls a moment after the frame
// connects: read the settled document, not the first paint.
await frame
  .waitForFunction(
    () =>
      document.querySelector('.cell[data-stage] svg') !== null &&
      (globalThis.theorem?.controls?.list?.().length ?? 0) > 0,
    undefined,
    { timeout: 60_000 },
  )
  .catch(() => undefined)
await pause(600)
let report = await frameReport(frame)
check(
  'AP-11 inline, the notebook is told it is a document',
  report.presentation === 'inline',
  report.presentation,
)
const table = report.cells.find((cell) => cell.id === 'table')
check(
  'AP-11 inline, the stage cell keeps the document\u2019s flow, not the frame\u2019s height',
  Boolean(report.stage && table) &&
    report.stage.height < report.inner.height * 0.9 &&
    table.box.y >= report.stage.y + report.stage.height - 2,
  `stage ${Math.round(report.stage?.height ?? 0)}px of ${report.inner.height}px, table at ${Math.round(table?.box.y ?? 0)}`,
)
const inlineLine = await page.evaluate(() => {
  const surface = document.querySelector('[data-slot="notebook"]')
  const line = surface?.firstElementChild
  return line ? Math.round(line.getBoundingClientRect().height) : 0
})
const surfaceHeight = await page.evaluate(() => {
  const surface = document.querySelector('[data-slot="notebook"]')
  return surface ? Math.round(surface.getBoundingClientRect().height) : 0
})
check(
  'AP-11 inline, the runtime element is the document\u2019s own height, not a fixed room',
  Math.abs((first.runtime?.height ?? 0) - (first.slot?.height ?? 0)) <= 2 &&
    Math.abs((first.runtime?.height ?? 0) - surfaceHeight) <= 2 &&
    Math.abs(
      (first.runtime?.height ?? 0) -
        (inlineLine + 8 + (first.iframe?.height ?? 0)),
    ) <= 2,
  `runtime ${first.runtime?.height}, slot ${first.slot?.height}, surface ${surfaceHeight}, line ${inlineLine} + 8 + frame ${first.iframe?.height}`,
)
check(
  'AP-11 inline, one scroll owner: the notebook\u2019s document scrolls, and the runtime element is not a second scroller',
  report.scroll.owner === 'document' &&
    report.scroll.height >= report.scroll.client &&
    first.overflow !== 'hidden' &&
    (first.runtimeScroll?.height ?? 0) <=
      (first.runtimeScroll?.client ?? 0) + 1,
  `frame ${report.scroll.height}/${report.scroll.client}, runtime overflow ${first.overflow} ${JSON.stringify(first.runtimeScroll)}`,
)
const runsInline = report.runs
check(
  'AP-11 the stage cell drew a picture and named one control',
  Boolean(report.svg) &&
    report.runs >= 1 &&
    report.controls.join(',') === 'eta' &&
    report.params === 1,
  `runs ${report.runs}, svg ${Boolean(report.svg)}, controls ${report.controls.join(',')}, ${report.params} param(s)`,
)
await page.screenshot({
  path: join(SHOTS, 'presentation-notebook-inline.png'),
})

// --------------------------------------------- AP-11: a re-run, and cleanup

// A person moves the notebook's own input: the cells that read it run again.
const beforeMove = await frameReport(frame)
await moveInput(frame, '0.4')
const moved = await frameReport(frame)
check(
  'AP-11 moving the named control runs the cells that read it',
  moved.runs > beforeMove.runs,
  `${beforeMove.runs} \u2192 ${moved.runs}`,
)
check(
  'AP-11 a re-run leaves one picture and one control, not a second of either',
  (await frame.evaluate(
    () => document.querySelectorAll('.cell[data-stage] svg').length,
  )) === 1 &&
    moved.params === 1 &&
    moved.controls.join(',') === 'eta' &&
    moved.inputs === 1,
  `svg ${await frame.evaluate(() => document.querySelectorAll('.cell[data-stage] svg').length)}, params ${moved.params}, controls ${moved.controls.join(',')}, inputs ${moved.inputs}`,
)
check(
  'AP-11 no second frame accumulates',
  (await hostReport()).iframes === 1,
  String((await hostReport()).iframes),
)

// The input takes the notebook's width, so a re-measured notebook is a cell
// that runs again — the registration that is disposed and replaced.
const beforeResize = await frameReport(frame)
await page.setViewportSize({ width: 700, height: 900 })
await pause(1_500)
const resized = await frameReport(frame)
check(
  'AP-11 a re-measured notebook runs its input cell again, and keeps one control',
  resized.runs > beforeResize.runs &&
    resized.controls.join(',') === 'eta' &&
    resized.params === 1 &&
    resized.inputs === 1,
  `runs ${beforeResize.runs} \u2192 ${resized.runs}, controls ${resized.controls.join(',')}, params ${resized.params}`,
)
check(
  'AP-12 a narrow notebook keeps its picture and its control usable',
  (resized.svg?.width ?? 0) > 200 &&
    (resized.svg?.height ?? 0) > 100 &&
    resized.params === 1,
  `svg ${Math.round(resized.svg?.width ?? 0)}\u00d7${Math.round(resized.svg?.height ?? 0)}`,
)
await page.screenshot({
  path: join(SHOTS, 'presentation-notebook-narrow.png'),
})
await page.setViewportSize({ width: 1440, height: 900 })
await pause(1_500)

// ------------------------------------------------------ AP-11: the panel

if (STORY) {
  await moveToPanel()
  const panel = await hostReport()
  report = await frameReport(frame)
  check(
    'AP-11 in the panel, the frame is told the panel\u2019s mode',
    report.presentation === 'panel',
    report.presentation,
  )
  check(
    'AP-11 in the panel, the stage fills the room the holder gives it',
    Math.abs((report.stage?.height ?? 0) - (report.content?.height ?? 0)) <=
      2 &&
      Math.abs((report.stage?.width ?? 0) - (report.content?.width ?? 0)) <= 2,
    `stage ${Math.round(report.stage?.height ?? 0)}x${Math.round(report.stage?.width ?? 0)} of the document\u2019s ${Math.round(report.content?.height ?? 0)}x${Math.round(report.content?.width ?? 0)}`,
  )
  check(
    'AP-11 the stage\u2019s own SVG fills the stage',
    Math.abs((report.svg?.height ?? 0) - (report.stage?.height ?? 0)) <= 2,
    `svg ${Math.round(report.svg?.height ?? 0)} of ${Math.round(report.stage?.height ?? 0)}`,
  )
  check(
    'AP-05 one scroll owner: the notebook\u2019s document scrolls inside the frame, and the runtime element does not',
    report.scroll.height > report.scroll.client &&
      panel.overflow === 'hidden' &&
      (panel.runtimeScroll?.height ?? 0) <=
        (panel.runtimeScroll?.client ?? 0) + 1,
    `frame ${report.scroll.height}/${report.scroll.client}, runtime overflow ${panel.overflow} ${JSON.stringify(panel.runtimeScroll)}`,
  )
  check(
    'AP-11 the panel shows the same runtime and the same frame',
    panel.runtimeId === first.runtimeId && panel.probe === probe,
    `${panel.runtimeId} / ${panel.probe}`,
  )
  await page.screenshot({
    path: join(SHOTS, 'presentation-notebook-panel.png'),
  })

  // -------------------------------------------------- AP-11: the workspace

  await openWorkspace()
  const focused = await hostReport()
  report = await frameReport(frame)
  check(
    'AP-11 in the workspace, the frame is told the expanded mode',
    report.presentation === 'expanded',
    report.presentation,
  )
  check(
    'AP-11 the workspace gives the notebook the whole column',
    close(focused.runtime, focused.workspace) &&
      Math.abs((report.stage?.height ?? 0) - (report.content?.height ?? 0)) <=
        2,
    `${JSON.stringify(focused.runtime)} vs ${JSON.stringify(focused.workspace)}, stage ${Math.round(report.stage?.height ?? 0)} of ${Math.round(report.content?.height ?? 0)}`,
  )
  check(
    'AP-11 the same runtime and frame followed the notebook into the workspace',
    focused.runtimeId === first.runtimeId &&
      focused.probe === probe &&
      focused.iframes === 1,
    `${focused.runtimeId} / ${focused.probe}`,
  )
  await page.screenshot({
    path: join(SHOTS, 'presentation-notebook-focused.png'),
  })

  await closeWorkspace()
  const back = await hostReport()
  check(
    'AP-11 the workspace gives the notebook back to the panel it came from',
    back.runtimeId === first.runtimeId &&
      back.probe === probe &&
      back.iframes === 1,
    `${back.runtimeId} / ${back.probe} / ${back.iframes} frame(s)`,
  )

  // ------------------------------------------------------ AP-11: inline again

  await moveToAnswer()
  const again = await hostReport()
  report = await frameReport(frame)
  check(
    'AP-11 the same runtime came back inline, with the same frame',
    again.runtimeId === first.runtimeId &&
      again.probe === probe &&
      report.presentation === 'inline' &&
      again.iframes === 1,
    `${again.runtimeId} / ${again.probe} / ${report.presentation}`,
  )
  check(
    'AP-11 the value the person set survived every move',
    (await frame.evaluate(() => {
      const input = document.querySelector(
        '.cell[data-cell-id="eta"] input[type="range"]',
      )
      return input ? Number(input.value) : Number.NaN
    })) === 0.4,
    'the control still reads 0.4',
  )
  check(
    'AP-11 the named control is still the one the agent would find',
    report.controls.join(',') === 'eta' && report.params === 1,
    `${report.controls.join(',')} / ${report.params}`,
  )
} else {
  // The real answer offers the workspace, not the dock: a notebook is drawn
  // bare, and its own control opens the larger view.
  await openWorkspace()
  const focused = await hostReport()
  report = await frameReport(frame)
  check(
    'AP-11 in the workspace, the frame is told the expanded mode',
    report.presentation === 'expanded',
    report.presentation,
  )
  check(
    'AP-11 the workspace gives the notebook the whole column',
    close(focused.runtime, focused.workspace) &&
      Math.abs((report.stage?.height ?? 0) - (report.content?.height ?? 0)) <=
        2,
    `${JSON.stringify(focused.runtime)} vs ${JSON.stringify(focused.workspace)}, stage ${Math.round(report.stage?.height ?? 0)} of ${Math.round(report.content?.height ?? 0)}`,
  )
  check(
    'AP-11 the same runtime and frame followed the notebook into the workspace',
    focused.runtimeId === first.runtimeId &&
      focused.probe === probe &&
      focused.iframes === 1,
    `${focused.runtimeId} / ${focused.probe}`,
  )
  await page.screenshot({
    path: join(SHOTS, 'presentation-notebook-focused.png'),
  })
  await closeWorkspace()
  const again = await hostReport()
  report = await frameReport(frame)
  check(
    'AP-11 the same runtime came back inline, with the same frame',
    again.runtimeId === first.runtimeId &&
      again.probe === probe &&
      report.presentation === 'inline' &&
      again.iframes === 1,
    `${again.runtimeId} / ${again.probe} / ${report.presentation}`,
  )
  unavailable(
    'AP-11 the panel surface at the real stack',
    'a notebook is drawn bare in the answer and offers the workspace, not the dock; the panel is proven at the story boundary, where the dock is mounted',
  )
}

// ------------------------------------------------------ AP-11: asking about it

if (STORY) {
  check(
    'AP-11 the notebook offers a question about itself',
    await page
      .getByRole('button', { name: /^Ask about/ })
      .first()
      .isVisible(),
  )
  unavailable(
    'AP-11 the question naming the revision shown',
    'the story mounts no composer: the reference a notebook hands over has nowhere to land',
  )
} else {
  const ask = page.getByRole('button', { name: /^Ask about/ }).first()
  check(
    'AP-11 the notebook offers a question about itself',
    await ask.isVisible(),
  )
  await ask.click()
  await pause(1_200)
  // What the ask put in front of the person: a reference naming this notebook.
  // The revision it names is carried in the reference, not the label, and is
  // checked where it can be read exactly (notebook-artifact.test.tsx).
  const held = await page.evaluate(() => {
    const context = document.querySelector('ul[aria-label="Context"]')
    return {
      chips: [...(context?.querySelectorAll('li') ?? [])].map(
        (item) => item.textContent?.trim() ?? '',
      ),
      composer: Boolean(
        document.querySelector(
          '.aui-composer-input [data-appearance-part="editor-viewport"]',
        ),
      ),
    }
  })
  check(
    'AP-11 the question names the notebook it is about',
    held.chips.some((chip) => /zig-zag/i.test(chip)),
    held.chips.join(' | ').slice(0, 160),
  )
  check(
    'AP-11 the composer took the reference, ready for the next turn',
    held.composer && held.chips.length > 0,
    `${held.chips.length} reference(s)`,
  )
  receipt(
    'interaction',
    `asked about the notebook; the composer holds ${held.chips.length} reference naming it`,
  )
}

// ---------------------------------------- AP-11: the Python-backed example

if (!STORY) {
  unavailable(
    'AP-11 a marimo recording\u2019s static limits at the real stack',
    'a notebook an agent writes in this turn has no recorded run: outputs come from a run on a registered host, and none is connected here. The recorded export is proven at the story boundary (fixtures/cpu-gpu-model).',
  )
} else {
  await page.goto(`${UI}${MARIMO_STORY}`, { waitUntil: 'domcontentloaded' })
  frame = await notebookFrame()
  check(
    'AP-11 the marimo notebook\u2019s frame mounted in the host',
    Boolean(frame),
  )
  if (frame) {
    const python = await page.evaluate(() => {
      const surface = document.querySelector('[data-slot="notebook"]')
      return {
        form: surface?.getAttribute('data-form'),
        status: surface?.querySelector('[role="status"]')?.textContent ?? '',
        run: Boolean(
          [...(surface?.querySelectorAll('button') ?? [])].find((button) =>
            /Run notebook/.test(button.textContent ?? ''),
          ),
        ),
        ask: Boolean(
          [...(surface?.querySelectorAll('button') ?? [])].find((button) =>
            /^Ask about/.test(button.textContent ?? ''),
          ),
        ),
      }
    })
    const recorded = await frameReport(frame)
    const runtimeBefore = await hostReport()
    check(
      'AP-11 a marimo recording says it is a picture, and what that costs',
      python.form === 'marimo' &&
        /These outputs are a recording/.test(python.status) &&
        /needs a page running the notebook/.test(python.status) &&
        !/Running it again needs/.test(python.status),
      python.status.slice(0, 200),
    )
    check(
      'AP-11 a recording shows its outputs as pictures, nominates no stage, and names no control',
      (recorded.images ?? 0) > 0 &&
        recorded.stage === null &&
        recorded.controls.length === 0 &&
        (recorded.cells?.length ?? 0) > 0,
      `${recorded.images} image/svg, stage ${Boolean(recorded.stage)}, controls ${recorded.controls.join(',') || 'none'}`,
    )
    check(
      'AP-11 the Python example is hosted as one runtime, like the Observable one',
      runtimeBefore.iframes === 1 && runtimeBefore.views.length === 1,
      `${runtimeBefore.iframes} frame(s), views ${runtimeBefore.views.join(', ')}`,
    )
    await page.screenshot({
      path: join(SHOTS, 'presentation-notebook-marimo-inline.png'),
    })

    // The panel takes it: a recording has no stage cell, so the document keeps
    // its flow inside the room, with the frame as the one scroll owner.
    await moveToPanel()
    const panel = await hostReport()
    const inPanel = await frameReport(frame)
    check(
      'AP-11 in the panel, a recorded notebook is a document in the room, told so',
      inPanel.presentation === 'panel' &&
        panel.overflow === 'hidden' &&
        (panel.runtimeScroll?.height ?? 0) <=
          (panel.runtimeScroll?.client ?? 0) + 1,
      `${inPanel.presentation}, overflow ${panel.overflow}`,
    )
    check(
      'AP-11 the panel shows the same runtime and frame',
      panel.runtimeId === runtimeBefore.runtimeId &&
        panel.probe === runtimeBefore.probe &&
        panel.iframes === 1,
      `${panel.runtimeId} / ${panel.iframes} frame(s)`,
    )
    await page.screenshot({
      path: join(SHOTS, 'presentation-notebook-marimo-panel.png'),
    })

    // The run path drops the recording's sentence: what it can do is only what
    // a page running the notebook can do.
    if (python.run) {
      const run = page.getByRole('button', { name: 'Run notebook' }).first()
      await run.focus()
      await run.press('Enter')
      await pause(1_500)
      const running = await page.evaluate(
        () =>
          document.querySelector('[data-slot="notebook"] [role="status"]')
            ?.textContent ?? '',
      )
      check(
        'AP-11 the run path drops the recording\u2019s limits, and claims only what it runs',
        /Pyodide/.test(running) &&
          !/These outputs are a recording/.test(running),
        running.slice(0, 160),
      )
      const back = page.getByRole('button', { name: 'View result' }).first()
      if (await back.count()) {
        await back.focus()
        await back.press('Enter')
        await pause(1_500)
      }
      check(
        'AP-11 going back to the recording says so again',
        /These outputs are a recording/.test(
          await page.evaluate(
            () =>
              document.querySelector('[data-slot="notebook"] [role="status"]')
                ?.textContent ?? '',
          ),
        ),
      )
    } else {
      unavailable(
        'AP-11 the run path dropping the recording',
        'this host offers no browser run for the notebook',
      )
    }
    await moveToAnswer()
  }
}

log('receipts:')
for (const [name, what] of Object.entries(receipts)) log(`  ${name}: ${what}`)

await finish(session)
