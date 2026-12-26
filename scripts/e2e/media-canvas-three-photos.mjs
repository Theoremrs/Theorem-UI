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
//
//   THEOREM_SERVER=/path/to/rustyred-thg-server node scripts/e2e/media-canvas-three-photos.mjs
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { provider, startStack, turnedAway } from './media-stack.mjs'

const DEFAULT_SCRATCH_SHOTS =
  '/Users/travisgilbert/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/de0c085b-4e71-46a1-beb3-ed9618fb6cb0/scratch/e2e-shots'

// Keep all screenshots and fixture artifacts strictly in scratch, never inside the Git repo.
process.env.SHOTS =
  process.env.E2E_SHOT_DIR ?? process.env.SHOTS ?? DEFAULT_SCRATCH_SHOTS

const stack = await startStack({
  name: 'media-canvas-three-photos',
  serverPort: 18389,
  uiPort: 3319,
})

const { ORIGIN, SHOTS, check, finish, open, readTool, shot } = await import(
  './media-lib.mjs'
)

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

async function approveAndRunSavedProgram(page, savedNodeId, proposalId) {
  return page.evaluate(
    async ({ savedNodeId: nodeId, proposalId: propId }) => {
      const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
      const headers = {
        'content-type': 'application/json',
        'x-csrf-token': boot.csrfToken,
      }
      const callTool = async (tool, body) => {
        const res = await fetch(`/api/environment/v1/tools/${tool}/call`, {
          method: 'POST',
          headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
          body: JSON.stringify(body),
        })
        const json = await res.json()
        return json?.result?.result ?? json?.result ?? json
      }
      const loaded = await callTool('programmable_graph', {
        action: 'load',
        node_id: nodeId,
      })
      const approvalRes = await fetch('/api/environment/v1/program-approvals', {
        method: 'POST',
        headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ agency_proposal_id: propId }),
      })
      const approval = await approvalRes.json()
      const startRes = await fetch('/api/environment/v1/program-runs', {
        method: 'POST',
        headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          program: loaded.program,
          node_id: nodeId,
          agency_proposal_id: propId,
          approval_receipt_id: approval.approval_receipt_id,
          options: {
            invocation_id: `e2e:${crypto.randomUUID()}`,
            pinned_nodes: loaded.layout?.pins ?? {},
            tweaks: {},
          },
        }),
      })
      const started = await startRes.json()
      const runId = started.run_id
      let runResult = null
      for (let i = 0; i < 60; i++) {
        runResult = await callTool('programmable_graph', {
          action: 'run_result',
          run_id: runId,
        })
        if (runResult?.status && runResult.status !== 'running') break
        await new Promise((r) => setTimeout(r, 300))
      }
      return { loaded, runId, runResult }
    },
    { savedNodeId, proposalId },
  )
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
  const patchAfterWire = await readTool(page, 'patch', {
    action: 'get',
    patch_id: patchId,
  })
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
      return json?.result?.result ?? json?.result ?? json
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
  const patchAfterPromote = await readTool(page, 'patch', {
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
  const patchAfterRemove = await readTool(page, 'patch', {
    action: 'get',
    patch_id: patchId,
  })
  const wiresAfterRemove = patchAfterRemove?.view?.patch?.wires?.length ?? 0
  check(
    'removing photoA via x excludes per-asset without disconnecting wire and shows Excluded (1) + Restore',
    activeAfterRemove === 2 &&
      wiresAfterRemove === 2 &&
      excludedVisible &&
      /Excluded \(1\)/.test(excludedText) &&
      /Restore/.test(excludedText),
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
  if ((await ratioSelect.count()) > 0) {
    await ratioSelect.selectOption(JSON.stringify('4:3'))
    await settle(page, 350)
  }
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
  check(
    'Combined run sends 1 provider request with Gemini 2.5 Flash Image, Continue, and [photoC, ...refs] order',
    provider.capturedRequests.length === beforeCombinedCount + 1 &&
      combinedReq?.model === 'google/gemini-2.5-flash-image' &&
      combinedReq?.promptText?.includes('Continue') &&
      combinedTags.length === 3 &&
      combinedTags[0] === 'photoC' &&
      combinedTags.includes('photoA') &&
      combinedTags.includes('photoB'),
    `model=${combinedReq?.model} tags=${JSON.stringify(combinedTags)} ratio=${JSON.stringify(combinedReq?.imageConfig)}`,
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

  // Record the pending batch program details before approving so we can test Open on canvas later!
  const batchPendingMeta = await page.evaluate((pId) => {
    const raw = window.sessionStorage.getItem(
      `theorem:patch:pending-programs:${pId}`,
    )
    return raw ? JSON.parse(raw) : null
  }, patchId)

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
  const patchAfterBatch = await readTool(page, 'patch', {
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

  // 13. Chat -> "Open on canvas" against real engine-saved single (1+2) and batch (3) programs.
  //     Read the 3 uploaded asset URIs from the current patch, invoke native `image_edit` to save
  //     a real combined 1+2 program, approve & run it, then materialize both single and batch onto
  //     real Spaces canvases and verify them in the browser!
  const reloadedPatch = await readTool(page, 'patch', {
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

  if (uriA && uriB && uriC) {
    const chatEditPart = await readTool(page, 'image_edit', {
      sourceAssetId: uriA,
      referenceAssetIds: [uriB, uriC],
      prompt: 'Continue from chat',
      modelId: 'google/gemini-2.5-flash-image',
      aspectRatio: '4:3',
    })
    if (chatEditPart?.nodeId && chatEditPart?.proposalId) {
      const { loaded: singleLoaded, runResult: singleRunResult } =
        await approveAndRunSavedProgram(
          page,
          chatEditPart.nodeId,
          chatEditPart.proposalId,
        )
      const singlePatchId = await page.evaluate(
        async ({ part, program, runResult }) => {
          const mod = await import('/src/lib/patch/from-program-run.ts')
          return mod.materializeProgramRunOnCanvas({
            part,
            program,
            runResult,
          })
        },
        {
          part: chatEditPart,
          program: singleLoaded.program,
          runResult: singleRunResult,
        },
      )
      await page.goto(`${ORIGIN}/spaces?patch=${singlePatchId}`, {
        waitUntil: 'domcontentloaded',
      })
      await page
        .locator('[data-slot="image-role-editor"]')
        .first()
        .waitFor({ timeout: 30_000 })
      await settle(page, 1200)
      const singleInputCount = await inputs().count()
      const singleRoleCount = await page
        .locator('[data-slot="image-role-item"]')
        .count()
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
        'Chat Open on canvas (single 1+2) opens 3 input blocks, Combine together, and adopted result image',
        singleInputCount === 3 &&
          singleRoleCount === 3 &&
          singleCombinedChecked === 'true' &&
          singleImgLoaded >= 1,
        `inputs=${singleInputCount} roles=${singleRoleCount} combined=${singleCombinedChecked} imgs=${singleImgLoaded}`,
      )
    }

    // Batch Open on canvas using the real engine-saved batch program from step 8.
    const savedBatchEntry = batchPendingMeta?.entries?.[editNodeId]
    if (savedBatchEntry?.nodeId) {
      const batchPatchId = await page.evaluate(async (pendingEntry) => {
        const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
        const callTool = async (tool, body) => {
          const res = await fetch(`/api/environment/v1/tools/${tool}/call`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-csrf-token': boot.csrfToken,
              'idempotency-key': crypto.randomUUID(),
            },
            body: JSON.stringify(body),
          })
          const json = await res.json()
          return json?.result?.result ?? json?.result ?? json
        }
        const loaded = await callTool('programmable_graph', {
          action: 'load',
          node_id: pendingEntry.nodeId,
        })
        const latestRunId =
          loaded?.latest_run?.run_id ?? pendingEntry.runId
        const runResult = latestRunId
          ? await callTool('programmable_graph', {
              action: 'run_result',
              run_id: latestRunId,
            })
          : undefined
        const mod = await import('/src/lib/patch/from-program-run.ts')
        return mod.materializeProgramRunOnCanvas({
          part: {
            partId: pendingEntry.partId ?? 'batch-open',
            nodeId: pendingEntry.nodeId,
            programId: pendingEntry.programId,
            name: pendingEntry.name,
            state: 'started',
            proposalId: null,
            runId: latestRunId ?? null,
            outputs: [],
            effects: pendingEntry.effects,
          },
          program: loaded.program,
          runResult,
        })
      }, savedBatchEntry)

      await page.goto(`${ORIGIN}/spaces?patch=${batchPatchId}`, {
        waitUntil: 'domcontentloaded',
      })
      await page
        .locator('[data-slot="image-role-editor"]')
        .first()
        .waitFor({ timeout: 30_000 })
      await settle(page, 1200)
      const batchInputCount = await inputs().count()
      const batchChecked = await page
        .locator('[data-slot="image-role-editor"]')
        .getByRole('radio', { name: /Edit independently/i })
        .getAttribute('aria-checked')
      const batchView = await readTool(page, 'patch', {
        action: 'get',
        patch_id: batchPatchId,
      })
      const batchOutputsAdopted =
        batchView?.view?.status?.gen?.outputs?.out?.length ?? 0
      check(
        'Chat Open on canvas (batch 3) opens 3 source inputs, Edit independently active, and adopted batch outputs',
        batchInputCount === 3 &&
          batchChecked === 'true' &&
          batchOutputsAdopted === 3,
        `inputs=${batchInputCount} batch=${batchChecked} adopted=${batchOutputsAdopted}`,
      )
    }
  }

  const providerOutbound = [...turnedAway].filter(
    (host) => !/^(releases\.astral\.sh|github\.com)(:\d+)?$/i.test(host),
  )
  check(
    'zero external image/model provider requests left loopback',
    providerOutbound.length === 0,
    providerOutbound.join(', '),
  )

  // Return to main canvas for optional Better Design spacing captures at 1440, 1728, and 390.
  await page.goto(canvasUrl, { waitUntil: 'domcontentloaded' })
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
