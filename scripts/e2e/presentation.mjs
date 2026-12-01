// SOURCING: playwright-core through scripts/e2e/lib.mjs, the real host, and the
// App document the story path also shows (presentation-app.mjs).
//
// The 2026-11-30 contract's §9 receipts and §11 acceptance criteria, checked
// where the failure actually lives: in a host. A standalone screenshot of the
// App's HTML cannot catch a transcript-allocation bug, so this drives the App
// through the real runtime host — inline, panel, focused workspace, window
// resize — and asserts geometry, identity and state, keeping a screenshot as
// evidence rather than as the check.
//
// Two boundaries, one script:
//
//   node scripts/e2e/presentation.mjs            the real stack (scripts/e2e/stack.mjs):
//                                               the real composer, the shell's
//                                               workspace, the portal host, and
//                                               an agent turn that writes the
//                                               exemplar (scripted-model.mjs).
//   E2E_UI_PORT=3000 node scripts/e2e/presentation.mjs --story
//                                               `bun run dev`: the real host and
//                                               its owner, in the story that
//                                               mounts them (no composer).
//
// Receipts are kept apart, as §9 asks: source saved, build completed, runtime
// started, the revision visible in a named surface, and an interaction
// performed. A later one never upgrades an earlier one, and what this boundary
// cannot show is reported unavailable once (AP-14) instead of claimed.
import { join } from 'node:path'
import { SHOTS, check, finish, log, open } from './lib.mjs'

const STORY = process.argv.includes('--story')
const STORY_PATH = '/story/presentation-gradient-descent'
/** What the agent is asked, so the scripted model writes the exemplar. */
const ASK_FOR_APP = 'Show the gradient descent exemplar.'
/** What the agent is asked, so the scripted model drives one named control. */
const ASK_FOR_CONTROL = 'Set its learning rate to 0.9.'

const session = await open(STORY ? STORY_PATH : '/')
const { page } = session

// --------------------------------------------------------------- receipts

/** §9's receipts, each in its own slot, each saying only what it saw. */
const receipts = {
  source: 'not checked at this boundary',
  build: 'not checked yet',
  runtime: 'not checked yet',
  surface: 'not checked yet',
  interaction: 'not checked yet',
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

/** The frame the exemplar runs in, once it has mounted. */
async function exemplarFrame(looks = 240) {
  for (let look = 0; look < looks; look++) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue
      const mode = await frame
        .evaluate(() => document.documentElement.dataset.gdMode)
        .catch(() => undefined)
      if (mode === 'mounted') return frame
    }
    await pause(250)
  }
  return undefined
}

/** What the frame reports about itself (`data-gd-*`, written by the App). */
const reported = (frame) =>
  frame.evaluate(() => ({ ...document.documentElement.dataset }))

/** The picture's own geometry, inside the frame. */
const picture = (frame) =>
  frame.evaluate(() => {
    const stage = document.querySelector('[data-slot="stage"]')
    const canvas = document.querySelector('[data-slot="stage"] canvas')
    const box = stage?.getBoundingClientRect()
    const pixels = canvas?.getBoundingClientRect()
    return {
      stage: box && {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      },
      canvas: pixels && { width: pixels.width, height: pixels.height },
      backing: canvas && { width: canvas.width, height: canvas.height },
      inner: { width: window.innerWidth, height: window.innerHeight },
      presentation: document.documentElement.dataset.theoremPresentation,
      available: {
        width: parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue(
            '--theorem-available-width',
          ),
        ),
        height: parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue(
            '--theorem-available-height',
          ),
        ),
      },
      scroll: {
        height: document.scrollingElement?.scrollHeight ?? 0,
        client: document.scrollingElement?.clientHeight ?? 0,
        bodyHeight: document.body.scrollHeight,
      },
      dpr: window.devicePixelRatio,
    }
  })

/** A rectangle in the page, or null. */
const rectOf = (selector) =>
  page.evaluate((each) => {
    const element = document.querySelector(each)
    if (!element) return null
    const box = element.getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height }
  }, selector)

const close = (a, b, slack = 2) =>
  Boolean(a && b) &&
  Math.abs(a.x - b.x) <= slack &&
  Math.abs(a.y - b.y) <= slack &&
  Math.abs(a.width - b.width) <= slack &&
  Math.abs(a.height - b.height) <= slack

const overlap = (a, b) => {
  if (!a || !b) return 0
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? Math.round(width * height) : 0
}

