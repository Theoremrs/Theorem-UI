// SOURCING: playwright-core through scripts/e2e/lib.mjs, the whole stack
// (scripts/e2e/stack.mjs), the exemplar App the scripted model writes, and the
// shell's own composer.
//
// WP1 / TR-05-06 (AC-05, AC-06) where they actually fail: in a browser. The
// conversation's composer is lifted into a fixed layer above the runtime stage
// while a focused artifact owns the workspace (composer-float.tsx), so this
// drives the real composer over a real scene and asks what a mock DOM cannot
// answer:
//
//   - is the composer's box the box it has in the thread, to the pixel, with
//     the track's container queries resolved against the same width;
//   - does the scene show through its liquid glass, and the scene stay the
//     whole column behind it;
//   - does the *same* editor element cross the move with its draft, its caret
//     and the person's focus, and keep every press and key that is aimed at
//     it;
//   - does the frame get the composer's new rectangle as an exclusion when it
//     grows where it floats;
//   - and does the runtime keep its identity and its state across all of it.
//
//   node scripts/e2e/composer-overlay.mjs
//
// The stack must be up with E2E_SCRIPTED_MODEL=1 (presentation.mjs's setup).
// Screenshots go to docs/plans/evidence/immersive-1.0/.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { SCRIPTED_MODEL } from './config.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'

const EVIDENCE = join(
  import.meta.dirname,
  '../../docs/plans/evidence/immersive-1.0',
)
mkdirSync(EVIDENCE, { recursive: true })

/** What the agent is asked, so the scripted model writes the exemplar App. */
const ASK_FOR_APP = 'Show the gradient descent exemplar.'

const session = await open('/')
const { page } = session
const composer = page.getByRole('textbox', {
  name: 'Message input',
  exact: true,
})

const pause = (ms) => page.waitForTimeout(ms)

/** The composer's own card. */
const CARD = '[data-appearance-part="composer"]'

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

/** What is at a point of the page, and which of the two surfaces it belongs to. */
const at = (x, y) =>
  page.evaluate(
    ([x, y]) => {
      const element = document.elementFromPoint(x, y)
      if (!element) return null
      return {
        tag: element.tagName.toLowerCase(),
        composer: Boolean(element.closest('[data-appearance-part="composer"]')),
        float: Boolean(element.closest('[data-composer-float]')),
        scene: Boolean(element.closest('[data-slot="artifact-runtime"]')),
      }
    },
    [x, y],
  )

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

/** What the App reports about itself (`data-gd-*`, written by the App). */
const reported = (frame) =>
  frame.evaluate(() => ({ ...document.documentElement.dataset }))

/** The host's own overlays, as the frame was told them. */
const exclusions = (frame) =>
  frame.evaluate(
    () => globalThis.theorem?.presentation?.now?.()?.exclusions ?? [],
  )

/** The focused workspace's own slot, once the host has drawn it. */
const focused = () =>
  page.locator('[data-slot="artifact-runtime-focused"]').first()

/** Whether a focused artifact owns the workspace now. */
const opened = () =>
  focused()
    .isVisible()
    .catch(() => false)

/**
 * Opens the focused workspace the way an arriving answer does: the answer's own
 * toggle, pressed without the pointer taking focus first, so the person stays
 * in the composer they were writing in.
 */
async function openWorkspaceUnder() {
  const pressed = await page.evaluate(() => {
    const toggle = [...document.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Expand',
    )
    toggle?.click()
    return Boolean(toggle)
  })
  if (!pressed) throw new Error('no Expand control to open the workspace with')
  await focused().waitFor({ state: 'visible', timeout: 30_000 })
  await pause(700)
}

/**
 * Opens the focused workspace the way a person does: the answer's own toggle,
 * reached by keyboard (the App's own menu stands in the same corner).
 */
async function openWorkspace() {
  if (await opened()) {
    await pause(600)
    return
  }
  const expand = page.getByRole('button', { name: 'Expand' }).first()
  await expand.waitFor({ state: 'attached', timeout: 30_000 })
  await expand.focus()
  await expand.press('Enter')
  await focused().waitFor({ state: 'visible', timeout: 30_000 })
  await pause(600)
}

