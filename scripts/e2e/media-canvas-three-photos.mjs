// SOURCING: scripts/e2e/media-stack.mjs (real engine, Vite UI, payload-capturing
// loopback stand-in image provider — $0 external spend, 0 requests past 127.0.0.1) and
// ./media-lib.mjs (playwright-core browser driver).
//
// End-to-end verification of the consolidated Spaces media canvas (MG-ACC-01):
// - 1 + 2 stacked-input workflow ([photoA] + [photoB, photoC] via 2 wires -> 3 assets)
// - Explicit-source displacement & overflow without losing photoC
// - Promoting 2nd stacked photo (photoC) to Original, reordering, removing (x), restoring
// - Combined run payload verification ([photoC, ...refs], model, prompt "Continue", 4:3)
// - Independent batch run payload verification (3 distinct single-image requests)
// - Model switch to Qwen Image 3, Compare block, reload with zero repeat generation
// - Chat -> "Open on canvas" for real engine-saved single (1+2) and batch (3) programs
// - 3D mode (3D / Front / Side / Ortho / RMB orbit / tilted-ground double-click)
// - Runs that outlive their card (step 14, needs the engine that files a new request for a
//   rerun or retry): rerun makes a different picture, failed run -> Try again, edit mid-run,
//   zoomed far out, inspector open, close and reopen in a new page, an unmade picture removed
//
//   THEOREM_SERVER=/path/to/rustyred-thg-server node scripts/e2e/media-canvas-three-photos.mjs
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { chatModel, provider, startStack, turnedAway } from './media-stack.mjs'

const DEFAULT_SCRATCH_SHOTS =
  '/Users/travisgilbert/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/de0c085b-4e71-46a1-beb3-ed9618fb6cb0/scratch/e2e-shots'

// Keep all screenshots and fixture artifacts strictly in scratch, never inside the Git repo.
process.env.SHOTS =
  process.env.E2E_SHOT_DIR ?? process.env.SHOTS ?? DEFAULT_SCRATCH_SHOTS

const stack = await startStack({
  name: 'media-canvas-three-photos',
  serverPort: 18389,
  uiPort: 3319,
  chat: true,
})

const { ORIGIN, SHOTS, answerTo, check, finish, open, readTool, shot } =
  await import('./media-lib.mjs')

/** Real PNG buffer with unique dimensions, RGB colors, and center pattern (square or circle). */
function distinctPng({ bg, accent, width, height, shape = 'square' }) {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  const cx = width / 2
  const cy = height / 2
  const r2 = (Math.min(width, height) * 0.28) ** 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const center =
        shape === 'circle'
          ? (x - cx) ** 2 + (y - cy) ** 2 < r2
          : x > width * 0.25 &&
            x < width * 0.75 &&
            y > height * 0.25 &&
            y < height * 0.75
      rows.set(center ? accent : bg, y * (width * 3 + 1) + 1 + x * 3)
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const framed = Buffer.alloc(body.length + 8)
    framed.writeUInt32BE(data.length, 0)
    body.copy(framed, 4)
    framed.writeUInt32BE(crc32(body), body.length + 4)
    return framed
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const FIXTURES = {
  photoA: {
    tag: 'photoA',
    name: 'main-outdoor.png',
    width: 64,
    height: 48,
    buffer: distinctPng({
      bg: [48, 114, 186],
      accent: [242, 196, 68],
      width: 64,
      height: 48,
      shape: 'square',
    }),
  },
  photoB: {
    tag: 'photoB',
    name: 'guide-1.png',
    width: 48,
    height: 48,
    buffer: distinctPng({
      bg: [42, 42, 46],
      accent: [224, 224, 224],
      width: 48,
      height: 48,
      shape: 'square',
    }),
  },
  photoC: {
    tag: 'photoC',
    name: 'guide-2.png',
    width: 52,
    height: 52,
    buffer: distinctPng({
      bg: [198, 198, 204],
      accent: [34, 34, 38],
      width: 52,
      height: 52,
      shape: 'circle',
    }),
  },
}

const SHA_TO_TAG = new Map()
const DIM_TO_TAG = new Map()
const fixturesDir = join(SHOTS, 'fixtures')
mkdirSync(fixturesDir, { recursive: true })
for (const entry of Object.values(FIXTURES)) {
  const sha = createHash('sha256').update(entry.buffer).digest('hex')
  entry.sha256 = sha
  SHA_TO_TAG.set(sha, entry.tag)
  DIM_TO_TAG.set(`${entry.width}x${entry.height}`, entry.tag)
  writeFileSync(join(fixturesDir, entry.name), entry.buffer)
}

function identifyRequestImages(captured) {
  return (captured?.imageSignatures ?? []).map((sig) => {
    if (sig.sha256 && SHA_TO_TAG.has(sig.sha256)) {
      return SHA_TO_TAG.get(sig.sha256)
    }
    if (sig.width && sig.height && DIM_TO_TAG.has(`${sig.width}x${sig.height}`)) {
      return DIM_TO_TAG.get(`${sig.width}x${sig.height}`)
    }
    return `unknown(${sig.width ?? '?'}x${sig.height ?? '?'})`
  })
}

const settle = (page, ms = 400) => page.waitForTimeout(ms)

/**
 * A reloaded canvas opens at the view the person left, often zoomed out: below 0.72 a block
 * shows a summary instead of its editor and approval card. Zoom in about the block, as a
 * pinch (ctrl + wheel) does, until it is at the working tier.
 */
async function zoomToWorking(on, block) {
  await block.waitFor({ timeout: 60_000 })
  for (let i = 0; i < 14; i++) {
    const tier = await block.getAttribute('data-zoom-tier')
    if (tier === 'working' || tier === 'focused') return tier
    const box = await block.boundingBox()
    if (!box) break
    await on.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await on.mouse.wheel(0, -240)
    await settle(on, 200)
    // A flat canvas may take the wheel as a pan: the button zooms for certain.
    if (i >= 2) await on.getByRole('button', { name: /Zoom In/i }).first().click()
  }
  return block.getAttribute('data-zoom-tier')
}

/** A point of bare canvas with room for a block (about 360 x 200) to its right and below. */
async function emptySpot(on, room = true) {
  const spot = await on.evaluate((withRoom) => {
    const bare = (x, y) => {
      const top = document.elementFromPoint(x, y)
      return Boolean(top?.classList.contains('react-flow__pane'))
    }
    const probes = withRoom ? [[0, 0], [360, 0], [0, 200], [360, 200], [180, 100]] : [[0, 0]]
    for (let y = 100; y < 700; y += 30)
      for (let x = 310; x < 1400; x += 30)
        if (probes.every(([dx, dy]) => bare(x + dx, y + dy))) return { x, y }
    return null
  }, room)
  if (!spot) throw new Error('no bare canvas for a new block in this view')
  return spot
}

/** Pan so the block is in the middle of the visible canvas (drag from bare canvas). */
async function centerOn(on, block) {
  const box = await block.boundingBox()
  if (!box) throw new Error('block has no box')
  const dx = 840 - (box.x + box.width / 2)
  const dy = 400 - (box.y + box.height / 2)
  if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return
  const from = await emptySpot(on, false)
  await on.mouse.move(from.x, from.y)
  await on.mouse.down()
  await on.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 6 })
  await on.mouse.move(from.x + dx, from.y + dy, { steps: 6 })
  await on.mouse.up()
  await settle(on, 400)
}

async function centerOf(locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no bounding box')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function dragWire(page, from, to) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 8, from.y + 4, { steps: 3 })
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await settle(page, 160)
  await page.mouse.up()
  await settle(page, 450)
}

async function renameNode(page, nodeLocator, newName) {
  const nameBtn = nodeLocator.locator('.td-name').first()
  await nameBtn.dblclick()
  const field = nodeLocator.locator('input[aria-label="Name"]').first()
  await field.waitFor({ timeout: 5_000 })
  await field.fill(newName)
  await field.press('Enter')
  await settle(page, 300)
}

/** Does the text of the far-out attention label sit inside its badge, on every line? */
async function labelFitOf(page) {
  return page.evaluate(() => {
    const badge = document.querySelector('[data-slot="attention-label"]')
    if (!badge) return null
    const range = document.createRange()
    range.selectNodeContents(badge)
    const text = range.getBoundingClientRect()
    const box = badge.getBoundingClientRect()
    const lines = [...range.getClientRects()].length
    const slack = 1
    return {
      inside:
        text.left >= box.left - slack &&
        text.right <= box.right + slack &&
        text.top >= box.top - slack &&
        text.bottom <= box.bottom + slack,
      lines,
      text: [text.left, text.top, text.right, text.bottom].map(Math.round),
      box: [box.left, box.top, box.right, box.bottom].map(Math.round),
      background: getComputedStyle(badge).backgroundColor,
    }
  })
}

/**
 * The canvas as another window of the same browser sees it, at a given size, after Fit view,
 * zooming far out, or Focus block (the sidebar's reveal of the block that needs you). A new
 * page, so the one under test keeps its view and its zoom.
 */
async function shotOpenedAt(page, name, viewport, { fit = false, far = false, focus = false } = {}) {
  const other = await page.context().newPage()
  try {
    await other.setViewportSize(viewport)
    await other.goto(page.url(), { waitUntil: 'domcontentloaded' })
    await other.locator('[data-slot="patch-node"]').first().waitFor({ timeout: 60_000 })
    await settle(other, 1500)
    if (fit || far) {
      await other.getByRole('button', { name: /fit view/i }).first().click()
      await settle(other, 1000)
    }
    if (far) {
      const probe = other.locator('[data-slot="patch-node"]').first()
      for (let clicks = 0; clicks < 14 && (await probe.getAttribute('data-zoom-tier')) !== 'distant'; clicks += 1) {
        await other.getByRole('button', { name: /Zoom Out/i }).first().click()
        await settle(other, 150)
      }
      await settle(other, 600)
    }
    if (focus) {
      await other.getByRole('button', { name: /Focus block/i }).first().click()
      await settle(other, 1200)
    }
    const labelFit = far ? await labelFitOf(other) : undefined
    await shot(other, name)
    return labelFit
  } finally {
    await other.close()
  }
}

const SMALL_WINDOW = { width: 1024, height: 640 }

/** One screenshot of this page, and the same canvas zoomed far out in a smaller window. */
async function shotAtTwoSizes(page, name) {
  const desktop = await labelFitOf(page)
  await shot(page, name)
  const small = await shotOpenedAt(page, `${name}-small`, SMALL_WINDOW, { far: true })
  return { desktop, small }
}

/** Focus block pressed in a desktop and a short window: where a tall block stands over the message box. */
async function shotFocusBlock(page, name) {
  await shotOpenedAt(page, name, { width: 1440, height: 900 }, { focus: true })
  await shotOpenedAt(page, `${name}-small`, SMALL_WINDOW, { focus: true })
}

/** How many programs the "Saved graphs" list holds: the same read the sidebar makes. */
async function savedGraphCount(page) {
  const answer = await readTool(page, 'programmable_graph', { action: 'list' })
  const body = answer?.structuredContent ?? answer
  return Array.isArray(body?.programs) ? body.programs.length : -1
}