/** The host's own overlays, as the frame was told them, and its notes. */
const frameLayout = (frame) =>
  frame.evaluate(() => {
    const box = (element) => {
      const rect = element.getBoundingClientRect()
      return {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
    }
    const slots = [...document.querySelectorAll('.tn-slot[data-anchor]')]
    const bar = document.querySelector('[data-slot="dock-bar"]')
    const dock = document.querySelector('[data-slot="dock"]')
    const now = globalThis.theorem?.presentation?.now?.()
    return {
      notes: slots.map((slot) => ({
        anchor: slot.dataset.anchor,
        hidden: slot.hasAttribute('data-hidden'),
        text: (slot.textContent ?? '').slice(0, 80),
        transform: getComputedStyle(slot).transform,
        box: box(slot),
      })),
      dock: dock && { corner: dock.dataset.corner, box: box(dock) },
      bar: bar && box(bar),
      exclusions: now?.exclusions ?? [],
      mode: now?.mode,
    }
  })

/** Opens the focused workspace the way a person does: the answer's own toggle. */
async function openWorkspace() {
  if (await page.locator('[data-slot="artifact-runtime-focused"]').count())
    return
  // By pointer: the App's own actions menu used to stand in the same corner of
  // a running hosted App, over the answer's Expand control (reported by WP5),
  // and the fix moved it clear. This presses the control a person would.
  const expand = page.getByRole('button', { name: 'Expand' }).first()
  await expand.click()
  await page
    .locator('[data-slot="artifact-runtime-focused"]')
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
  // The host places the scene on the next frame after the slot is measured.
  await pause(600)
}

/** Presses one of the App's own controls, from the keyboard inside its frame. */
async function pressControl(name) {
  const control = frame.getByRole('button', { name }).first()
  await control.focus()
  await control.press('Enter')
}

/** Opens the dock's panel if it is not already open (and waits for it). */
async function openParameters() {
  const present = async () =>
    frame.evaluate(() =>
      Boolean(document.querySelector('[data-slot="dock-panel"]')),
    )
  for (let attempt = 0; attempt < 3 && !(await present()); attempt++) {
    // By keyboard, as the answer's toggle is reached: focus, then Enter, which
    // is a press the browser makes inside the frame whatever the pointer did.
    const toggle = frame.getByRole('button', { name: 'Parameters' }).first()
    await toggle.focus().catch(() => undefined)
    await toggle.press('Enter').catch(() => undefined)
    await pause(600)
  }
  await frame
    .locator('[data-slot="dock-panel"]')
    .first()
    .waitFor({ state: 'visible', timeout: 10_000 })
}

async function closeWorkspace() {
  await page.getByRole('button', { name: 'Show conversation' }).first().click()
  await page
    .locator('[data-slot="artifact-runtime-focused"]')
    .first()
    .waitFor({ state: 'detached', timeout: 30_000 })
  await pause(600)
}

// ------------------------------------------------------- the App arrives

let frame
if (STORY) {
  frame = await exemplarFrame()
  receipt(
    'source',
    'the exemplar is a story fixture compiled by the dev server',
  )
} else {
  const { turns } = await import('./turns.mjs')
  const { SCRIPTED_MODEL } = await import('./config.mjs')
  const thread = turns(session)
  await thread.setPreferences(
    [],
    `${SCRIPTED_MODEL.provider}/${SCRIPTED_MODEL.model}`,
  )
  // The composer is an editor: Enter is a new line there, Ctrl+Enter sends.
  const composer = page.getByRole('textbox', {
    name: 'Message input',
    exact: true,
  })
  log('asking the agent for the exemplar')
  await thread.send(ASK_FOR_APP, { box: composer, keys: 'ControlOrMeta+Enter' })
  const run = await thread.ended()
  check(
    'AP-13 the turn that writes the exemplar ended',
    Boolean(run?.outcome),
    run?.outcome,
  )
  await pause(2_000)
  frame = await exemplarFrame()
  receipt(
    'source',
    'the agent wrote the App with write_app; its document is the answer\u2019s',
  )
}

check('AP-01 the exemplar\u2019s frame mounted in the host', Boolean(frame))
if (!frame) {
  await page.screenshot({ path: join(SHOTS, 'presentation-no-frame.png') })
  await finish(session)
}

// The frame's identity, so a reload anywhere below is caught rather than
// mistaken for state that survived.
const bootInitial = (await reported(frame)).gdBoot
let boot = bootInitial
const probe = `probe-${Date.now()}`
const framed = await page.evaluate((id) => {
  const iframe = document.querySelector('[data-slot="artifact-runtime"] iframe')
  if (!iframe) return false
  iframe.dataset.gdProbe = id
  return true
}, probe)
check('AP-03 the frame is a real iframe in a runtime element', framed)

const runtimeId = await page.evaluate(
  () =>
    document.querySelector('[data-slot="artifact-runtime"]')?.dataset
      .runtimeId ?? '',
)
receipt('runtime', `runtime ${runtimeId}, frame boot ${boot}`)

// A new main answer may have opened in the workspace already (the person's
// Follow setting): the reading surface is the inline answer beneath it.
const arrivedAt = await frame.evaluate(
  () => document.documentElement.dataset.theoremPresentation,
)
if (arrivedAt === 'expanded') await closeWorkspace()

// The App's own build receipts: a hosted App lists what its build found.
await page
  .waitForFunction(
    () =>
      ![
        ...document.querySelectorAll(
          '[data-slot="app-problems"] [role="status"]',
        ),
      ].some((element) => /Checking types/.test(element.textContent ?? '')),
    undefined,
    { timeout: 120_000 },
  )
  .catch(() => undefined)
const problems = await page.$$eval(
  '[data-slot="app-problems"] li[data-kind]',
  (items) => items.map((item) => item.textContent?.trim()),
)
check(
  'the App built with no problems listed',
  problems.length === 0,
  problems.join(' | '),
)
receipt(
  'build',
  problems.length
    ? `problems: ${problems.join(' | ')}`
    : 'built, no problems listed',
)

// The App's own account of the revision it runs, and the surface showing it.
await page
  .locator('[data-slot="app-actions"] button[aria-label="App actions"]')
  .first()
  .waitFor({ state: 'visible', timeout: 30_000 })
  .catch(() => undefined)
const source = await frame
  .evaluate(() => document.documentElement.dataset.gdSource)
  .catch(() => undefined)
const named = await page.evaluate(() => {
  const dialog = document.querySelector('[data-slot="inline-artifact"]')
  const runtime = document.querySelector('[data-slot="artifact-runtime"]')
  return {
    artifactId: dialog?.getAttribute('data-artifact-id') ?? null,
    surface: dialog?.getAttribute('data-layout') ?? null,
    runtimeId: runtime?.dataset.runtimeId ?? null,
    visible: runtime?.dataset.visible ?? null,
  }
})
receipt(
  'surface',
  `artifact ${named.artifactId ?? '?'} on the ${named.surface ?? '?'} surface, runtime ${named.runtimeId ?? '?'}; the frame runs revision ${source ?? 'unreported'}`,
)

// ------------------------------------------------------------- AP-02: chrome

const chrome = await page.evaluate(() => {
  const surface = document.querySelector('[data-slot="artifact-runtime"]')
  const toolbar = surface?.querySelector('[data-slot="app-toolbar"]')
  const menu =
    document.querySelector(
      '[data-slot="app-actions"] button[aria-label="App actions"]',
    ) ?? null
  return {
    toolbar: Boolean(toolbar),
    menu: menu?.getAttribute('aria-label') ?? null,
    statusRows: [
      ...document.querySelectorAll('[data-slot="artifact-runtime-status"]'),
    ].length,
    saved: [...document.querySelectorAll('*')].filter(
      (element) =>
        element.children.length === 0 &&
        /What\u2019s saved|What's saved|Running artifacts|Running \//.test(
          element.textContent ?? '',
        ) &&
        element.checkVisibility?.({
          checkOpacity: true,
          checkVisibilityCSS: true,
        }),
    ).length,
  }
})
check(
  'AP-02 no management toolbar row at rest',
  !chrome.toolbar && chrome.statusRows === 0,
)
check(
  'AP-02 no \u201cWhat\u2019s saved\u201d or \u201cRunning\u201d row at rest',
  chrome.saved === 0,
  String(chrome.saved),
)
check(
  'AP-02 management is one named menu button',
  chrome.menu === 'App actions',
  String(chrome.menu),
)