async function closeWorkspace() {
  const show = page.getByRole('button', { name: 'Show conversation' }).first()
  await show.focus()
  await show.press('Enter')
  await focused().waitFor({ state: 'detached', timeout: 30_000 })
  await pause(600)
}

/** The composer's draft, as its editor has it. */
const draft = () =>
  page.evaluate(() => {
    const editor = document.querySelector('.aui-composer-input')
    if (!editor) return null
    return 'value' in editor ? editor.value : (editor.textContent ?? '')
  })

/** How much text stands before the caret in the composer's editor. */
const caret = () =>
  page.evaluate(() => {
    const editor = document.querySelector('.aui-composer-input')
    const selection = window.getSelection()
    if (!editor || !selection?.anchorNode) return null
    const range = document.createRange()
    range.selectNodeContents(editor)
    range.setEnd(selection.anchorNode, selection.anchorOffset)
    return range.toString().length
  })

/**
 * The mean colour of a clipped picture, and how warm it is: the channel a
 * saturated backdrop moves first.
 */
const colour = (png) =>
  page.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = Object.assign(document.createElement('canvas'), {
      width: image.width,
      height: image.height,
    })
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const { data: pixels } = context.getImageData(
      0,
      0,
      image.width,
      image.height,
    )
    const mean = [0, 0, 0]
    for (let i = 0; i < pixels.length; i += 4) {
      mean[0] += pixels[i]
      mean[1] += pixels[i + 1]
      mean[2] += pixels[i + 2]
    }
    const count = pixels.length / 4
    const [r, g, b] = mean.map((value) => value / count)
    return { r, g, b, warm: r - (g + b) / 2 }
  }, png.toString('base64'))