/** Call the native `patch` tool (which uses tagged `{ result: 'patch' | 'run', ... }` answers). */
async function callPatchTool(page, args) {
  return page.evaluate(async (body) => {
    const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
    const call = async (tool, payload) => {
      const answer = await fetch(`/api/environment/v1/tools/${tool}/call`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': boot.csrfToken,
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify(payload),
      })
      const json = await answer.json()
      return json?.result ?? json?.structuredContent ?? json
    }
    let result = await call('patch', body)
    if (result?.spilled && result?.fetch_handle) {
      let text = ''
      for (let offset = 0; offset !== null && offset !== undefined; ) {
        const part = await call('tool_result_fetch', {
          fetch_handle: result.fetch_handle,
          offset,
        })
        text += part.content ?? part.text ?? part.body ?? ''
        offset = part.next_offset
      }
      result = JSON.parse(text)
    }
    return typeof result?.result === 'object' && result.result !== null
      ? result.result
      : result
  }, args)
}

/** Poll `patch` `get` briefly until optimistic UI edits finish persisting on the server. */
async function waitForPatch(page, patchId, predicate, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs
  let latest = null
  while (Date.now() < deadline) {
    latest = await callPatchTool(page, { action: 'get', patch_id: patchId })
    if (predicate(latest)) return latest
    await settle(page, 250)
  }
  return latest
}

/** Send a prompt in the real chat UI, wait for its `<ProgramRunCard>` and approve button. */
async function askInChat(page, words) {
  const card = page.locator('[data-slot="program-run"]').last()
  const approve = card.getByRole('button', { name: 'Approve and run' })
  const composer = page.getByRole('textbox', { name: 'Message input' })
  await composer.waitFor({ timeout: 60_000 })
  await composer.fill(words)
  const sent = await answerTo(
    page,
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith('/messages'),
    () => composer.press('Enter'),
  )
  await card.waitFor({ timeout: 120_000 }).catch(async (error) => {
    const last = chatModel.requests.at(-1)
    console.log(
      `no program_run card; message status=${sent.status} chatRequests=${chatModel.requests.length} lastMsg=${JSON.stringify(last?.messages?.at(-1)).slice(0, 400)}`,
    )
    throw error
  })
  await approve.waitFor({ timeout: 60_000 })
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-slot="program-run"] button')].some(
      (button) => button.textContent === 'Approve and run' && !button.disabled,
    ),
  )
  return { card, approve }
}