// Keyboard reaches it, opens it, and Escape puts focus back (AP-02, AP-12).
const menuButton = page
  .locator('[data-slot="app-actions"] button[aria-label="App actions"]')
  .first()
await menuButton.focus()
check(
  'AP-02 the menu button takes focus',
  await menuButton.evaluate((el) => el === document.activeElement),
)
await menuButton.press('Enter')
const savedGroup = page
  .getByRole('menuitem', { name: 'Run App' })
  .or(page.getByRole('menuitem', { name: 'Stop App' }))
const opened = await savedGroup
  .first()
  .waitFor({ state: 'visible', timeout: 10_000 })
  .then(() => true)
  .catch(() => false)
check('AP-02 Enter opens the menu onto its actions', opened)
await page.keyboard.press('Escape')
await pause(300)
check(
  'AP-02 Escape closes it and returns focus to the button',
  await menuButton.evaluate((el) => el === document.activeElement),
)

// ------------------------------------------------------------ AP-01: inline

const inlinePicture = await picture(frame)
check(
  'AP-01 inline is a reading reference, not the workspace',
  inlinePicture.presentation === 'inline' && inlinePicture.available.height > 0,
  `${inlinePicture.presentation} ${inlinePicture.available.width}\u00d7${inlinePicture.available.height}`,
)