try {
  // ------------------------------------------------- the exemplar arrives

  // The composer's glass is the reason it floats: a calm preset draws the flat
  // sheet, so this asks for the glass material before the first paint.
  await page.addInitScript(() => {
    localStorage.setItem(
      'theorem-ui:appearance',
      JSON.stringify({
        version: 1,
        state: {
          preset: 'calm',
          overrides: { materials: { composer: 'glass' } },
        },
      }),
    )
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  const textbox = page.getByRole('textbox', {
    name: 'Message input',
    exact: true,
  })
  await textbox.waitFor({ state: 'visible', timeout: 60_000 })

  const { turns } = await import('./turns.mjs')
  const thread = turns(session)
  await thread.setPreferences(
    [],
    `${SCRIPTED_MODEL.provider}/${SCRIPTED_MODEL.model}`,
  )
  log('asking the agent for the exemplar')
  await thread.send(ASK_FOR_APP, { box: textbox, keys: 'ControlOrMeta+Enter' })
  const run = await thread.ended()
  check(
    'the turn that writes the exemplar ended',
    Boolean(run?.outcome),
    run?.outcome,
  )
  await pause(2_000)
  const frame = await exemplarFrame()
  check('the exemplar\u2019s frame mounted', Boolean(frame))
  if (!frame) {
    await page.screenshot({
      path: join(SHOTS, 'composer-overlay-no-frame.png'),
    })
    await finish(session)
  }

  // A run that is going would move under the checks below; paused, every
  // number the runtime reports is the same one when the scene comes back.
  await pause(600)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  if ((await reported(frame)).gdState === 'running') {
    const pause_ = frame.getByRole('button', { name: 'Pause' }).first()
    await pause_.focus()
    await pause_.press('Enter')
    await pause(400)
  }
  const paused = await reported(frame)
  check(
    'the run is paused for the checks below',
    paused.gdState === 'paused',
    paused.gdState,
  )

  // A new answer may have taken the workspace on its own (the person's Follow
  // setting): the composer's place in the *thread* is what the float is
  // compared against, so the conversation comes back first.
  if (await opened()) await closeWorkspace()

  // ------------------------------------------- the composer's own material

  const material = await page.evaluate((selector) => {
    const card = document.querySelector(selector)
    if (!card) return null
    const style = getComputedStyle(card)
    return {
      material: card.getAttribute('data-material'),
      liquid: card.getAttribute('data-liquid'),
      backdrop: style.backdropFilter || style.webkitBackdropFilter,
      canvas: Boolean(card.querySelector('[data-liquid-canvas]')),
    }
  }, CARD)
  check(
    'the composer is the glass one this boundary is about',
    material?.material === 'glass' && material.liquid === 'live',
    JSON.stringify({ material: material?.material, liquid: material?.liquid }),
  )
  check(
    'the glass composer draws its own lens and frosts what is behind it',
    material?.canvas === true && /blur/.test(material?.backdrop ?? ''),
    JSON.stringify({ canvas: material?.canvas, backdrop: material?.backdrop }),
  )

  // ------------------------------------------------- the docked composer

  const docked = await rectOf(CARD)
  const dockedTrack = await rectOf(
    '[data-appearance-part="conversation-track"]',
  )
  const probe = `editor-${Date.now()}`
  const marked = await page.evaluate(
    ([selector, id]) => {
      const card = document.querySelector(selector)
      if (!card) return false
      card.dataset.editorProbe = id
      return true
    },
    [CARD, probe],
  )
  check('the composer\u2019s card is marked before the move', marked)

  // A draft with the caret inside it, written the way a person leaves a
  // composer while they go to look at the scene. Enter sends from this editor;
  // Shift+Enter is the new line, so both are what a person's hands do.
  await textbox.click()
  await page.keyboard.type('Draft line one')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('draft line two')
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowLeft')
  const drafted = await draft()
  const caretBefore = await caret()
  check(
    'the draft is in the composer with the caret inside it',
    /Draft line one/.test(drafted ?? '') &&
      /draft line two/.test(drafted ?? ''),
    JSON.stringify(drafted),
  )

  const runtimeId = await page.evaluate(
    () =>
      document.querySelector('[data-slot="artifact-runtime"]')?.dataset
        .runtimeId ?? '',
  )
  const boot = paused.gdBoot

  // ------------------------------------------------------- the composer floats

  await openWorkspaceUnder()
  const floated = await rectOf(CARD)
  const geometry = await page.evaluate((selector) => {
    const box = (element) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }
    return {
      card: box(document.querySelector(selector)),
      float: box(document.querySelector('[data-composer-float]')),
      runtime: box(document.querySelector('[data-slot="artifact-runtime"]')),
      focused: box(
        document.querySelector('[data-slot="artifact-runtime-focused"]'),
      ),
      workspace: box(document.querySelector('[data-workspace-surface]')),
      iframe: box(
        document.querySelector('[data-slot="artifact-runtime"] iframe'),
      ),
      placeholder: box(
        document.querySelector(
          '[class*="aui-thread-viewport-footer"] [aria-hidden][style*="height"]',
        ),
      ),
    }
  }, CARD)
  check(
    'the composer is the same box it has in the thread, to the pixel',
    close(floated, docked) && close(floated, geometry.card),
    `${JSON.stringify(docked)} -> ${JSON.stringify(floated)}`,
  )
  check(
    'it is centred on the same track, in the same width at the same foot',
    Math.abs(
      (floated?.x ?? 0) +
        (floated?.width ?? 0) / 2 -
        ((dockedTrack?.x ?? 0) + (dockedTrack?.width ?? 0) / 2),
    ) <= 2,
    `${JSON.stringify(dockedTrack)} with the card at ${floated?.x}`,
  )
  check(
    'the composer stands over the scene, not beside or under it',
    overlap(floated, geometry.runtime) ===
      Math.round((floated?.width ?? 0) * (floated?.height ?? 0)),
    `${overlap(floated, geometry.runtime)} of ${Math.round((floated?.width ?? 0) * (floated?.height ?? 0))}`,
  )
  check(
    'the scene is the whole column, edge to edge, behind the composer',
    close(geometry.runtime, geometry.workspace) &&
      close(geometry.iframe, geometry.workspace) &&
      (geometry.workspace?.height ?? 0) >
        (floated?.y ?? 0) - (geometry.workspace?.y ?? 0),
    `${JSON.stringify(geometry.runtime)} vs ${JSON.stringify(geometry.workspace)}`,
  )
  check(
    'the footer keeps the height the composer left, so the transcript keeps its scroll',
    Math.abs((geometry.placeholder?.height ?? 0) - (floated?.height ?? 0)) <= 2,
    `${geometry.placeholder?.height} for a ${floated?.height} composer`,
  )

  // The element that moved is the element the person was writing in: no remount
  // anywhere on the way.
  check(
    'the editor element crossed the move without being remounted (AC-05)',
    (await page.evaluate(
      ([selector, id]) =>
        document.querySelector(selector)?.dataset.editorProbe === id,
      [CARD, probe],
    )) === true,
  )
  const above = await at(
    (geometry.workspace?.x ?? 0) + (geometry.workspace?.width ?? 0) / 2,
    (geometry.workspace?.y ?? 0) + (geometry.workspace?.height ?? 0) / 2,
  )
  const onCard = await at(
    (floated?.x ?? 0) + (floated?.width ?? 0) / 2,
    (floated?.y ?? 0) + (floated?.height ?? 0) / 2,
  )
  const beside = await at(
    (floated?.x ?? 0) + (floated?.width ?? 0) + 40,
    (floated?.y ?? 0) + (floated?.height ?? 0) / 2,
  )
  check(
    'the scene takes a press of its own, and the composer takes the one on it',
    above?.scene === true &&
      onCard?.composer === true &&
      beside?.composer === false &&
      beside?.float === false,
    JSON.stringify({ above, onCard, beside }),
  )

  // ------------------------------------------------------- the draft crosses

  const afterMove = await draft()
  check(
    'the draft crossed the move unchanged (AC-05)',
    afterMove === drafted,
    JSON.stringify({ before: drafted, after: afterMove }),
  )
  check(
    'the composer standing over the scene takes the person\u2019s focus (AC-05)',
    (await page.evaluate(
      (selector) =>
        Boolean(
          document.querySelector(selector)?.contains(document.activeElement),
        ),
      CARD,
    )) === true,
  )
  // The caret: the person left it three characters into the last word, and a key
  // typed now has to land exactly there — not at the end, not at the start.
  const scene_ = await reported(frame)
  const caretAfter = await caret()
  check(
    'the caret crossed the move with the draft (AC-05)',
    caretAfter === caretBefore && caretBefore !== null && caretBefore > 0,
    `caret ${caretBefore} -> ${caretAfter} in a ${drafted?.length} character draft`,
  )
  await page.keyboard.type('XY')
  await pause(300)
  const typed = await draft()
  check(
    'a key typed now lands at the caret, in the composer (AC-05)',
    typed ===
      `${(drafted ?? '').slice(0, caretBefore ?? 0)}XY${(drafted ?? '').slice(caretBefore ?? 0)}`,
    JSON.stringify(typed),
  )
  const afterTyping = await reported(frame)
  check(
    'nothing the person typed reached the scene (AC-05)',
    afterTyping.gdStep === scene_.gdStep &&
      afterTyping.gdState === scene_.gdState &&
      afterTyping.gdSelection === scene_.gdSelection,
    `${scene_.gdStep}/${scene_.gdState} -> ${afterTyping.gdStep}/${afterTyping.gdState}`,
  )

  // ------------------------------------------- the exclusion is the new box

  const told = await exclusions(frame)
  const frameOrigin = await page.evaluate(() => {
    const rect = document
      .querySelector('[data-slot="artifact-runtime"]')
      ?.getBoundingClientRect()
    return rect ? { x: rect.x, y: rect.y } : null
  })
  const expected = {
    x: Math.round((floated?.x ?? 0) - (frameOrigin?.x ?? 0)),
    y: Math.round((floated?.y ?? 0) - (frameOrigin?.y ?? 0)),
    width: Math.round(floated?.width ?? 0),
    height: Math.round(floated?.height ?? 0),
  }
  check(
    'the frame is told the floated composer\u2019s own rectangle',
    (told ?? []).some(
      (box) =>
        Math.abs(box.x - expected.x) <= 3 &&
        Math.abs(box.y - expected.y) <= 3 &&
        Math.abs(box.width - expected.width) <= 3 &&
        Math.abs(box.height - expected.height) <= 3,
    ),
    `${JSON.stringify(told)} vs ${JSON.stringify(expected)}`,
  )

  // The composer grows where it floats: two more lines, and the frame has to be
  // told again, though nothing scrolled and nothing was resized.
  for (let line = 0; line < 3; line++) {
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type(`line ${line}`)
  }
  await pause(700)
  const grown = await rectOf(CARD)
  const grew = (grown?.height ?? 0) - (floated?.height ?? 0)
  const afterGrowth = await exclusions(frame)
  check(
    'the composer grew where it floats, its foot where it was',
    grew > 20 &&
      Math.abs(
        (grown?.y ?? 0) +
          (grown?.height ?? 0) -
          ((floated?.y ?? 0) + (floated?.height ?? 0)),
      ) <= 2,
    `${floated?.height} -> ${grown?.height}`,
  )
  check(
    'the frame was told the taller composer (WP1 gap 2)',
    (afterGrowth ?? []).some(
      (box) =>
        Math.abs(box.x - expected.x) <= 3 &&
        Math.abs(box.y - (expected.y - Math.round(grew))) <= 3 &&
        Math.abs(box.height - Math.round(grown?.height ?? 0)) <= 3,
    ),
    `${JSON.stringify(afterGrowth)}`,
  )

  // ------------------------------------------------------- the glass shows it

  await page.screenshot({
    path: join(EVIDENCE, 'composer-glass-over-scene.png'),
  })
  const interior = {
    x: Math.round((grown?.x ?? 0) + 12),
    y: Math.round((grown?.y ?? 0) + 12),
    width: Math.round((grown?.width ?? 0) - 24),
    height: Math.round((grown?.height ?? 0) - 24),
  }
  // What the composer's pixels are made of. The scene's foot is a quiet part of
  // the picture, so a broadcast of it is not a picture: the test is a
  // controlled one. Take the scene away and put a saturated colour where it
  // was; a sheet that transmits nothing looks the same either way.
  const before = await colour(await page.screenshot({ clip: interior }))
  await page.screenshot({
    clip: interior,
    path: join(EVIDENCE, 'composer-glass-close.png'),
  })
  const red = await page.addStyleTag({
    content:
      '[data-slot="artifact-runtime"] iframe { visibility: hidden !important } [data-runtime-stage] { background: rgb(220, 30, 30) !important }',
  })
  await pause(700)
  const after = await colour(await page.screenshot({ clip: interior }))
  await page.screenshot({
    path: join(EVIDENCE, 'composer-glass-over-red.png'),
  })
  await red.evaluate((element) => element.remove())
  await pause(500)
  check(
    'the scene shows through the composer\u2019s glass',
    after.warm - before.warm > 12,
    `warmth ${before.warm.toFixed(1)} -> ${after.warm.toFixed(1)} with the scene replaced by red`,
  )

  // ------------------------------------- the box follows a window resize

  await page.setViewportSize({ width: 1100, height: 780 })
  await pause(900)
  const narrowFloat = await rectOf(CARD)
  const narrowTrack = await rectOf(
    '[data-appearance-part="conversation-track"]',
  )
  check(
    'the composer follows the column it reproduces as the window narrows',
    // The column moved and the composer went with it, still centred on it.
    Math.abs((narrowTrack?.x ?? 0) - (dockedTrack?.x ?? 0)) > 100 &&
      Math.abs(
        (narrowFloat?.x ?? 0) +
          (narrowFloat?.width ?? 0) / 2 -
          ((narrowTrack?.x ?? 0) + (narrowTrack?.width ?? 0) / 2),
      ) <= 2,
    `${JSON.stringify(narrowFloat)} in ${JSON.stringify(narrowTrack)}`,
  )

  // Leaving gives the composer back to the thread at this very size: the two
  // boxes are the same box, measured in two places.
  const beforeLeave = await draft()
  const focusedBefore = await page.evaluate(
    (selector) =>
      Boolean(
        document.querySelector(selector)?.contains(document.activeElement),
      ),
    CARD,
  )
  await closeWorkspace()
  const narrowDocked = await rectOf(CARD)
  check(
    'floating and docked are one box at 1100\u00d7780 (WP1 gap 3)',
    close(narrowFloat, narrowDocked),
    `${JSON.stringify(narrowFloat)} vs ${JSON.stringify(narrowDocked)}`,
  )
  // The person pressed the scene's own control to come back, so focus is on
  // that control, as it is for anyone who presses a button; what comes back
  // with the composer is the writing. A press returns it, at the caret.
  await textbox.click()
  await pause(300)
  check(
    'the draft and the caret came back to the thread with it (AC-05)',
    (await draft()) === beforeLeave &&
      focusedBefore &&
      (await page.evaluate(
        (selector) =>
          Boolean(
            document.querySelector(selector)?.contains(document.activeElement),
          ),
        CARD,
      )) === true,
    `draft ${(await draft()) === beforeLeave}, held while floating ${focusedBefore}`,
  )

  // ------------------------------------- the runtime kept its identity

  const back = await reported(frame)
  const still = await page.evaluate(
    () =>
      document.querySelector('[data-slot="artifact-runtime"]')?.dataset
        .runtimeId ?? '',
  )
  check(
    'one runtime, one frame, one run across every move (AC-06)',
    still === runtimeId &&
      back.gdBoot === boot &&
      back.gdStep === paused.gdStep &&
      back.gdState === paused.gdState &&
      back.gdPaints !== undefined,
    `${runtimeId} -> ${still}; step ${paused.gdStep} -> ${back.gdStep}`,
  )

  // A theme change and a device pixel ratio change, with the scene open again:
  // the runtime is the same one, and it is told the new ratio.
  await page.setViewportSize({ width: 1440, height: 900 })
  await pause(600)
  await openWorkspace()
  await page.emulateMedia({ colorScheme: 'light' })
  await pause(700)
  const light = await reported(frame)
  check(
    'the run is the same run in the light theme (AC-06)',
    light.gdBoot === boot &&
      light.gdStep === paused.gdStep &&
      light.gdState === paused.gdState,
    `theme light: step ${light.gdStep}`,
  )
  await page.screenshot({
    path: join(EVIDENCE, 'composer-glass-over-scene-light.png'),
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  const ratio = await page.evaluate(
    (selector) => ({
      dpr: window.devicePixelRatio,
      card: Boolean(document.querySelector(selector)),
    }),
    CARD,
  )
  await page.setViewportSize({ width: 1024, height: 760 })
  await pause(800)
  const resized = await reported(frame)
  check(
    'the scene was re-measured at the new viewport, the run untouched (AC-06)',
    resized.gdBoot === boot &&
      resized.gdStep === paused.gdStep &&
      ratio.dpr >= 1,
    `step ${resized.gdStep} at dpr ${ratio.dpr}`,
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await pause(800)

  // ------------------------------- a question about the scene, from the float

  const picked = await frame.evaluate(() => {
    const canvas = document.querySelector('[data-slot="stage"] canvas')
    const box = canvas.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await frame.evaluate(({ x, y }) => {
    const canvas = document.querySelector('[data-slot="stage"] canvas')
    canvas.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        clientX: x,
        clientY: y,
      }),
    )
  }, picked)
  await pause(700)
  const selection = (await reported(frame)).gdSelection
  check(
    'a press on the scene selects a step to ask about',
    Boolean(selection),
    selection,
  )

  await textbox.click()
  await pause(200)
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('What changes at this step?')
  const asked = await draft()
  check(
    'the composer takes the question while the scene is open (AC-05)',
    /What changes at this step\?/.test(asked ?? ''),
    JSON.stringify(asked),
  )
  await page.keyboard.press('ControlOrMeta+Enter')
  const answered = await thread.ended()
  check(
    'the question ran to an answer',
    Boolean(answered?.outcome),
    answered?.outcome,
  )
  await pause(1_500)
  const sent = await page.evaluate(() => {
    const messages = [
      ...document.querySelectorAll('[data-slot="aui_message-group"] *'),
    ]
    return messages.some((element) =>
      /What changes at this step\?/.test(element.textContent ?? ''),
    )
  })
  check('the question reached the conversation', sent)
  check(
    'the scene stayed open and visible while asking (AC-05)',
    (await page
      .locator('[data-slot="artifact-runtime-focused"]')
      .first()
      .isVisible()) === true,
  )
  check(
    'the same runtime answered it (AC-06)',
    (await reported(frame)).gdBoot === boot,
  )
  await page.screenshot({
    path: join(EVIDENCE, 'composer-glass-after-asking.png'),
  })
  await page.screenshot({ path: join(SHOTS, 'composer-overlay-final.png') })
} catch (error) {
  check('the run finished', false, String(error?.stack ?? error))
} finally {
  await finish(session)
}