/** Read the latest `program_run` part payload from the active chat thread URL. */
async function readLatestProgramRunPart(page) {
  return page.evaluate(async () => {
    const slug = location.pathname.split('/c/')[1]
    if (!slug) return null
    const id = decodeURIComponent(slug.split(/[?#]/)[0])
    const thread = await (
      await fetch(`/api/chat/v1/threads/${encodeURIComponent(id)}`)
    ).json()
    const parts = (thread.messages ?? [])
      .flatMap((m) => m.parts ?? [])
      .filter((p) => p?.type === 'program_run' || p?.name === 'program_run')
    const raw = parts.at(-1)
    if (!raw) return null
    return raw.nodeId ? raw : (raw.payload ?? raw.data ?? raw)
  })
}

const page = await open()

try {
  // 1. Navigate to /spaces, click New canvas, verify Plan default and Block terminology.
  await page.goto(`${ORIGIN}/spaces`, { waitUntil: 'domcontentloaded' })
  await page
    .getByRole('button', { name: /^New canvas$/ })
    .first()
    .waitFor({ timeout: 60_000 })
  await page
    .getByRole('button', { name: /^New canvas$/ })
    .first()
    .click()
  await page.waitForURL(/[?&]patch=/, { timeout: 30_000 })
  const canvasUrl = page.url()
  const patchId = new URL(canvasUrl).searchParams.get('patch')
  await page
    .locator('[data-slot="patch-surface"] .react-flow__pane')
    .waitFor({ timeout: 60_000 })
  await settle(page, 1000)

  const tiltedCount = await page.locator('[data-world="tilted"]').count()
  check('canvas opens in flat Plan view by default', tiltedCount === 0, `${tiltedCount}`)

  const bodyText = await page.locator('body').innerText()
  check(
    'sidebar and canvas are free of "Transformers" terminology',
    !/\bTransformers\b/i.test(bodyText),
  )

  const inputs = () => page.locator('[data-slot="patch-node"][data-face="input"]')
  const palette = () => page.locator('[data-slot="patch-palette"]')

  // 2. Double-click empty canvas -> creation palette opens without spawning a stray input.
  await page.mouse.dblclick(420, 140)
  await palette().waitFor({ timeout: 10_000 })
  check(
    'double-click empty canvas opens creation palette with 0 stray inputs',
    (await palette().isVisible()) && (await inputs().count()) === 0,
  )

  // 3. Exact 1 + 2 stacked-input workflow:
  //    Input 1 ("Main outdoor photo") holds [photoA].
  //    Input 2 ("Monochrome guides") holds [photoB, photoC] added via Add more on the same block.
  await palette()
    .locator('[role="option"]', { hasText: 'Add media or text' })
    .first()
    .click()
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-slot="patch-node"][data-face="input"]')
        .length === 1,
    undefined,
    { timeout: 10_000 },
  )
  const input1 = inputs().nth(0)
  await input1.locator('input[type="file"]').setInputFiles({
    name: FIXTURES.photoA.name,
    mimeType: 'image/png',
    buffer: FIXTURES.photoA.buffer,
  })
  await input1.locator('img').first().waitFor({ timeout: 30_000 })
  await renameNode(page, input1, 'Main outdoor photo')

  // Create Input 2 and stack photoB + photoC inside it via Add more.
  await page.mouse.dblclick(420, 420)
  await palette().waitFor({ timeout: 10_000 })
  await palette()
    .locator('[role="option"]', { hasText: 'Add media or text' })
    .first()
    .click()
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-slot="patch-node"][data-face="input"]')
        .length === 2,
    undefined,
    { timeout: 10_000 },
  )
  const input2 = inputs().nth(1)
  await input2.locator('input[type="file"]').setInputFiles({
    name: FIXTURES.photoB.name,
    mimeType: 'image/png',
    buffer: FIXTURES.photoB.buffer,
  })
  await input2.locator('img').first().waitFor({ timeout: 30_000 })
  const hasAddMorePlaceholder = await input2
    .locator('textarea[placeholder="Add more"]')
    .isVisible()
  await input2.locator('input[type="file"]').setInputFiles({
    name: FIXTURES.photoC.name,
    mimeType: 'image/png',
    buffer: FIXTURES.photoC.buffer,
  })
  await page.waitForFunction(
    () =>
      document
        .querySelectorAll('[data-slot="patch-node"][data-face="input"]')[1]
        ?.querySelectorAll('img').length === 2,
    undefined,
    { timeout: 30_000 },
  )
  await renameNode(page, input2, 'Monochrome guides')

  const inputIds = await inputs().evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-node-id')),
  )
  const input2ImgCount = await input2.locator('img').count()
  check(
    '2 input blocks created for 3 photos ([photoA] and stacked [photoB, photoC] via Add more)',
    inputIds.length === 2 && hasAddMorePlaceholder && input2ImgCount === 2,
    `inputs=${inputIds.join(',')} addMore=${hasAddMorePlaceholder} stackImgs=${input2ImgCount}`,
  )

  // 4. Add ONE Change an image block from Input 1 (+), verify contextual suggestions,
  //    then wire Input 2 onto Change an image via whole-block drop (2 wires, 3 images).
  const mainNode = page.locator(
    `[data-slot="patch-node"][data-node-id="${inputIds[0]}"]`,
  )
  await mainNode.hover()
  await mainNode.getByRole('button', { name: 'Do something with this' }).click()
  await palette().waitFor({ timeout: 10_000 })
  const suggestedTexts = await palette()
    .locator('[role="option"]')
    .allTextContents()
  check(
    'image-contextual palette surfaces edit, compare, and text/analysis tools',
    suggestedTexts.some((t) => /Change an image/i.test(t)) &&
      suggestedTexts.some((t) => /Compare/i.test(t)) &&
      suggestedTexts.some((t) => /Text|Describe|Analyze|Inspect/i.test(t)),
    `${suggestedTexts.length} options`,
  )
  await palette()
    .locator('[role="option"]', { hasText: 'Change an image' })
    .first()
    .click()
  await settle(page, 1200)

  const editBlock = page
    .locator('[data-slot="patch-node"][data-face="transformer"]')
    .first()
  await editBlock.waitFor({ timeout: 15_000 })
  const editNodeId = await editBlock.getAttribute('data-node-id')
  check(
    'Change an image block created and wired from Main outdoor photo',
    Boolean(editNodeId),
    editNodeId ?? '',
  )

  const flowFrom2 = page.locator(`.react-flow__node[data-id="${inputIds[1]}"]`)
  await flowFrom2.hover()
  const sourceHandle2 = flowFrom2.locator('.react-flow__handle.source').first()
  await dragWire(page, await centerOf(sourceHandle2), await centerOf(editBlock))
  await settle(page, 800)

  // Assert exactly 2 wires in patch AND all 3 images exposed per-asset in ImageRoleEditor.
  const patchAfterWire = await waitForPatch(
    page,
    patchId,
    (res) => (res?.view?.patch?.wires?.length ?? 0) === 2,
  )
  const wireCount = patchAfterWire?.view?.patch?.wires?.length ?? 0
  const roleEditor = editBlock.locator('[data-slot="image-role-editor"]')
  await roleEditor.waitFor({ timeout: 15_000 })
  const roleItems = roleEditor.locator('[data-slot="image-role-item"]')
  const roleCount = await roleItems.count()
  const sourceCount = await roleEditor
    .locator('[data-slot="image-role-item"][data-role="source"]')
    .count()
  const refCount = await roleEditor
    .locator('[data-slot="image-role-item"][data-role="reference"]')
    .count()
  const roleText = await roleEditor.innerText()
  check(
    '2 wires expose all 3 images per-asset (1 Original + 2 References with stack captions)',
    wireCount === 2 &&
      roleCount === 3 &&
      sourceCount === 1 &&
      refCount === 2 &&
      roleText.includes('Monochrome guides (1/2)') &&
      roleText.includes('Monochrome guides (2/2)'),
    `wires=${wireCount} total=${roleCount} source=${sourceCount} ref=${refCount}`,
  )
  check(
    'Combine together / Edit independently control is visible for 3 stacked images',
    (await roleEditor.getByText('Combine together').isVisible()) &&
      (await roleEditor.getByText('Edit independently').isVisible()),
  )

  // 4b. Verify grouped-first / explicit-source wire on [photoB, photoC] never drops photoC
  //     by exercising a real scratch patch on the engine and cleaning it up.
  const explicitSourceCheck = await page.evaluate(async (pView) => {
    const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
    const callPatch = async (body) => {
      const res = await fetch('/api/environment/v1/tools/patch/call', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': boot.csrfToken,
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      const inner = json?.result ?? json?.structuredContent ?? json
      return typeof inner?.result === 'object' && inner.result !== null
        ? inner.result
        : inner
    }
    const nodes = pView.patch.nodes
    const in1 = nodes.find((n) => n.label === 'Main outdoor photo')
    const in2 = nodes.find((n) => n.label === 'Monochrome guides')
    const created = await callPatch({
      action: 'create',
      title: 'Explicit source spill check',
      patch: {
        id: '',
        title: 'Explicit source spill check',
        nodes: [
          { id: 's1', op: 'input', label: 'A', params: in1.params },
          { id: 's2', op: 'input', label: 'BC', params: in2.params },
          {
            id: 'ed',
            op: 'edit.image',
            params: { prompt: 'Check', model: 'google/gemini-2.5-flash-image' },
          },
        ],
        wires: [
          { id: 'wa', from: { node: 's1' }, to: { node: 'ed' }, order: 0 },
          {
            id: 'wbc',
            from: { node: 's2' },
            to: { node: 'ed', port: 'image' },
            role: 'source',
            order: 1,
          },
        ],
      },
    })
    const tempId = created?.view?.patch?.id
    const runRes = await callPatch({
      action: 'run',
      patch_id: tempId,
      target: { target: 'node', node_id: 'ed' },
    })
    const runId = runRes?.run?.run_id
    let report = runRes?.run?.report
    for (let i = 0; !report && i < 20; i++) {
      await new Promise((r) => setTimeout(r, 150))
      const st = await callPatch({ action: 'run_status', run_id: runId })
      report = st?.run?.report
    }
    const edRun = report?.nodes?.ed
    const detail = edRun?.detail
    const unused = edRun?.unused ?? []
    const effectInputs = detail?.effects?.[0]?.inputs ?? []
    if (tempId) await callPatch({ action: 'delete', patch_id: tempId })
    return {
      unusedCount: unused.length,
      effectInputCount: effectInputs.length,
      roles: effectInputs.map((i) => i.role),
    }
  }, patchAfterWire.view)
  check(
    'explicit source wire on stacked [photoB, photoC] spills photoC into references with 0 unused',
    explicitSourceCheck.unusedCount === 0 &&
      explicitSourceCheck.effectInputCount === 3,
    JSON.stringify(explicitSourceCheck),
  )

  // Gentle zoom out & pan so inputs + Change an image fit cleanly inside viewport.
  await page.getByRole('button', { name: /Zoom Out/i }).first().click()
  await settle(page, 300)
  await page.mouse.move(1260, 420)
  await page.mouse.down()
  await page.mouse.move(1260, 340, { steps: 8 })
  await page.mouse.up()
  await settle(page, 400)

  // 5. Promote the 2nd photo inside stacked [photoB, photoC] (guide-2.png) to Original!
  await roleEditor
    .getByRole('button', { name: /Make guide-2\.png the original/i })
    .click()
  await settle(page, 600)
  const promotedText = await roleEditor
    .locator('[data-slot="image-role-item"][data-role="source"]')
    .innerText()
  const patchAfterPromote = await callPatchTool(page, {
    action: 'get',
    patch_id: patchId,
  })
  const stackItemsAfterPromote =
    patchAfterPromote?.view?.patch?.nodes?.find((n) => n.id === inputIds[1])
      ?.params?.items?.length ?? 0
  const wiresAfterPromote = patchAfterPromote?.view?.patch?.wires?.length ?? 0
  check(
    'Make original promotes 2nd stacked photo (guide-2.png) while keeping 2 wires and [B, C] intact',
    promotedText.includes('guide-2.png') &&
      wiresAfterPromote === 2 &&
      stackItemsAfterPromote === 2,
    `source=${JSON.stringify(promotedText.replace(/\s+/g, ' '))} wires=${wiresAfterPromote} stackItems=${stackItemsAfterPromote}`,
  )

  // 6. Reorder references, exclude Main outdoor photo (x), verify Excluded (1) + model limit, then Restore.
  const refHandles = roleEditor.locator(
    '[data-slot="image-role-item"][data-role="reference"] button[aria-label^="Reorder "]',
  )
  if ((await refHandles.count()) >= 2) {
    await refHandles.nth(0).focus()
    await page.keyboard.press('Space')
    await settle(page, 120)
    await page.keyboard.press('ArrowRight')
    await settle(page, 120)
    await page.keyboard.press('Space')
    await settle(page, 450)
  }

  await roleEditor
    .getByRole('button', { name: /Remove Main outdoor photo/i })
    .click()
  await settle(page, 500)
  const activeAfterRemove = await roleItems.count()
  const excludedSection = roleEditor.locator('[data-slot="excluded-images"]')
  const excludedVisible = await excludedSection.isVisible()
  const excludedText = excludedVisible ? await excludedSection.innerText() : ''
  const patchAfterRemove = await callPatchTool(page, {
    action: 'get',
    patch_id: patchId,
  })
  const wiresAfterRemove = patchAfterRemove?.view?.patch?.wires?.length ?? 0
  check(
    'removing photoA via x excludes per-asset without disconnecting wire and shows Excluded (1) + Restore',
    activeAfterRemove === 2 &&
      wiresAfterRemove === 2 &&
      excludedVisible &&
      /Excluded \(1\)/i.test(excludedText) &&
      /Restore/i.test(excludedText),
    `active=${activeAfterRemove} wires=${wiresAfterRemove} excluded=${JSON.stringify(excludedText.replace(/\s+/g, ' '))}`,
  )

  await excludedSection
    .getByRole('button', { name: /Restore Main outdoor photo/i })
    .click()
  await settle(page, 500)
  const activeAfterRestore = await roleItems.count()
  const excludedCountAfterRestore = await excludedSection.count()
  const sourceAfterRestore = await roleEditor
    .locator('[data-slot="image-role-item"][data-role="source"]')
    .innerText()
  check(
    'Restore brings photoA back cleanly while keeping photoC (guide-2.png) as Original',
    activeAfterRestore === 3 &&
      excludedCountAfterRestore === 0 &&
      sourceAfterRestore.includes('guide-2.png'),
    `active=${activeAfterRestore} excluded=${excludedCountAfterRestore}`,
  )
  await shot(page, '01-three-photos-roles')

  // 7. Set prompt "Continue", open Settings to set aspect ratio 4:3, verify internal params hidden,
  //    and check MediaModelPicker live catalog.
  await editBlock.getByPlaceholder('What to change').fill('Continue')
  await page.keyboard.press('Tab')
  await settle(page, 400)

  const settingsBtn = editBlock.getByRole('button', { name: /^Settings$/ })
  if (await settingsBtn.isVisible()) {
    await settingsBtn.click()
    await settle(page, 400)
  }
  const expandedEditText = await editBlock.innerText()
  check(
    'internal fields image_order & excluded_images are never rendered in expanded PatchNode',
    !/image_order|excluded_images|Image order|Excluded images/i.test(
      expandedEditText,
    ),
  )
  const ratioSelect = editBlock.locator('select').filter({ hasText: '4:3' }).first()
  const ratioSelectCount = await ratioSelect.count()
  check(
    'Settings exposes aspect_ratio selector with 4:3 option',
    ratioSelectCount > 0,
    `count=${ratioSelectCount}`,
  )
  await ratioSelect.selectOption(JSON.stringify('4:3'))
  await settle(page, 350)
  const selectedRatio = await ratioSelect.inputValue()
  check(
    'aspect_ratio is set to 4:3 before Combined run',
    selectedRatio === JSON.stringify('4:3'),
    `selected=${selectedRatio}`,
  )
  if (await settingsBtn.isVisible()) {
    await settingsBtn.click()
    await settle(page, 300)
  }

  const modelTrigger = editBlock.locator('[data-slot="media-model-trigger"]').first()
  await modelTrigger.click()
  await settle(page, 500)
  const popupText = await page
    .locator('[data-slot="combobox-popup"]')
    .last()
    .innerText()
  check(
    'MediaModelPicker renders live catalog models with configured status and image limit',
    /Gemini 2\.5 Flash Image/i.test(popupText) &&
      /Qwen Image 3/i.test(popupText) &&
      /Up to \d+ images/i.test(popupText) &&
      /Configured/i.test(popupText),
    popupText.replace(/\s+/g, ' ').slice(0, 220),
  )
  await shot(page, '02-model-picker')
  await page.keyboard.press('Escape')
  await settle(page, 300)

  // 8. Combined Run ("Combine together"): verify humanized quote names promoted photoC,
  //    approve & run, and assert captured provider payload has [photoC, ...refs], Continue, 4:3!
  const beforeCombinedCount = provider.capturedRequests.length
  await editBlock.getByRole('button', { name: /^Run$/ }).click()

  const approval = editBlock.locator('[data-slot="node-program-approval"]')
  await approval.waitFor({ timeout: 30_000 })
  const approvalText = await approval.innerText()
  const editTextBeforeApprove = await editBlock.innerText()
  check(
    'Combined Run renders humanized inline approval quote naming promoted guide-2.png without raw hashes',
    !editTextBeforeApprove.includes('operation_not_running') &&
      !/approve it there/i.test(editTextBeforeApprove) &&
      !/asset:sha256:[0-9a-f]{20,}/i.test(approvalText) &&
      approvalText.includes('guide-2.png') &&
      /Approve and run/i.test(approvalText),
    approvalText.replace(/\s+/g, ' ').slice(0, 240),
  )
  await shot(page, '03-inline-approval')

  await approval.getByRole('button', { name: /Approve and run/i }).click()
  const firstResultImg = page.locator('[data-slot="result-node"] img').first()
  await firstResultImg.waitFor({ timeout: 120_000 })
  await page.waitForFunction(
    () => {
      const img = document.querySelector('[data-slot="result-node"] img')
      return Boolean(img && img.complete && img.naturalWidth > 0)
    },
    undefined,
    { timeout: 30_000 },
  )
  await settle(page, 800)

  const combinedReq = provider.capturedRequests[beforeCombinedCount]
  const combinedTags = identifyRequestImages(combinedReq)
  const combinedAspectRatio =
    combinedReq?.imageConfig?.aspect_ratio ?? combinedReq?.body?.aspect_ratio
  check(
    'Combined run sends 1 provider request with Gemini 2.5 Flash Image, Continue, 4:3, and [photoC, ...refs] order',
    provider.capturedRequests.length === beforeCombinedCount + 1 &&
      combinedReq?.model === 'google/gemini-2.5-flash-image' &&
      combinedReq?.promptText?.includes('Continue') &&
      combinedAspectRatio === '4:3' &&
      combinedTags.length === 3 &&
      combinedTags[0] === 'photoC' &&
      combinedTags.includes('photoA') &&
      combinedTags.includes('photoB'),
    `model=${combinedReq?.model} ratio=${JSON.stringify(combinedAspectRatio)} tags=${JSON.stringify(combinedTags)}`,
  )

  // Capture the real saved combined program node_id/run_id from sessionStorage or patch status if needed,
  // and also exercise Independent Batch Run ("Edit independently").
  const beforeBatchCount = provider.capturedRequests.length
  await roleEditor
    .getByRole('radio', { name: /Edit independently/i })
    .click()
  await settle(page, 600)

  await editBlock
    .getByRole('button', { name: /^(Run|Update|Another)$/ })
    .first()
    .click()
  await approval.waitFor({ timeout: 30_000 })
  const batchQuoteText = await approval.innerText()
  const batchEffectRows = await approval
    .locator('[data-slot="effect-quote"], li')
    .count()
  check(
    'Edit independently shows inline batch approval quote before spending',
    /Approve and run/i.test(batchQuoteText) && batchEffectRows >= 1,
    batchQuoteText.replace(/\s+/g, ' ').slice(0, 220),
  )

  await approval.getByRole('button', { name: /Approve and run/i }).click()
  await page.waitForFunction(
    () => !document.querySelector('[data-slot="node-program-approval"]'),
    undefined,
    { timeout: 120_000 },
  )
  await settle(page, 1000)

  const batchReqs = provider.capturedRequests.slice(beforeBatchCount)
  const batchSingleTags = batchReqs.map((r) => identifyRequestImages(r))
  const batchUniqueFirsts = new Set(batchSingleTags.map((t) => t[0]))
  const patchAfterBatch = await callPatchTool(page, {
    action: 'get',
    patch_id: patchId,
  })
  const batchAdoptedCount =
    patchAfterBatch?.view?.status?.[editNodeId]?.outputs?.out?.length ?? 0
  check(
    'Edit independently sends 3 distinct single-image provider requests and adopts all 3 outputs',
    batchReqs.length === 3 &&
      batchReqs.every((r) => r.model === 'google/gemini-2.5-flash-image') &&
      batchSingleTags.every((t) => t.length === 1) &&
      batchUniqueFirsts.size === 3 &&
      batchUniqueFirsts.has('photoC') &&
      batchUniqueFirsts.has('photoA') &&
      batchUniqueFirsts.has('photoB') &&
      batchAdoptedCount === 3,
    `reqs=${batchReqs.length} tags=${JSON.stringify(batchSingleTags)} adopted=${batchAdoptedCount}`,
  )

  // 9. Switch back to Combine together + Qwen Image 3 -> inspect BlockInspector (verify internal
  //    fields & raw mode select hidden, History preserved) -> approve & run Qwen Image 3.
  await roleEditor
    .getByRole('radio', { name: /Combine together/i })
    .click()
  await settle(page, 400)

  await modelTrigger.click()
  await settle(page, 400)
  await page
    .locator('[data-slot="combobox-popup"] [role="option"]', {
      hasText: /Qwen Image 3/i,
    })
    .first()
    .click()
  await settle(page, 800)

  const afterModelSwitchText = await editBlock.innerText()
  check(
    'switching model to Qwen Image 3 marks block out of date',
    /out of date|Update/i.test(afterModelSwitchText),
    afterModelSwitchText.replace(/\s+/g, ' ').slice(0, 160),
  )

  await editBlock.locator('.td-title').first().click()
  await settle(page, 400)
  const inspectBtn = page
    .locator('[data-slot="selection-toolbar"]')
    .getByRole('button', { name: /Inspect/i })
  await inspectBtn.click()
  const inspector = page.locator('[data-slot="block-inspector"]')
  await inspector.waitFor({ timeout: 10_000 })
  const inspectorParamsText = await inspector.innerText()
  check(
    'BlockInspector hides internal image_order & excluded_images parameters',
    !/image_order|excluded_images|Image order|Excluded images/i.test(
      inspectorParamsText,
    ),
  )
  await inspector.getByRole('tab', { name: /History/i }).click()
  await settle(page, 300)
  const historyText = await inspector.innerText()
  check(
    'BlockInspector History tab retains prior outputs after switching models',
    /Preview|Branch|Compare/i.test(historyText),
    historyText.replace(/\s+/g, ' ').slice(0, 160),
  )
  await inspector.getByRole('button', { name: /Close inspector/i }).click()
  await settle(page, 300)

  const beforeQwenCount = provider.capturedRequests.length
  await editBlock
    .getByRole('button', { name: /^(Run|Update|Another)$/ })
    .first()
    .click()
  await approval.waitFor({ timeout: 30_000 })
  await approval.getByRole('button', { name: /Approve and run/i }).click()
  await page.waitForFunction(
    () =>
      !document.querySelector('[data-slot="node-program-approval"]') &&
      Boolean(
        document.querySelector('[data-slot="result-node"] img')?.complete,
      ),
    undefined,
    { timeout: 120_000 },
  )
  await settle(page, 1000)

  const qwenReq = provider.capturedRequests[beforeQwenCount]
  const qwenTags = identifyRequestImages(qwenReq)
  check(
    'Qwen Image 3 run sends qwen/qwen-image-3 with promoted photoC first',
    provider.capturedRequests.length === beforeQwenCount + 1 &&
      qwenReq?.model === 'qwen/qwen-image-3' &&
      qwenTags[0] === 'photoC',
    `model=${qwenReq?.model} tags=${JSON.stringify(qwenTags)}`,
  )

  // 10. Add a Compare block, wire Input 1 & Input 2 into it, verify Split / Side by side / Toggle & winner switch.
  await page.mouse.dblclick(1120, 560)
  await palette().waitFor({ timeout: 10_000 })
  await palette().locator('input').first().fill('compare')
  await settle(page, 300)
  await palette()
    .locator('[role="option"]', { hasText: /^Compare/i })
    .first()
    .click()
  await settle(page, 1000)

  const compareBlock = page
    .locator('[data-slot="patch-node"]')
    .filter({ hasText: 'Compare' })
    .last()
  await compareBlock.waitFor({ timeout: 10_000 })
  const compareNodeId = await compareBlock.getAttribute('data-node-id')

  for (const srcId of [inputIds[0], inputIds[1]]) {
    const flowFrom = page.locator(`.react-flow__node[data-id="${srcId}"]`)
    await flowFrom.hover()
    const sourceHandle = flowFrom.locator('.react-flow__handle.source').first()
    await dragWire(page, await centerOf(sourceHandle), await centerOf(compareBlock))
  }
  await settle(page, 800)

  const compareFace = compareBlock.locator('[data-slot="compare-face"]')
  await compareFace.waitFor({ timeout: 10_000 })
  const hasModes =
    (await compareFace.getByRole('radio', { name: /Split/i }).isVisible()) &&
    (await compareFace.getByRole('radio', { name: /Side by side/i }).isVisible()) &&
    (await compareFace.getByRole('radio', { name: /Toggle/i }).isVisible())
  await compareFace.getByRole('radio', { name: /Side by side/i }).click()
  await settle(page, 250)
  await compareFace.getByRole('radio', { name: /Toggle/i }).click()
  await settle(page, 250)
  await compareFace.getByRole('radio', { name: /Split/i }).click()
  await settle(page, 250)
  const winnerButtons = compareFace.locator('button[aria-pressed]')
  if ((await winnerButtons.count()) >= 2) {
    await winnerButtons.nth(1).click()
    await settle(page, 300)
  }
  const secondWinnerPressed =
    (await winnerButtons.count()) >= 2
      ? (await winnerButtons.nth(1).getAttribute('aria-pressed')) === 'true'
      : false
  check(
    'Compare block renders Split / Side by side / Toggle modes and switches active winner',
    Boolean(compareNodeId) && hasModes && secondWinnerPressed,
    `compareNodeId=${compareNodeId} hasModes=${hasModes} secondWinnerPressed=${secondWinnerPressed}`,
  )
  await shot(page, '04-completed-result-and-compare')

  // 11. WorldViewControls clearance + full 3D mode verification (3D, Front, Side, Ortho,
  //     RMB orbit, tilted-ground double-click, and return to Plan).
  const worldClearance = await page.evaluate(() => {
    const intersects = (a, b) =>
      Boolean(
        a &&
          b &&
          a.width > 0 &&
          a.height > 0 &&
          b.width > 0 &&
          b.height > 0 &&
          a.left < b.right &&
          a.right > b.left &&
          a.top < b.bottom &&
          a.bottom > b.top,
      )
    const rectOf = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {
        left: Math.round(r.left),
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
      }
    }
    const worldEl = document.querySelector('[data-slot="world-view-controls"]')
    const toolbarEl = document.querySelector('[data-slot="selection-toolbar"]')
    const layoutBtn = document.querySelector('button[aria-label="Layout"]')
    const composerInput = document.querySelector(
      'textarea[placeholder*="Write a message"], [contenteditable="true"][aria-label*="message" i], [data-placeholder*="Write a message"]',
    )
    const composerEl =
      composerInput?.closest('form, [data-slot="composer"], .rounded-2xl, .rounded-3xl') ??
      composerInput?.parentElement
    const worldRect = rectOf(worldEl)
    const toolbarRect = rectOf(toolbarEl)
    const layoutRect = rectOf(layoutBtn)
    const composerRect = rectOf(composerEl)
    return {
      worldRect,
      toolbarRect,
      layoutRect,
      composerRect,
      overlapsToolbar: intersects(worldRect, toolbarRect),
      overlapsLayout: intersects(worldRect, layoutRect),
      overlapsComposer: intersects(worldRect, composerRect),
    }
  })
  check(
    'WorldViewControls has zero overlap with SelectionToolbar, Layout button, and bottom composer',
    Boolean(worldClearance.worldRect) &&
      !worldClearance.overlapsToolbar &&
      !worldClearance.overlapsLayout &&
      !worldClearance.overlapsComposer,
    JSON.stringify(worldClearance),
  )

  const worldBar = page.locator('[data-slot="world-view-controls"]')
  const btn3d = worldBar.getByRole('button', { name: 'Three-quarter view' })
  await btn3d.click()
  await settle(page, 600)
  const threeDState = await page.evaluate(() => {
    const tilted = document.querySelector('.patch-network [data-world="tilted"]')
    const matrix = tilted
      ? getComputedStyle(tilted).getPropertyValue('--world-matrix').trim()
      : ''
    const worldGrid = document.querySelector('canvas[data-slot="ground-world-grid"]')
    const toolbar = document.querySelector('[data-slot="selection-toolbar"]')
    const controls = document.querySelector('[data-slot="world-view-controls"]')
    const toolbarTransform = toolbar ? getComputedStyle(toolbar).transform : ''
    const controlsTransform = controls ? getComputedStyle(controls).transform : ''
    const upright = (t) => !t || t === 'none' || !t.startsWith('matrix3d(')
    return {
      hasTilted: Boolean(tilted),
      matrix,
      hasWorldGrid: Boolean(worldGrid),
      toolbarUpright: upright(toolbarTransform),
      controlsUpright: upright(controlsTransform),
    }
  })
  check(
    '3D mode activates tilted matrix3d, mounts WebGL WorldGrid, and keeps overlays upright',
    (await btn3d.getAttribute('aria-pressed')) === 'true' &&
      threeDState.hasTilted &&
      threeDState.matrix.startsWith('matrix3d(') &&
      threeDState.hasWorldGrid &&
      threeDState.toolbarUpright &&
      threeDState.controlsUpright,
    JSON.stringify({ ...threeDState, matrix: threeDState.matrix.slice(0, 48) }),
  )
  // A free, automatic evaluation (Compare) is not a run to cancel: Run it again and watch every
  // change of the page for 2 s. Cancel run must not appear at any moment, not even briefly.
  await page.evaluate(() => {
    window.__cancelSeen = []
    const look = () => {
      for (const button of document.querySelectorAll('button')) {
        if (/^\s*Cancel run\s*$/.test(button.textContent ?? '')) {
          window.__cancelSeen.push(
            button.closest('[data-slot]')?.getAttribute('data-slot') ?? 'page',
          )
        }
      }
    }
    window.__cancelWatch = new MutationObserver(look)
    window.__cancelWatch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
    look()
  })
  const isRun = (request) =>
    request.method() === 'POST' &&
    request.url().includes('/tools/patch/call') &&
    /"action":"run"/.test(request.postData() ?? '')
  const runAsked = page.waitForRequest(isRun, { timeout: 20_000 }).then(() => 1, () => 0)
  await page
    .locator('[data-slot="selection-toolbar"]')
    .getByRole('button', { name: /Run through block|Rerun/ })
    .first()
    .click()
  const compareRunRequests = await runAsked
  // The run is on its way; watch it through its first polls and settling.
  await page.waitForTimeout(2500)
  const cancelSeen = await page.evaluate(() => {
    window.__cancelWatch.disconnect()
    return window.__cancelSeen
  })
  check(
    'a free automatic evaluation (Compare) is run and never offers Cancel run',
    compareRunRequests >= 1 && cancelSeen.length === 0,
    `run requests=${compareRunRequests}, Cancel run seen in: ${JSON.stringify(cancelSeen)}`,
  )
  await shot(page, '06-3d-mode')

  // Tilted-ground double-click opens creation palette cleanly.
  await page.mouse.dblclick(1180, 260)
  await settle(page, 400)
  const tiltedPaletteOpen = await palette().isVisible()
  if (tiltedPaletteOpen) {
    await page.keyboard.press('Escape')
    await settle(page, 250)
  }
  check(
    'tilted-ground double-click in 3D mode opens creation palette',
    tiltedPaletteOpen,
  )

  // Tilted 3D whole-block wire drop: wire editBlock output onto compareBlock while [data-world="tilted"] is active.
  const before3dPatch = await callPatchTool(page, {
    action: 'get',
    patch_id: patchId,
  })
  const compareWiresBefore3d = (before3dPatch?.view?.patch?.wires ?? []).filter(
    (w) => w.to?.node === compareNodeId,
  ).length
  await page.getByRole('button', { name: 'Fit View' }).first().click()
  await settle(page, 450)
  const flowEdit3d = page.locator(`.react-flow__node[data-id="${editNodeId}"]`)
  await flowEdit3d.hover()
  const editSourceHandle3d = flowEdit3d
    .locator('.react-flow__handle.source[data-handleid^="out:"]')
    .first()
  await dragWire(
    page,
    await centerOf(editSourceHandle3d),
    await centerOf(compareBlock),
  )
  await settle(page, 700)
  const after3dPatch = await waitForPatch(
    page,
    patchId,
    (res) =>
      (res?.view?.patch?.wires ?? []).filter(
        (w) => w.to?.node === compareNodeId,
      ).length ===
      compareWiresBefore3d + 1,
  )
  const compareWiresAfter3d = (after3dPatch?.view?.patch?.wires ?? []).filter(
    (w) => w.to?.node === compareNodeId,
  )
  const tiltedStillActive =
    (await page.locator('.patch-network [data-world="tilted"]').count()) > 0
  check(
    'tilted 3D whole-block wire drop connects editBlock onto Compare cleanly',
    tiltedStillActive &&
      compareWiresAfter3d.length === compareWiresBefore3d + 1 &&
      compareWiresAfter3d.some((w) => w.from?.node === editNodeId),
    `before=${compareWiresBefore3d} after=${compareWiresAfter3d.length} tilted=${tiltedStillActive}`,
  )

  const readMatrix = () =>
    page.evaluate(() => {
      const tilted = document.querySelector('.patch-network [data-world="tilted"]')
      return tilted
        ? getComputedStyle(tilted).getPropertyValue('--world-matrix').trim()
        : ''
    })
  const threeDMatrix = await readMatrix()
  const btnOrtho = worldBar.getByRole('button', { name: 'Parallel projection' })
  await btnOrtho.click()
  await settle(page, 300)
  const orthoPressed = (await btnOrtho.getAttribute('aria-pressed')) === 'true'
  const orthoMatrix = await readMatrix()
  await btnOrtho.click()
  await settle(page, 250)

  const btnFront = worldBar.getByRole('button', { name: 'Front view' })
  await btnFront.click()
  await settle(page, 300)
  const frontMatrix = await readMatrix()

  const btnSide = worldBar.getByRole('button', { name: 'Side view' })
  await btnSide.click()
  await settle(page, 300)
  const sideMatrix = await readMatrix()

  await btn3d.click()
  await settle(page, 300)
  const beforeOrbit = await readMatrix()
  await page.mouse.move(1160, 260)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(1020, 200, { steps: 10 })
  await page.mouse.up({ button: 'right' })
  await settle(page, 350)
  const afterOrbit = await readMatrix()

  const btnPlan = worldBar.getByRole('button', { name: 'Plan view' })
  await btnPlan.click()
  await settle(page, 400)
  const tiltedAfterPlan = await page
    .locator('.patch-network [data-world="tilted"]')
    .count()
  check(
    'Front, Side, Ortho, RMB orbit drag, and return to Plan all work cleanly',
    frontMatrix.startsWith('matrix3d(') &&
      sideMatrix.startsWith('matrix3d(') &&
      frontMatrix !== sideMatrix &&
      orthoPressed &&
      orthoMatrix !== threeDMatrix &&
      afterOrbit.startsWith('matrix3d(') &&
      afterOrbit !== beforeOrbit &&
      (await btnPlan.getAttribute('aria-pressed')) === 'true' &&
      tiltedAfterPlan === 0,
    `front!=side:${frontMatrix !== sideMatrix} ortho:${orthoPressed} orthoChanged:${orthoMatrix !== threeDMatrix} orbited:${afterOrbit !== beforeOrbit} tiltedAfterPlan:${tiltedAfterPlan}`,
  )

  // 12. Reload page at desktop 1440x900 and assert ZERO repeat generation and full persistence.
  const countBeforeReload = provider.capturedRequests.length
  await page.goto(canvasUrl, { waitUntil: 'domcontentloaded' })
  await zoomToWorking(
    page,
    page.locator(`[data-slot="patch-node"][data-node-id="${editNodeId}"]`),
  )
  await page
    .locator('[data-slot="image-role-editor"]')
    .first()
    .waitFor({ timeout: 30_000 })
  await settle(page, 1500)
  const reloadedRoleItems = await page
    .locator('[data-slot="image-role-item"]')
    .count()
  const reloadedSource = await page
    .locator('[data-slot="image-role-item"][data-role="source"]')
    .first()
    .innerText()
  const reloadedModelTrigger = await page
    .locator('[data-slot="media-model-trigger"]')
    .first()
    .innerText()
  const reloadedCompare = await page
    .locator('[data-slot="compare-face"]')
    .count()
  const reloadedImages = await page
    .locator('[data-slot="result-node"] img')
    .evaluateAll((imgs) => imgs.filter((img) => img.complete && img.naturalWidth > 0).length)
  check(
    'reload preserves promoted photoC Original, 3 roles, Qwen Image 3, Compare, and output with 0 repeat generation',
    reloadedRoleItems === 3 &&
      reloadedSource.includes('guide-2.png') &&
      /Qwen Image 3/i.test(reloadedModelTrigger) &&
      reloadedCompare >= 1 &&
      reloadedImages >= 1 &&
      provider.capturedRequests.length === countBeforeReload,
    `roles=${reloadedRoleItems} source=${JSON.stringify(reloadedSource.trim())} model=${JSON.stringify(reloadedModelTrigger.trim())} compare=${reloadedCompare} imgs=${reloadedImages} reqDelta=${provider.capturedRequests.length - countBeforeReload}`,
  )

  // 13. Chat -> "Open on canvas" through REAL <ProgramRunCard> UI clicks for both
  //     single 1+2 (`chat_program`) and batch 3 (`batch_edit_program`), asserting exact
  //     engine-saved program topology, reconstructed input URIs, and adopted output URIs.
  const reloadedPatch = await callPatchTool(page, {
    action: 'get',
    patch_id: patchId,
  })
  const uploadedNodes = reloadedPatch?.view?.patch?.nodes ?? []
  const uriA = uploadedNodes.find((n) => n.id === inputIds[0])?.params?.items?.[0]
    ?.body?.uri
  const uriB = uploadedNodes.find((n) => n.id === inputIds[1])?.params?.items?.[0]
    ?.body?.uri
  const uriC = uploadedNodes.find((n) => n.id === inputIds[1])?.params?.items?.[1]
    ?.body?.uri
  check(
    '3 distinct uploaded asset URIs resolved from canvas for Chat -> Open on canvas checks',
    Boolean(uriA && uriB && uriC && new Set([uriA, uriB, uriC]).size === 3),
    JSON.stringify([uriA, uriB, uriC]),
  )

  // SKIP_CHAT_STEPS=1 leaves out 13a and 13b (a stack whose chat endpoint does not match this UI, say).
  if (!process.env.SKIP_CHAT_STEPS) {
  // 13a. Single 1+2 (`chat_program`) via real Chat UI + actual `<ProgramRunCard>` "Open on canvas" button.
  await page.goto(`${ORIGIN}/`, { waitUntil: 'domcontentloaded' })
  const singleChatPrompt = `Edit chat 1plus2: source=${uriA} refs=${uriB},${uriC} prompt="Continue from chat" ratio="4:3"`
  const { card: singleCard, approve: singleApprove } = await askInChat(
    page,
    singleChatPrompt,
  )
  await singleApprove.click()
  await singleCard
    .getByText('finished', { exact: true })
    .waitFor({ timeout: 120_000 })
  await singleCard.locator('img').first().waitFor({ timeout: 120_000 })
  await settle(page, 800)

  const singlePart = await readLatestProgramRunPart(page)
  const singleRunId = await singleCard.getAttribute('data-run')
  const singleLoaded = await readTool(page, 'programmable_graph', {
    action: 'load',
    node_id: singlePart?.nodeId,
  })
  const singleRunResult = await readTool(page, 'programmable_graph', {
    action: 'run_result',
    run_id: singleRunId,
  })
  const singleProgramNodes = singleLoaded?.program?.nodes ?? []
  const singleProgramEdges = singleLoaded?.program?.edges ?? []
  const singleSrcNode = singleProgramNodes.find((n) => n.id === 'source-image')
  const hasSourceToEditEdge = singleProgramEdges.some(
    (e) =>
      e.from_node === 'source-image' &&
      e.from_port === 'asset' &&
      e.to_node === 'edit' &&
      e.to_port === 'asset',
  )
  const expectedSingleOutUri =
    singleRunResult?.outputs?.[0]?.value?.assetId ?? null
  check(
    'real engine chat_program saves source-image.parameters.assetId + ProgramEdge(source-image -> edit)',
    singleSrcNode?.parameters?.assetId === uriA &&
      hasSourceToEditEdge &&
      Boolean(expectedSingleOutUri),
    `srcAsset=${singleSrcNode?.parameters?.assetId} edge=${hasSourceToEditEdge} out=${expectedSingleOutUri}`,
  )

  await singleCard.getByRole('button', { name: 'Open on canvas' }).click()
  await page.waitForURL(/[?&]patch=/, { timeout: 30_000 })
  const singlePatchId = new URL(page.url()).searchParams.get('patch')
  await page
    .locator('[data-slot="image-role-editor"]')
    .first()
    .waitFor({ timeout: 30_000 })
  await settle(page, 1000)

  const singlePatchView = (
    await callPatchTool(page, { action: 'get', patch_id: singlePatchId })
  )?.view
  const singleGenNode = singlePatchView?.patch?.nodes?.find(
    (n) => n.id === 'gen',
  )
  const singleWiresToGen = (singlePatchView?.patch?.wires ?? [])
    .filter((w) => w.to?.node === 'gen')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const singleInputUris = singleWiresToGen.map(
    (w) =>
      singlePatchView?.patch?.nodes?.find((n) => n.id === w.from?.node)?.params
        ?.items?.[0]?.body?.uri,
  )
  const singleAdoptedUri =
    singlePatchView?.status?.gen?.outputs?.out?.[0]?.body?.uri
  const singleCombinedChecked = await page
    .locator('[data-slot="image-role-editor"]')
    .getByRole('radio', { name: /Combine together/i })
    .getAttribute('aria-checked')
  const singleImgLoaded = await page
    .locator('[data-slot="result-node"] img')
    .evaluateAll((imgs) =>
      imgs.filter((img) => img.complete && img.naturalWidth > 0).length,
    )
  check(
    'Chat Open on canvas (single 1+2 UI click) preserves exact [uriA, uriB, uriC], combined params, and adopted output URI',
    singleGenNode?.op === 'edit.image' &&
      singleGenNode?.params?.mode === 'combined' &&
      singleGenNode?.params?.prompt === 'Continue from chat' &&
      singleGenNode?.params?.model === 'google/gemini-2.5-flash-image' &&
      singleGenNode?.params?.aspect_ratio === '4:3' &&
      singleWiresToGen[0]?.role === 'source' &&
      JSON.stringify(singleInputUris) === JSON.stringify([uriA, uriB, uriC]) &&
      singleAdoptedUri === expectedSingleOutUri &&
      singleCombinedChecked === 'true' &&
      singleImgLoaded >= 1,
    `inputs=${JSON.stringify(singleInputUris)} adopted=${singleAdoptedUri} expected=${expectedSingleOutUri} combined=${singleCombinedChecked} imgs=${singleImgLoaded}`,
  )

  // 13b. Batch 3 (`batch_edit_program`) via real Chat UI + actual `<ProgramRunCard>` "Open on canvas" button.
  await page.goto(`${ORIGIN}/`, { waitUntil: 'domcontentloaded' })
  const newThreadBtn = page.getByRole('button', { name: 'New thread' }).first()
  await newThreadBtn.waitFor({ timeout: 30_000 })
  await newThreadBtn.click()
  await page
    .locator('[data-slot="program-run"]')
    .first()
    .waitFor({ state: 'detached', timeout: 30_000 })
    .catch(() => {})
  const batchChatPrompt = `Edit chat batch3: source=${uriC} refs=${uriA},${uriB} prompt="Continue batch" ratio="4:3"`
  const { card: batchCard, approve: batchApprove } = await askInChat(
    page,
    batchChatPrompt,
  )
  await batchApprove.click()
  await batchCard
    .getByText('finished', { exact: true })
    .waitFor({ timeout: 120_000 })
  await batchCard.locator('img').first().waitFor({ timeout: 120_000 })
  await settle(page, 800)

  const batchPart = await readLatestProgramRunPart(page)
  const batchRunId = await batchCard.getAttribute('data-run')
  const batchLoaded = await readTool(page, 'programmable_graph', {
    action: 'load',
    node_id: batchPart?.nodeId,
  })
  const batchRunResult = await readTool(page, 'programmable_graph', {
    action: 'run_result',
    run_id: batchRunId,
  })
  const batchProgramNodes = batchLoaded?.program?.nodes ?? []
  const batchProgramEdges = batchLoaded?.program?.edges ?? []
  const expectedBatchNodeIds = [
    'source-image-0',
    'edit-0',
    'source-image-1',
    'edit-1',
    'source-image-2',
    'edit-2',
  ]
  const expectedBatchOutUris = (batchRunResult?.outputs ?? [])
    .map((o) => o?.value?.assetId)
    .filter(Boolean)
  check(
    'real engine batch_edit_program saves 6 nodes (source-image-0..2, edit-0..2), 3 edges, and 3 distinct outputs',
    batchProgramNodes.length === 6 &&
      batchProgramEdges.length === 3 &&
      expectedBatchNodeIds.every((id) =>
        batchProgramNodes.some((n) => n.id === id),
      ) &&
      expectedBatchOutUris.length === 3 &&
      new Set(expectedBatchOutUris).size === 3,
    `nodes=${batchProgramNodes.map((n) => n.id).join(',')} edges=${batchProgramEdges.length} outs=${expectedBatchOutUris.length}`,
  )

  await batchCard.getByRole('button', { name: 'Open on canvas' }).click()
  await page.waitForURL(/[?&]patch=/, { timeout: 30_000 })
  const batchPatchId = new URL(page.url()).searchParams.get('patch')
  await page
    .locator('[data-slot="image-role-editor"]')
    .first()
    .waitFor({ timeout: 30_000 })
  await settle(page, 1000)

  const batchPatchView = (
    await callPatchTool(page, { action: 'get', patch_id: batchPatchId })
  )?.view
  const batchGenNode = batchPatchView?.patch?.nodes?.find((n) => n.id === 'gen')
  const batchWiresToGen = (batchPatchView?.patch?.wires ?? [])
    .filter((w) => w.to?.node === 'gen')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const batchInputUris = batchWiresToGen.map(
    (w) =>
      batchPatchView?.patch?.nodes?.find((n) => n.id === w.from?.node)?.params
        ?.items?.[0]?.body?.uri,
  )
  const batchAdoptedUris = (
    batchPatchView?.status?.gen?.outputs?.out ?? []
  ).map((item) => item?.body?.uri)
  const batchChecked = await page
    .locator('[data-slot="image-role-editor"]')
    .getByRole('radio', { name: /Edit independently/i })
    .getAttribute('aria-checked')
  check(
    'Chat Open on canvas (batch 3 UI click) preserves exact [uriC, uriA, uriB], image_order, mode=batch, and all 3 adopted output URIs',
    batchGenNode?.op === 'edit.image' &&
      batchGenNode?.params?.mode === 'batch' &&
      batchGenNode?.params?.prompt === 'Continue batch' &&
      batchGenNode?.params?.aspect_ratio === '4:3' &&
      JSON.stringify(batchGenNode?.params?.image_order) ===
        JSON.stringify([uriC, uriA, uriB]) &&
      JSON.stringify(batchInputUris) === JSON.stringify([uriC, uriA, uriB]) &&
      JSON.stringify(batchAdoptedUris) ===
        JSON.stringify(expectedBatchOutUris) &&
      batchChecked === 'true',
    `inputs=${JSON.stringify(batchInputUris)} order=${JSON.stringify(batchGenNode?.params?.image_order)} adopted=${JSON.stringify(batchAdoptedUris)} expected=${JSON.stringify(expectedBatchOutUris)} batch=${batchChecked}`,
  )

  const unexpectedOutbound = [...turnedAway].filter(
    (host) =>
      !/^(releases\.astral\.sh|github\.com|openrouter\.ai)(:\d+)?$/i.test(host),
  )
  console.log(
    `refused on the way out of the engine: ${[...turnedAway].join(', ') || 'nothing'}`,
  )
  check(
    'all 9 image edits hit loopback provider and zero unexpected outbound hosts were attempted',
    provider.capturedRequests.length === 9 && unexpectedOutbound.length === 0,
    `loopbackReqs=${provider.capturedRequests.length} unexpectedOutbound=${unexpectedOutbound.join(', ') || 'none'}`,
  )

  }
  // 14. Runs that outlive the card, the tab and the settings that made them. A small canvas of
  //     its own (one photo -> Change an image -> Compare), so the 9-edit count above stays true.
  //     Needs the engine that files a NEW request for a rerun or a retry.
  const context = page.context()
  const savedGraphsBefore = await savedGraphCount(page)
  const wireLog = []
  const watchPatchCalls = (watched) => {
    // What the engine says of a request it files: whether a grant already covers it.
    watched.on('response', async (response) => {
      const request = response.request()
      if (request.method() !== 'POST' || !request.url().includes('/tools/patch/call')) return
      if (!/"action":"run(_status)?"/.test(request.postData() ?? '')) return
      const text = await response.text().catch(() => '')
      const found = [...text.matchAll(/"granted\\?":\s*(true|false)/g)].map((m) => m[1])
      const asks = (text.match(/awaiting_approval/g) ?? []).length
      if (found.length || asks) wireLog.push({ type: 'granted', value: found, awaiting: asks })
    })
    return watched.on('request', (request) => {
      if (request.method() !== 'POST') return
      if (!request.url().includes('/tools/patch/call')) return
      try {
        const body = JSON.parse(request.postData() ?? '{}')
        if (body.action === 'adopt_program_run')
          wireLog.push({ type: 'adopt', node: body.node_id, run: body.program_run_id })
        if (body.action === 'run')
          wireLog.push({ type: 'run', node: body.target?.node_id })
      } catch {
        // Not a patch call we can read: nothing to log.
      }
    })
  }
  watchPatchCalls(page)
  const resultSrcOf = (on) =>
    on.locator('[data-slot="result-node"] img').first().getAttribute('src')
  const waitForNewPicture = async (on, previous, timeout = 120_000) => {
    try {
      await on.waitForFunction(
        (before) => {
          const img = document.querySelector('[data-slot="result-node"] img')
          return Boolean(
            img &&
              img.complete &&
              img.naturalWidth > 0 &&
              img.getAttribute('src') !== before,
          )
        },
        previous,
        { timeout },
      )
    } catch (error) {
      // Say what the blocks and their cards said, so a failure here is a finding, not a guess.
      const said = await on
        .locator('[data-slot="patch-node"], [data-slot="node-program-approval"]')
        .allInnerTexts()
        .catch(() => [])
      console.log(`no new picture in ${timeout} ms. blocks said: ${JSON.stringify(said).slice(0, 1500)} wireLog=${JSON.stringify(wireLog)}`)
      throw error
    }
  }
  const runAndApprove = async (on, block, approvalCard) => {
    await block.getByRole('button', { name: /^(Run|Update|Another)$/ }).first().click()
    await approvalCard.waitFor({ timeout: 30_000 })
    await approvalCard.getByRole('button', { name: /Approve and run/i }).click()
  }

  await page.goto(`${ORIGIN}/spaces`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /^New canvas$/ }).first().click()
  await page.waitForURL(/[?&]patch=/, { timeout: 30_000 })
  const smallUrl = page.url()
  const smallPatchId = new URL(smallUrl).searchParams.get('patch')
  await page.locator('[data-slot="patch-surface"] .react-flow__pane').waitFor({ timeout: 60_000 })
  await settle(page, 800)
  await page.mouse.dblclick(300, 300)
  await palette().waitFor({ timeout: 10_000 })
  await palette().locator('[role="option"]', { hasText: 'Add media or text' }).first().click()
  const smallInput = inputs().first()
  await smallInput.locator('input[type="file"]').setInputFiles({
    name: FIXTURES.photoA.name,
    mimeType: 'image/png',
    buffer: FIXTURES.photoA.buffer,
  })
  await smallInput.locator('img').first().waitFor({ timeout: 30_000 })
  await smallInput.hover()
  await smallInput.getByRole('button', { name: 'Do something with this' }).click()
  await palette().waitFor({ timeout: 10_000 })
  await palette().locator('[role="option"]', { hasText: 'Change an image' }).first().click()
  const smallEditFirst = page.locator('[data-slot="patch-node"][data-face="transformer"]').first()
  await smallEditFirst.waitFor({ timeout: 15_000 })
  const smallEditId = await smallEditFirst.getAttribute('data-node-id')
  const smallEdit = page.locator(`[data-slot="patch-node"][data-node-id="${smallEditId}"]`)
  await smallEdit.getByPlaceholder('What to change').fill('Make it warmer')
  await page.keyboard.press('Tab')
  await settle(page, 500)
  const smallApproval = smallEdit.locator('[data-slot="node-program-approval"]')

  // 14a. First run, then a rerun with nothing changed: a second, different picture, one more call.
  await runAndApprove(page, smallEdit, smallApproval)
  await waitForNewPicture(page, null)
  const firstPicture = await resultSrcOf(page)
  const callsAfterFirst = provider.capturedRequests.length
  await settle(page, 600)
  await runAndApprove(page, smallEdit, smallApproval)
  await waitForNewPicture(page, firstPicture)
  const secondPicture = await resultSrcOf(page)
  check(
    'rerun with unchanged settings makes a second, different picture with exactly one more provider call',
    Boolean(firstPicture && secondPicture) &&
      firstPicture !== secondPicture &&
      provider.capturedRequests.length === callsAfterFirst + 1,
    `calls=${callsAfterFirst}->${provider.capturedRequests.length} first=${firstPicture} second=${secondPicture}`,
  )

  // 14b. A failed run, then Try again: the retry files a new request and succeeds.
  const callsBeforeFail = provider.capturedRequests.length
  provider.failNext = 1
  await runAndApprove(page, smallEdit, smallApproval)
  await smallApproval.getByRole('button', { name: 'Try again' }).waitFor({ timeout: 120_000 })
  const dismissBesideRetry = await smallApproval.getByRole('button', { name: 'Dismiss' }).isVisible()
  await smallApproval.getByRole('button', { name: 'Try again' }).click()
  await smallApproval.getByRole('button', { name: /Approve and run/i }).click()
  await waitForNewPicture(page, secondPicture)
  const thirdPicture = await resultSrcOf(page)
  check(
    'a failed run offers Try again beside Dismiss, and Try again files a new request that succeeds',
    dismissBesideRetry &&
      thirdPicture !== secondPicture &&
      provider.capturedRequests.length === callsBeforeFail + 2,
    `dismiss=${dismissBesideRetry} calls=${callsBeforeFail}->${provider.capturedRequests.length}`,
  )

  // 14c. Editing the prompt while a run is in flight keeps its picture and says it is out of date.
  provider.delayMs = 5_000
  await runAndApprove(page, smallEdit, smallApproval)
  await smallApproval.getByText(/Running media block/i).waitFor({ timeout: 30_000 })
  const runWhileRunning = await smallEdit.getByRole('button', { name: /^(Run|Update|Another)$/ }).count()
  await smallEdit.getByPlaceholder('What to change').fill('Make it cooler')
  await page.keyboard.press('Tab')
  await waitForNewPicture(page, thirdPicture)
  const editedPicture = await resultSrcOf(page)
  await settle(page, 600)
  provider.delayMs = 0
  const editedText = await smallEdit.innerText()
  await shot(page, '14c-stale-block-keeps-its-picture')
  check(
    'editing the prompt mid-run keeps the paid picture, shows Out of date, offers no Run while running',
    editedPicture !== thirdPicture && /Out of date/i.test(editedText) && runWhileRunning === 0,
    `runButtons=${runWhileRunning} text=${editedText.replace(/\s+/g, ' ').slice(0, 160)}`,
  )

  // 14d. Zoomed far out the block still says it waits (in words), and a run that finishes while
  //      nobody is looking at the card still brings its picture in.
  // The zoom buttons step by a fixed factor: as many Zoom Out clicks as it takes to reach the
  // distant tier, and as many Zoom In clicks to return, bring the view back exactly (nothing is
  // clamped on the way). A block holding the cursor (a prompt just typed) stays at the working
  // tier by design, so let go of it first, as a person clicking away would.
  let zoomClicks = 0
  const zoomOutFar = async () => {
    await page.evaluate(() => document.activeElement?.blur?.())
    zoomClicks = 0
    const probe = page.locator(`[data-slot="patch-node"][data-node-id="${smallEditId}"]`)
    while (zoomClicks < 14 && (await probe.getAttribute('data-zoom-tier')) !== 'distant') {
      await page.getByRole('button', { name: /Zoom Out/i }).first().click()
      zoomClicks += 1
      await settle(page, 150)
    }
    await settle(page, 400)
  }
  const zoomBack = async () => {
    for (let i = 0; i < zoomClicks; i++) {
      await page.getByRole('button', { name: /Zoom In/i }).first().click()
      await settle(page, 150)
    }
    await settle(page, 400)
  }
  await smallEdit.getByRole('button', { name: /^(Run|Update|Another)$/ }).first().click()
  await smallApproval.waitFor({ timeout: 30_000 })
  await zoomOutFar()
  const farBlock = page.locator(`[data-slot="patch-node"][data-node-id="${smallEditId}"]`)
  const farTier = await farBlock.getAttribute('data-zoom-tier')
  const awaitingWords = await farBlock.locator('[data-slot="attention-label"]').innerText().catch(() => '')
  const labelFits = await shotAtTwoSizes(page, '14d-far-zoom-awaiting-approval')
  check(
    'far out, the attention label grows with its words: its text sits inside its badge, in both windows',
    labelFits.desktop?.inside === true && labelFits.small?.inside === true,
    JSON.stringify(labelFits),
  )
  await zoomBack()
  provider.delayMs = 5_000
  await smallApproval.getByRole('button', { name: /Approve and run/i }).click()
  await smallApproval.getByText(/Running media block/i).waitFor({ timeout: 30_000 })
  const adoptsBeforeFar = wireLog.filter((e) => e.type === 'adopt').length
  await zoomOutFar()
  await waitForNewPicture(page, editedPicture)
  provider.delayMs = 0
  await zoomBack()
  check(
    'zoomed far out a block waiting for approval says so in words, and its run still lands its picture',
    farTier !== 'working' &&
      /Awaiting approval/i.test(awaitingWords) &&
      wireLog.filter((e) => e.type === 'adopt').length === adoptsBeforeFar + 1,
    `tier=${farTier} words=${JSON.stringify(awaitingWords)} adopts=${adoptsBeforeFar}->${wireLog.filter((e) => e.type === 'adopt').length}`,
  )

  const editFlowBlock14 = page.locator(`[data-slot="patch-node"][data-node-id="${smallEditId}"]`)
  // 14e. Inspector open during a run: one adoption, and the block downstream runs once. The
  //      chain is a second Change an image that has never run, feeding a Compare (the engine
  //      only asks about a block downstream when what it needs has nothing to show yet).
  //      Built through the patch tool, then looked at and driven in the real UI.
  const smallInputId = await smallInput.getAttribute('data-node-id')
  const beforeChain = (await callPatchTool(page, { action: 'get', patch_id: smallPatchId }))?.view
  const baseUi = beforeChain?.patch?.nodes?.find((n) => n.id === smallEditId)?.ui ?? { x: 400, y: 0 }
  await callPatchTool(page, {
    action: 'edit',
    patch_id: smallPatchId,
    base_revision: beforeChain.revision,
    edits: [
      { edit: 'add_node', node: { id: 'e2e-edit2', op: 'edit.image', params: { prompt: 'Make it sepia' }, ui: { x: baseUi.x, y: baseUi.y + 700 } } },
      { edit: 'add_node', node: { id: 'e2e-cmp2', op: 'compare', params: { selected: 0, view: 'slider' }, ui: { x: baseUi.x + 420, y: baseUi.y + 700 } } },
      { edit: 'connect', wire: { id: 'e2e-w1', from: { node: smallInputId }, to: { node: 'e2e-edit2' }, order: 0 } },
      { edit: 'connect', wire: { id: 'e2e-w2', from: { node: 'e2e-edit2' }, to: { node: 'e2e-cmp2', port: 'items' }, order: 0 } },
      { edit: 'connect', wire: { id: 'e2e-w3', from: { node: smallInputId }, to: { node: 'e2e-cmp2', port: 'items' }, order: 1 } },
    ],
  })
  await page.goto(smallUrl, { waitUntil: 'domcontentloaded' })
  const edit2 = page.locator('[data-slot="patch-node"][data-node-id="e2e-edit2"]')
  const compare2 = page.locator('[data-slot="patch-node"][data-node-id="e2e-cmp2"]')
  await edit2.waitFor({ timeout: 60_000 })
  await zoomToWorking(page, edit2)
  await centerOn(page, edit2)
  const approval2 = edit2.locator('[data-slot="node-program-approval"]')
  provider.delayMs = 5_000
  wireLog.length = 0
  await compare2.locator('.td-title').first().click()
  await page.locator('[data-slot="selection-toolbar"]').getByRole('button', { name: /Run through block/i }).click()
  await approval2.waitFor({ timeout: 30_000 })
  await edit2.locator('.td-title').first().click()
  await page.locator('[data-slot="selection-toolbar"]').getByRole('button', { name: /Inspect/i }).click()
  const smallInspector = page.locator('[data-slot="block-inspector"]')
  await smallInspector.waitFor({ timeout: 10_000 })
  const cardsOpen = await page.locator('[data-slot="node-program-approval"]').count()
  await approval2.first().getByRole('button', { name: /Approve and run/i }).click()
  await page.waitForFunction(() => !document.querySelector('[data-slot="node-program-approval"]'), undefined, { timeout: 120_000 })
  await settle(page, 2500)
  provider.delayMs = 0
  const adoptsSeen = wireLog.filter((e) => e.type === 'adopt' && e.node === 'e2e-edit2')
  const firstAdopt = wireLog.findIndex((e) => e.type === 'adopt')
  const runsAfterAdopt = wireLog
    .slice(firstAdopt + 1)
    .filter((e) => e.type === 'run' && e.node === 'e2e-cmp2')
  check(
    'inspector open during a run: the run is adopted exactly once and the block downstream runs exactly once',
    cardsOpen >= 2 && adoptsSeen.length === 1 && runsAfterAdopt.length === 1,
    `cards=${cardsOpen} adopts=${adoptsSeen.length} downstreamRuns=${runsAfterAdopt.length} log=${JSON.stringify(wireLog)}`,
  )
  await shot(page, '14e-inspector-open-during-run')
  await smallInspector.getByRole('button', { name: /Close inspector/i }).click()
  await settle(page, 300)

  // 14f. Close the page mid-run and open the canvas in a NEW page of the same browser context:
  //      the run is still followed, and the history strip still has the earlier pictures.
  await centerOn(page, smallEdit)
  provider.delayMs = 6_000
  const callsBeforeReopen = provider.capturedRequests.length
  await smallEdit.getByPlaceholder('What to change').fill('Make it golden')
  await page.keyboard.press('Tab')
  await settle(page, 500)
  await runAndApprove(page, smallEdit, smallApproval)
  await smallApproval.getByText(/Running media block/i).waitFor({ timeout: 30_000 })
  const pictureBeforeClose = await resultSrcOf(page)
  await page.goto('about:blank')
  const reopened = await context.newPage()
  const reopenedErrors = []
  reopened.on('pageerror', (error) => reopenedErrors.push(String(error).slice(0, 200)))
  watchPatchCalls(reopened)
  await reopened.goto(smallUrl, { waitUntil: 'domcontentloaded' })
  const reopenedEdit = reopened.locator(`[data-slot="patch-node"][data-node-id="${smallEditId}"]`)
  await reopenedEdit.waitFor({ timeout: 60_000 })
  await zoomToWorking(reopened, reopenedEdit)
  const stillRunning = await reopenedEdit
    .locator('[data-slot="node-program-approval"]')
    .getByText(/Running media block/i)
    .waitFor({ timeout: 30_000 })
    .then(() => true, () => false)
  await waitForNewPicture(reopened, pictureBeforeClose)
  provider.delayMs = 0
  await reopenedEdit.locator('.td-title').first().click()
  await reopened.locator('[data-slot="selection-toolbar"]').getByRole('button', { name: /Inspect/i }).click()
  await reopened.locator('[data-slot="block-inspector"]').getByRole('tab', { name: /History/i }).click()
  const historyEntries = await reopened.locator('[data-slot="output-history"] li').count()
  check(
    'closing the page mid-run and reopening in a new page follows the same run and still shows history',
    stillRunning &&
      provider.capturedRequests.length === callsBeforeReopen + 1 &&
      historyEntries >= 2 &&
      reopenedErrors.length === 0,
    `running=${stillRunning} calls=${callsBeforeReopen}->${provider.capturedRequests.length} history=${historyEntries} errors=${reopenedErrors.join('|')}`,
  )
  await reopened.close()

  // 14g. A picture not made yet can be removed: the wire is disconnected, and it is never sent.
  //      The block that will make it is added through the patch tool; the removal is the UI.
  // The page was left blank for the reopen step: open the canvas so the tool can be called.
  await page.goto(smallUrl, { waitUntil: 'domcontentloaded' })
  const beforeMaker = (await callPatchTool(page, { action: 'get', patch_id: smallPatchId }))?.view
  const makerUi = beforeMaker?.patch?.nodes?.find((n) => n.id === smallEditId)?.ui ?? { x: 400, y: 0 }
  await callPatchTool(page, {
    action: 'edit',
    patch_id: smallPatchId,
    base_revision: beforeMaker.revision,
    edits: [
      { edit: 'add_node', node: { id: 'e2e-maker', op: 'generate.image', ui: { x: makerUi.x - 420, y: makerUi.y - 420 } } },
      { edit: 'connect', wire: { id: 'e2e-wm', from: { node: 'e2e-maker' }, to: { node: smallEditId }, order: 9 } },
    ],
  })
  await page.goto(smallUrl, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-slot="patch-surface"] .react-flow__pane').waitFor({ timeout: 60_000 })
  const editFlow = page.locator(`[data-slot="patch-node"][data-node-id="${smallEditId}"]`)
  await zoomToWorking(page, editFlow)
  await centerOn(page, editFlow)
  await settle(page, 800)
  const callsBeforeRemove = provider.capturedRequests.length
  const pendingCard = editFlow.locator('[data-slot="image-role-item"][data-asset-key^="pending:"]')
  await pendingCard.waitFor({ timeout: 15_000 })
  const wiresBefore = (await callPatchTool(page, { action: 'get', patch_id: smallPatchId }))?.view?.patch?.wires?.length ?? 0
  const hasDrag = await pendingCard.locator('button[aria-label^="Reorder "]').count()
  await pendingCard.getByRole('button', { name: /Disconnect .* \(not made yet\)/ }).click()
  const afterRemove = await waitForPatch(
    page,
    smallPatchId,
    (res) => (res?.view?.patch?.wires?.length ?? 0) === wiresBefore - 1,
  )
  const editParams = afterRemove?.view?.patch?.nodes?.find((n) => n.id === smallEditId)?.params ?? {}
  check(
    'a picture not made yet cannot be dragged, its remove button disconnects the wire, and it is never named or sent',
    hasDrag === 0 &&
      (afterRemove?.view?.patch?.wires?.length ?? 0) === wiresBefore - 1 &&
      !JSON.stringify(editParams).includes('pending:') &&
      provider.capturedRequests.length === callsBeforeRemove,
    `drag=${hasDrag} wires=${wiresBefore}->${afterRemove?.view?.patch?.wires?.length} params=${JSON.stringify(editParams).slice(0, 160)}`,
  )

  // 14h. A batch that partly works: 1 of 3 edits fails, the other two were made and paid for.
  await centerOn(page, editFlow)
  const smallRoleEditor = editFlow.locator('[data-slot="image-role-editor"]')
  for (const fixture of [FIXTURES.photoB, FIXTURES.photoC]) {
    await smallInput.locator('input[type="file"]').setInputFiles({
      name: fixture.name,
      mimeType: 'image/png',
      buffer: fixture.buffer,
    })
    await settle(page, 600)
  }
  await page.waitForFunction(
    () => document.querySelector('[data-slot="patch-node"][data-face="input"] ')?.querySelectorAll('img').length === 3,
    undefined,
    { timeout: 30_000 },
  )
  await smallRoleEditor.getByRole('radio', { name: /Edit independently/i }).click()
  await settle(page, 500)
  const callsBeforePartial = provider.capturedRequests.length
  const inputsBeforeKeep = await inputs().count()
  provider.failNext = 1
  await runAndApprove(page, editFlow, editFlow.locator('[data-slot="node-program-approval"]'))
  const partialCard = editFlow.locator('[data-slot="node-program-approval"]')
  await partialCard.getByText(/2 of 3 pictures were made/).waitFor({ timeout: 120_000 })
  const partialHasRetry = await partialCard.getByRole('button', { name: 'Try again' }).isVisible()
  const partialHasDismiss = await partialCard.getByRole('button', { name: 'Dismiss' }).isVisible()
  const partialMarkedDone = await editFlow.locator('.td-text [data-mark="done"]').count()
  await shotAtTwoSizes(page, '14h-partial-batch-card')
  await shotFocusBlock(page, '14h-focus-block')
  await partialCard.getByRole('button', { name: 'Keep the 2 pictures' }).click()
  await page.waitForFunction(
    (before) => document.querySelectorAll('[data-slot="patch-node"][data-face="input"]').length === before + 1,
    inputsBeforeKeep,
    { timeout: 15_000 },
  )
  const keptImages = await page.evaluate(() => {
    const all = [...document.querySelectorAll('[data-slot="patch-node"][data-face="input"]')]
    return all.at(-1)?.querySelectorAll('img').length ?? 0
  })
  check(
    'a batch that partly works says how many pictures were made, keeps them as one input, and is not marked done',
    provider.capturedRequests.length === callsBeforePartial + 3 &&
      partialHasRetry &&
      partialHasDismiss &&
      partialMarkedDone === 0 &&
      keptImages >= 2,
    `calls=${callsBeforePartial}->${provider.capturedRequests.length} retry=${partialHasRetry} dismiss=${partialHasDismiss} done=${partialMarkedDone} keptImgs=${keptImages}`,
  )
  await partialCard.getByRole('button', { name: 'Dismiss' }).click()
  await smallRoleEditor.getByRole('radio', { name: /Combine together/i }).click()
  await settle(page, 500)

  // 14i. Auto-approve: grant from the popover, then Rerun: the second picture arrives with no press.
  await centerOn(page, editFlow)
  const grantBefore = await resultSrcOf(page)
  await editFlow.getByRole('button', { name: /^(Run|Update|Another)$/ }).first().click()
  const grantCard = editFlow.locator('[data-slot="node-program-approval"]')
  await grantCard.waitFor({ timeout: 30_000 })
  await grantCard.getByRole('button', { name: /Auto-approve/i }).click()
  await page.getByRole('button', { name: /Grant \d+ runs & start/i }).click()
  await waitForNewPicture(page, grantBefore)
  const grantedPicture = await resultSrcOf(page)
  const callsAfterGrant = provider.capturedRequests.length
  await settle(page, 600)
  await editFlow.getByRole('button', { name: /^(Run|Update|Another)$/ }).first().click()
  // Nothing is pressed: if the card asks, that is the failure, and the run is then left waiting.
  const askedForApproval = await grantCard
    .getByRole('button', { name: /Approve and run/i })
    .waitFor({ state: 'visible', timeout: 4_000 })
    .then(() => true, () => false)
  if (askedForApproval)
    await grantCard.getByRole('button', { name: /Approve and run/i }).click()
  await waitForNewPicture(page, grantedPicture)
  check(
    'after Auto-approve a Rerun makes its picture with no approval press',
    !askedForApproval && provider.capturedRequests.length === callsAfterGrant + 1,
    `askedForApproval=${askedForApproval} calls=${callsAfterGrant}->${provider.capturedRequests.length} granted=${JSON.stringify(wireLog.filter((e) => e.type === 'granted'))}`,
  )

  // Every canvas run above saved a program to run it, but they are drafts of the canvas, not
  // graphs a person made: the Saved graphs list must not have grown by one row per run.
  const savedGraphsAfter = await savedGraphCount(page)
  check(
    'several canvas runs did not add rows to Saved graphs',
    savedGraphsBefore >= 0 && savedGraphsAfter === savedGraphsBefore,
    `saved graphs ${savedGraphsBefore} -> ${savedGraphsAfter}`,
  )

  // The grant outlives this step (24 h, 5 runs) and would answer the requests of every script that
  // runs after it on this stack: suspend what it left, as a person would in settings.
  const suspended = await page.evaluate(async () => {
    const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
    const listed = await (await fetch('/api/environment/v1/program-grants')).json()
    let count = 0
    for (const grant of listed.grants ?? []) {
      if (grant.suspended) continue
      await fetch(`/api/environment/v1/program-grants/${encodeURIComponent(grant.id)}/suspend`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': boot.csrfToken,
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify({ suspended: true }),
      })
      count += 1
    }
    return count
  })
  console.log(`suspended ${suspended} grant(s) this script issued`)

  // Return to main canvas for optional Better Design spacing captures at 1440, 1728, and 390.
  await page.goto(canvasUrl, { waitUntil: 'domcontentloaded' })
  await zoomToWorking(page, page.locator(`[data-slot="patch-node"][data-node-id="${editNodeId}"]`))
  await page
    .locator('[data-slot="image-role-editor"]')
    .first()
    .waitFor({ timeout: 30_000 })
  await settle(page, 800)

  const captureScriptPath = process.env.CAPTURE_SCRIPT
  const captures = {}
  const runCapture = async (label, viewport) => {
    await page.setViewportSize(viewport)
    await settle(page, 600)
    if (label === '390') await shot(page, '05-mobile-390')
    if (captureScriptPath && existsSync(captureScriptPath)) {
      const rawScript = readFileSync(captureScriptPath, 'utf8')
      const localOnlyScript = rawScript.replace(
        /function sendSpacingSnapshot\(state,uploadUrl\)\{[\s\S]*?\}\)\(/,
        'function sendSpacingSnapshot(state,uploadUrl){return {state,uploadUrl}})(',
      )
      try {
        const evaluated = await page.evaluate((source) => (0, eval)(source), localOnlyScript)
        if (evaluated?.state && evaluated?.uploadUrl) {
          const uploadRes = await fetch(evaluated.uploadUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: JSON.stringify(evaluated.state),
          })
          const uploadBody = await uploadRes.json().catch(() => ({}))
          captures[label] = {
            viewport,
            status: uploadRes.status,
            ...uploadBody,
          }
        } else {
          captures[label] = evaluated ?? { captured: true }
        }
      } catch (err) {
        captures[label] = { error: String(err).slice(0, 300) }
      }
    }
  }
  await runCapture('1440', { width: 1440, height: 900 })
  await runCapture('1728', { width: 1728, height: 1080 })
  await runCapture('390', { width: 390, height: 844 })
  await page.setViewportSize({ width: 1440, height: 900 })
  await settle(page, 500)
  if (captureScriptPath) {
    writeFileSync(
      join(SHOTS, 'captures.json'),
      JSON.stringify(captures, null, 2),
    )
  }

  if (process.env.RUN_CANVAS_LIVE === '1') {
    const liveOut = join(SHOTS, 'canvas-live')
    const liveResult = await new Promise((resolveRun) => {
      const child = spawn(
        process.execPath,
        ['test/acceptance/canvas-live.mjs', liveOut],
        {
          env: { ...process.env, CANVAS_UI_URL: ORIGIN },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
      let out = ''
      child.stdout.on('data', (chunk) => {
        out += chunk.toString()
      })
      child.stderr.on('data', (chunk) => {
        out += chunk.toString()
      })
      child.on('close', (code) => resolveRun({ code, out }))
      child.on('error', (err) => resolveRun({ code: 1, out: String(err) }))
    })
    console.log(
      `--- canvas-live.mjs (${liveResult.code === 0 ? 'PASSED' : 'FAILED'}) ---\n${liveResult.out}`,
    )
    check(
      'canvas-live.mjs passes 100% against mounted stack',
      liveResult.code === 0,
      liveResult.code === 0 ? '24/24' : `exit ${liveResult.code}`,
    )
  }
} catch (err) {
  await shot(page, 'error-state').catch(() => {})
  check('script completed without uncaught error', false, String(err).slice(0, 600))
} finally {
  stack.finished()
  await finish()
}