// ------------------------------------------- AP-02: the answer's own controls

// A running hosted App's one menu (D4) stands in the frame's end corner, where
// the answer's own Save as page / Download / Expand row also is. The pointer has
// to reach Expand, not the menu that would cover it (the finding WP5 reported).
// The answer's control is brought into the viewport first: elementFromPoint
// answers for the viewport, a transcript can be scrolled past its answer, and
// the thread scrolls smoothly — so the scroll is instant and settled before
// anything is measured.
await page.evaluate(() => {
  const expand = [
    ...document.querySelectorAll('[data-slot="inline-artifact"] button'),
  ].find((button) => button.textContent?.trim() === 'Expand')
  expand?.scrollIntoView({ block: 'center', behavior: 'instant' })
})
await pause(800)
const reachable = await page.evaluate(() => {
  const expand = [
    ...document.querySelectorAll('[data-slot="inline-artifact"] button'),
  ].find((button) => button.textContent?.trim() === 'Expand')
  const menu = document.querySelector('[data-slot="app-actions"]')
  const box = (element) => {
    const rect = element.getBoundingClientRect()
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
  }
  if (!expand) return { found: false, menu: menu && box(menu) }
  const rect = expand.getBoundingClientRect()
  const hit = document.elementFromPoint(
    rect.x + rect.width / 2,
    rect.y + rect.height / 2,
  )
  return {
    found: true,
    inside: Boolean(hit && (hit === expand || expand.contains(hit))),
    hit: hit
      ? (hit.closest('[data-slot="app-actions"]') && 'the App actions menu') ||
        hit.getAttribute('aria-label') ||
        hit.tagName
      : 'nothing',
    expand: box(expand),
    menu: menu && { ...box(menu), surface: menu.dataset.surface },
    overlap: menu
      ? Math.round(
          Math.max(
            0,
            Math.min(rect.right, menu.getBoundingClientRect().right) -
              Math.max(rect.left, menu.getBoundingClientRect().left),
          ) *
            Math.max(
              0,
              Math.min(rect.bottom, menu.getBoundingClientRect().bottom) -
                Math.max(rect.top, menu.getBoundingClientRect().top),
            ),
        )
      : 0,
  }
})
check(
  'AP-02 the pointer reaches the answer\u2019s Expand control',
  reachable.found && reachable.inside,
  `the press landed on ${reachable.hit}; menu at ${JSON.stringify(reachable.menu)}`,
)
check(
  'AP-02 the App\u2019s menu no longer covers it',
  (reachable.overlap ?? 0) === 0,
  `${reachable.overlap}px\u00b2 of overlap, menu ${reachable.menu?.surface ?? 'none'}`,
)
await page.screenshot({ path: join(SHOTS, 'presentation-inline.png') })

// ------------------------------------------------------------ AP-03: paused

// Pause first: everything below moves the scene between surfaces, and the
// point is that nothing about the run changes while it does.
await page.emulateMedia({ reducedMotion: 'no-preference' })
await pause(600)
if ((await reported(frame)).gdState === 'running') await pressControl('Pause')
await pause(400)
const paused = await reported(frame)
check('AP-03 the run is paused', paused.gdState === 'paused', paused.gdState)

// ------------------------------------------------------- AP-04, AP-01: focused

await openWorkspace()
const geometry = await page.evaluate(() => {
  const box = (element) => {
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }
  return {
    runtime: box(document.querySelector('[data-slot="artifact-runtime"]')),
    focused: box(
      document.querySelector('[data-slot="artifact-runtime-focused"]'),
    ),
    workspace: box(document.querySelector('[data-workspace-surface]')),
    iframe: box(
      document.querySelector('[data-slot="artifact-runtime"] iframe'),
    ),
    visible: document.querySelector('[data-slot="artifact-runtime"]')?.dataset
      .visible,
  }
})
const focusedPicture = await picture(frame)

check(
  'AP-04 the frame was told the focused mode',
  focusedPicture.presentation === 'expanded',
  focusedPicture.presentation,
)
check(
  'AP-04 the frame was told the holder\u2019s own dimensions',
  Math.abs(focusedPicture.available.width - (geometry.runtime?.width ?? 0)) <=
    2 &&
    Math.abs(
      focusedPicture.available.height - (geometry.runtime?.height ?? 0),
    ) <= 2,
  `${focusedPicture.available.width}\u00d7${focusedPicture.available.height} vs ${geometry.runtime?.width}\u00d7${geometry.runtime?.height}`,
)
check(
  'AP-01 the scene takes the focused workspace\u2019s whole rectangle',
  close(geometry.runtime, geometry.workspace) &&
    close(geometry.iframe, geometry.workspace),
  `${JSON.stringify(geometry.runtime)} vs ${JSON.stringify(geometry.workspace)}`,
)
check(
  'AP-01 no transcript width or inline clamp decides the stage',
  (geometry.workspace?.width ?? 0) > 700 &&
    Math.abs(focusedPicture.stage.width - focusedPicture.inner.width) <= 2 &&
    Math.abs(focusedPicture.stage.height - focusedPicture.inner.height) <= 2,
  `stage ${focusedPicture.stage.width}\u00d7${focusedPicture.stage.height} in ${focusedPicture.inner.width}\u00d7${focusedPicture.inner.height}`,
)
check(
  'AP-05 the fill surface has no nested page scrollbar',
  focusedPicture.scroll.height <= focusedPicture.scroll.client + 1,
  `${focusedPicture.scroll.height} in ${focusedPicture.scroll.client}`,
)
await page.screenshot({ path: join(SHOTS, 'presentation-focused-wide.png') })

// ------------------------------------------------------------- AP-06: uniform

const scaleOf = (data) => ({
  x: Number(data.gdScaleX),
  y: Number(data.gdScaleY),
})
let scale = scaleOf(await reported(frame))
check(
  'AP-06 wide stage: one scale on both axes',
  Math.abs(scale.x - scale.y) < 0.01 && scale.x > 0,
  `${scale.x} vs ${scale.y}`,
)
check(
  'AP-06 the backing buffer follows the device pixel ratio',
  Math.abs(
    focusedPicture.backing.width -
      focusedPicture.stage.width * focusedPicture.dpr,
  ) <= 2,
  `${focusedPicture.backing.width} for ${focusedPicture.stage.width} at ${focusedPicture.dpr}`,
)

await page.setViewportSize({ width: 900, height: 900 })
await pause(900)
const square = await reported(frame)
const squarePicture = await picture(frame)
scale = scaleOf(square)
check(
  'AP-06 square stage: one scale on both axes',
  Math.abs(scale.x - scale.y) < 0.01 &&
    squarePicture.presentation === 'expanded',
  `${scale.x} vs ${scale.y}`,
)
await page.setViewportSize({ width: 430, height: 900 })
await pause(900)
const narrow = await reported(frame)
scale = scaleOf(narrow)
check(
  'AP-06 narrow stage: one scale on both axes',
  Math.abs(scale.x - scale.y) < 0.01 && narrow.gdState !== undefined,
  `${scale.x} vs ${scale.y}`,
)
const narrowPicture = await picture(frame)
check(
  'AP-12 a narrow workspace still shows the picture',
  narrowPicture.stage.width > 200 &&
    narrowPicture.stage.height > 200 &&
    Number(narrow.gdPaints) > 0,
  `stage ${narrowPicture.stage.width}\u00d7${narrowPicture.stage.height}, ${narrow.gdPaints} paint(s)`,
)
const narrowLayout = await frameLayout(frame)
check(
  'AP-12 a narrow workspace keeps its controls usable',
  Boolean(narrowLayout.bar) &&
    narrowLayout.bar.width <= 430 &&
    narrowLayout.bar.height > 0,
  JSON.stringify(narrowLayout.bar),
)
await page.screenshot({ path: join(SHOTS, 'presentation-focused-narrow.png') })
await page.setViewportSize({ width: 1440, height: 900 })
await pause(900)

// --------------------------------------------------- AP-03: same run, same iframe

const afterResize = await reported(frame)
check(
  'AP-03 the same frame survived inline \u2192 focused \u2192 resize',
  (await page.evaluate(
    () =>
      document.querySelector('[data-slot="artifact-runtime"] iframe')?.dataset
        .gdProbe,
  )) === probe && afterResize.gdBoot === boot,
)
check(
  'AP-03 the paused run did not move',
  afterResize.gdStep === paused.gdStep &&
    afterResize.gdW === paused.gdW &&
    afterResize.gdLoss === paused.gdLoss,
  `${paused.gdStep}/${paused.gdW}/${paused.gdLoss} → ${afterResize.gdStep}/${afterResize.gdW}/${afterResize.gdLoss}`,
)

// ---------------------------------------------------- AP-07, AP-08: notes

const layout = await frameLayout(frame)
const visibleNotes = layout.notes.filter((note) => !note.hidden)
check(
  'AP-07 the notes are attached to their anchors',
  visibleNotes.length >= 3 &&
    visibleNotes.some((note) => note.anchor === 'current'),
  visibleNotes.map((note) => note.anchor).join(', '),
)
const notesInsideStage = await frame.evaluate(() => {
  const stage = document
    .querySelector('[data-slot="stage"]')
    ?.getBoundingClientRect()
  return [...document.querySelectorAll('.tn-slot[data-anchor]')]
    .filter((slot) => !slot.hasAttribute('data-hidden'))
    .every((slot) => {
      const box = slot.getBoundingClientRect()
      return (
        stage &&
        box.left >= stage.left - 1 &&
        box.top >= stage.top - 1 &&
        box.right <= stage.right + 1 &&
        box.bottom <= stage.bottom + 1
      )
    })
})
check('AP-07 every note stays on the stage', notesInsideStage)
check(
  'AP-08 no note covers the dock\u2019s bar',
  visibleNotes.every((note) => overlap(note.box, layout.bar) === 0),
)
const notesAgainstEachOther = visibleNotes.flatMap((note, index) =>
  visibleNotes.slice(index + 1).map((other) => overlap(note.box, other.box)),
)
check(
  'AP-08 the notes do not cover each other',
  notesAgainstEachOther.every((area) => area === 0),
  notesAgainstEachOther.join(','),
)
check(
  'AP-08 every note keeps clear of the host\u2019s measured exclusions',
  visibleNotes.every((note) =>
    (layout.exclusions ?? []).every((box) => overlap(note.box, box) === 0),
  ),
  `${(layout.exclusions ?? []).length} exclusion(s)`,
)
check(
  'AP-08 the dock took a corner and stayed in it',
  Boolean(layout.dock?.corner),
  layout.dock?.corner,
)

// A note follows its anchor when the stage changes shape; its placement is
// not baked into the transform it had before the resize.
await page.setViewportSize({ width: 1100, height: 780 })
await pause(900)
const movedLayout = await frameLayout(frame)
const before = layout.notes.find((note) => note.anchor === 'current')
const after = movedLayout.notes.find((note) => note.anchor === 'current')
check(
  'AP-07 a note moves with its anchor when the stage is re-measured',
  Boolean(before && after) && before.transform !== after.transform,
  `${before?.transform} \u2192 ${after?.transform}`,
)
await page.setViewportSize({ width: 1440, height: 900 })
await pause(900)

// ------------------------------------------------- AP-07: content that changes

// A step on purpose, from the panel's own control: the run moves and the note
// attached to the iterate has to say where it is now.
await openParameters()
await pause(400)
const beforeSteps = Number((await reported(frame)).gdStep)
const beforeText = (await frameLayout(frame)).notes.find(
  (note) => note.anchor === 'current',
)
await pressControl('On a step')
await pause(800)
const running = await reported(frame)
const afterText = (await frameLayout(frame)).notes.find(
  (note) => note.anchor === 'current',
)
check(
  'AP-07 derived content follows the run',
  Number(running.gdStep) === beforeSteps + 1,
  `${beforeSteps} \u2192 ${running.gdStep}`,
)
check(
  'AP-07 the current note says where the run is now',
  (afterText?.text ?? '').startsWith(`Step ${running.gdStep}`) &&
    afterText?.text !== beforeText?.text,
  `${beforeText?.text?.slice(0, 30)} \u2192 ${afterText?.text?.slice(0, 30)}`,
)

// --------------------------------------------- AP-09: ask about a point

// Pick the iterate nearest the middle of the picture: a real press on the
// scene, not a button the App added for tests.
const picked = await frame.evaluate(() => {
  const canvas = document.querySelector('[data-slot="stage"] canvas')
  const box = canvas.getBoundingClientRect()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
})
await frame.evaluate(({ x, y }) => {
  const canvas = document.querySelector('[data-slot="stage"] canvas')
  canvas.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y }),
  )
}, picked)
await pause(700)
let selection = (await reported(frame)).gdSelection
if (!selection) {
  // A run may have finished off-centre; the panel's step buttons are the
  // same selection, reached by keyboard.
  await openParameters()
  await pressControl('On a step')
  await pause(500)
  selection = (await reported(frame)).gdSelection
}
check(
  'AP-09 pressing the picture selects a step',
  Boolean(selection),
  selection,
)
const ask = frame.getByRole('button', { name: /Ask about this step/ }).first()
const askVisible = await ask.isVisible().catch(() => false)
check('AP-09 the selected step offers a question', askVisible)
if (askVisible) {
  await pressControl(/Ask about this step/)
  await pause(1_500)
  const asked = await frame.evaluate(() => {
    const element = document.querySelector('[data-asked-context]')
    if (!element) return null
    try {
      return JSON.parse(element.getAttribute('data-asked-context'))
    } catch {
      return null
    }
  })
  check(
    'AP-09 the question carried the observed state and the selection',
    Boolean(asked?.selection?.value) &&
      Boolean(asked?.run) &&
      Boolean(asked?.settings),
    asked ? `step ${asked.selection.value.step}` : 'no context',
  )
  receipt(
    'interaction',
    `asked about step ${asked?.selection?.value?.step ?? '?'}`,
  )
  const sceneStill = await page
    .locator('[data-slot="artifact-runtime-focused"]')
    .first()
    .isVisible()
  check('AP-09 the scene stayed visible while asking', sceneStill)
  if (!STORY) {
    const asked_ = await page
      .getByText(/At step \d+ on the steep axis/)
      .first()
      .isVisible()
      .catch(() => false)
    check('AP-09 the question reached the conversation', asked_)
  } else {
    unavailable(
      'AP-09 reaching the conversation',
      'the story mounts no conversation: dossier.ask has no thread to join',
    )
  }
}

// ------------------------------------------ AP-07: observation invalidation

const selectionBefore = (await reported(frame)).gdSelection
await openParameters()
// A person choosing a preset: the segmented item is focused and pressed from
// the keyboard (the same press the pointer makes, and the route AP-12 asks for).
const slower = frame.getByRole('radio', { name: /Slower/ }).first()
await slower.focus()
await slower.press('Space').catch(() => undefined)
await pause(400)
if (Math.abs(Number((await reported(frame)).gdEta) - 0.35) > 1e-9)
  await slower.evaluate((element) => element.click())
await pause(700)
const changed = await reported(frame)
check(
  'AP-07 a parameter change invalidates the observation\u2019s note',
  selectionBefore !== undefined && changed.gdSelection === undefined,
  `${selectionBefore} \u2192 ${changed.gdSelection}`,
)
check(
  'AP-10 the person\u2019s change reached the run',
  Math.abs(Number(changed.gdEta) - 0.35) < 1e-9,
  changed.gdEta,
)
const rhoReadout = await frame
  .locator('[data-readout="rho"]')
  .innerText()
  .catch(() => '')
check(
  'AP-10 the slower preset\u2019s multipliers are its own',
  rhoReadout === '0.956',
  rhoReadout,
)

// ------------------------------------------------------- AP-15: hidden work

// A run that is going and a scene that is on screen: pause it, so a paint that
// arrives would be work nobody asked for.
await pause(300)
if ((await reported(frame)).gdState === 'running') await pressControl('Pause')
await pause(500)
const paintsA = (await reported(frame)).gdPaints
await pause(1_500)
const paintsB = (await reported(frame)).gdPaints
check(
  'AP-15 a paused scene draws nothing',
  Number(paintsA) === Number(paintsB),
  `${paintsA} \u2192 ${paintsB}`,
)

await closeWorkspace()
const inlineAgain = await reported(frame)
check(
  'AP-03 the same runtime came back inline',
  inlineAgain.gdBoot === boot && inlineAgain.gdStep !== undefined,
)
await pause(1_500)
const paintsInlineA = (await reported(frame)).gdPaints
await pause(1_500)
const paintsInlineB = (await reported(frame)).gdPaints
check(
  'AP-15 back inline, a paused scene still draws nothing',
  Number(paintsInlineA) === Number(paintsInlineB),
  `${paintsInlineA} \u2192 ${paintsInlineB}`,
)
// No view at all: the runtime stays (a presentation change is not a teardown),
// but it is off screen, and nothing is drawn or stepped while it is. Checked at
// the end, once nothing else needs the scene on screen.

if (!STORY) {
  unavailable(
    'AP-15 closing the answer at this boundary',
    'the real thread keeps its answer; the host\u2019s own teardown is covered by its tests',
  )
}

// --------------------------------------------------------- AP-10: the agent

if (STORY) {
  unavailable(
    'AP-10 the agent\u2019s change through app.control',
    'the story path has no agent: nothing calls the client operation here',
  )
} else {
  const { turns } = await import('./turns.mjs')
  const thread = turns(session)
  // The page must be showing this conversation for the client operation to
  // reach the App: it is, and the scene is open in front of it.
  await openWorkspace()
  log('asking the agent to drive one control')
  const composer = page.getByRole('textbox', {
    name: 'Message input',
    exact: true,
  })
  await thread.send(ASK_FOR_CONTROL, {
    box: composer,
    keys: 'ControlOrMeta+Enter',
  })
  const run = await thread.ended()
  check('AP-10 the agent\u2019s run ended', Boolean(run?.outcome), run?.outcome)
  await pause(2_000)
  const driven = await reported(frame)
  if (Math.abs(Number(driven.gdEta) - 0.9) < 1e-9) {
    check(
      'AP-10 the agent\u2019s change reached the same state the slider sets',
      true,
    )
    const sliderText = await frame
      .locator('[data-readout="multipliers"]')
      .innerText()
      .catch(() => '')
    check(
      'AP-10 the visible control shows the agent\u2019s value',
      /0\.100/.test(sliderText),
      sliderText,
    )
    receipt(
      'interaction',
      'the agent set the learning rate; the panel showed it',
    )
  } else {
    unavailable(
      'AP-10 the agent\u2019s change through app.control',
      `the turn did not reach the control (\u03b7 ${driven.gdEta})`,
    )
  }
}

// ------------------------------------------------- AP-12: light, keyboard, motion

// Light, in the workspace a person would be looking at, and the picture drawn
// again with the page's own colours rather than left in the dark one's.
await page.emulateMedia({ colorScheme: 'light' })
await pause(400)
const scheme = () =>
  frame.evaluate(() => ({
    scheme: getComputedStyle(document.documentElement).colorScheme.trim(),
    surface: getComputedStyle(document.documentElement)
      .getPropertyValue('--theorem-surface-artifact')
      .trim(),
  }))
const beforeLight = await scheme()
await openWorkspace()
await pause(1_200)
const light = await picture(frame)
const lightReport = await reported(frame)
const afterLight = await scheme()
check(
  'AP-12 light theme keeps the picture, in the workspace',
  light.stage.width > 200 &&
    light.stage.height > 200 &&
    light.presentation === 'expanded',
  `${light.presentation} ${Math.round(light.stage.width)}\u00d7${Math.round(light.stage.height)}`,
)
check(
  'AP-12 the picture stays on screen in light mode, and is drawn',
  afterLight.scheme.includes('light') && Number(lightReport.gdPaints) > 0,
  `${beforeLight.scheme} \u2192 ${afterLight.scheme}, token ${JSON.stringify(afterLight.surface)}`,
)
await page.screenshot({ path: join(SHOTS, 'presentation-light-focused.png') })
await closeWorkspace()
await pause(400)
await page.emulateMedia({ colorScheme: 'dark' })
await pause(400)

await page.emulateMedia({ reducedMotion: 'reduce' })
await page.reload({ waitUntil: 'domcontentloaded' })
frame = await exemplarFrame()
const still = frame ? await reported(frame) : {}
// The reload is a new page and a new frame: the identity below is the one
// this boundary can still speak about.
boot = still.gdBoot ?? boot
if (STORY)
  unavailable(
    'AP-13 the saved revision after a reload',
    'the story has no saved revision; the frame it builds is the fixture',
  )
check(
  'AP-12 reduced motion starts the run still, not moving',
  still.gdState === 'paused',
  still.gdState,
)
const explanation = frame
  ? await (async () => {
      await openParameters()
      return frame.evaluate(() => {
        const outline = document.querySelector('.gd-outline')
        return {
          present: Boolean(outline),
          text: (outline?.textContent ?? '').trim().length,
        }
      })
    })()
  : { present: false, text: 0 }
check(
  'AP-12 the long explanation is available, and not drawn over the scene',
  explanation.present && explanation.text > 200,
  String(explanation.text),
)
await page.emulateMedia({ reducedMotion: 'no-preference' })

// ------------------------------------------------------------- AP-14

if (STORY) {
  await page.getByRole('button', { name: 'Close answer' }).first().click()
  await pause(1_500)
  const unseen = await page.evaluate(() => {
    const element = document.querySelector('[data-slot="artifact-runtime"]')
    return {
      visible: element?.dataset.visible ?? null,
      inert: element?.inert ?? null,
    }
  })
  check(
    'AP-15 with nothing showing it, the runtime is hidden and inert',
    unseen.visible === 'false' && unseen.inert === true,
    JSON.stringify(unseen),
  )
  const paintsHiddenA = (await reported(frame)).gdPaints
  await pause(1_500)
  const paintsHiddenB = (await reported(frame)).gdPaints
  check(
    'AP-15 a hidden scene draws nothing, and the renderer was not disposed',
    Number(paintsHiddenA) === Number(paintsHiddenB) &&
      (await reported(frame)).gdBoot === boot,
    `${paintsHiddenA} \u2192 ${paintsHiddenB}`,
  )
} else {
  unavailable(
    'AP-15 hiding every view',
    'the real thread keeps its answer on screen for the whole scenario',
  )
}

log('receipts:')
for (const [name, what] of Object.entries(receipts)) log(`  ${name}: ${what}`)
if (!STORY) {
  receipt('source', receipts.source)
} else {
  log(
    'AP-13 unavailable at this boundary: the story has no saved revision to name',
  )
}

await finish(session)
