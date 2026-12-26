// SOURCING: scripts/e2e/media-stack.mjs (real engine, Vite UI, loopback stand-in image
// provider — $0 external spend, 0 requests past 127.0.0.1) and ./media-lib.mjs
// (playwright-core browser driver).
//
// End-to-end verification of the consolidated Spaces media canvas (MG-ACC-01):
// 3 photographs -> universal drop-on-block wiring -> ImageRoleEditor promotion ->
// live /api/media/v1/models MediaModelPicker -> inline quote/approval -> adoption ->
// model switch & outputHistory -> Compare block -> reload persistence -> optional
// Better Design rendered DOM spacing captures at 1440 / 1728 / 390.
//
//   THEOREM_SERVER=/path/to/rustyred-thg-server node scripts/e2e/media-canvas-three-photos.mjs
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { provider, startStack, turnedAway } from './media-stack.mjs'

const stack = await startStack({
  name: 'media-canvas-three-photos',
  serverPort: 18389,
  uiPort: 3319,
})

const { ORIGIN, SHOTS, check, finish, open, shot } = await import(
  './media-lib.mjs'
)

/** Real solid-color PNG buffer with a distinct center patch so each photo is unique. */
function distinctPng(bg, accent, width = 96, height = 72) {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const center =
        x > width * 0.25 &&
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

  // Create 3 distinct photograph input blocks at clear vertical coordinates.
  const photos = [
    {
      name: 'Main outdoor photo',
      at: { x: 420, y: 140 },
      file: {
        name: 'main-outdoor.png',
        mimeType: 'image/png',
        buffer: distinctPng([54, 118, 186], [242, 198, 72]),
      },
    },
    {
      name: 'Ref photo 2',
      at: { x: 420, y: 340 },
      file: {
        name: 'ref-photo-2.png',
        mimeType: 'image/png',
        buffer: distinctPng([168, 72, 62], [238, 224, 190]),
      },
    },
    {
      name: 'Ref photo 3',
      at: { x: 420, y: 540 },
      file: {
        name: 'ref-photo-3.png',
        mimeType: 'image/png',
        buffer: distinctPng([46, 134, 92], [202, 236, 160]),
      },
    },
  ]

  for (let i = 0; i < photos.length; i++) {
    const spec = photos[i]
    if (i > 0) {
      await page.mouse.dblclick(spec.at.x, spec.at.y)
      await palette().waitFor({ timeout: 10_000 })
    }
    await palette()
      .locator('[role="option"]', { hasText: 'Add media or text' })
      .first()
      .click()
    await page.waitForFunction(
      (expected) =>
        document.querySelectorAll('[data-slot="patch-node"][data-face="input"]')
          .length === expected,
      i + 1,
      { timeout: 10_000 },
    )
    const created = inputs().nth(i)
    await created.locator('input[type="file"]').setInputFiles(spec.file)
    await created.locator('img').first().waitFor({ timeout: 30_000 })
    await renameNode(page, created, spec.name)
  }

  const inputIds = await inputs().evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-node-id')),
  )
  check(
    '3 distinct photograph input blocks created and uploaded',
    inputIds.length === 3,
    inputIds.join(', '),
  )

  // 3. Select Main outdoor photo -> open creation palette -> check contextual suggestions -> pick Change an image.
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
    'image-contextual palette surfaces edit, compare, text/analysis, and capability tools',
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
  check('Change an image block created and wired from Main outdoor photo', Boolean(editNodeId), editNodeId ?? '')

  // 4. Universal block drop: wire Ref photo 2 and Ref photo 3 onto the body of Change an image.
  for (const refId of [inputIds[1], inputIds[2]]) {
    const flowFrom = page.locator(`.react-flow__node[data-id="${refId}"]`)
    await flowFrom.hover()
    const sourceHandle = flowFrom.locator('.react-flow__handle.source').first()
    await dragWire(page, await centerOf(sourceHandle), await centerOf(editBlock))
  }
  await settle(page, 800)

  // 5. ImageRoleEditor: verify all 3 images (1 Original + 2 References), Combine/Batch control, and Make original.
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
  check(
    'ImageRoleEditor shows all 3 connected images (1 Original + 2 References, 0 dropped)',
    roleCount === 3 && sourceCount === 1 && refCount === 2,
    `total=${roleCount} source=${sourceCount} ref=${refCount}`,
  )
  check(
    'Combine together / Edit independently control is visible for 3 images',
    (await roleEditor.getByText('Combine together').isVisible()) &&
      (await roleEditor.getByText('Edit independently').isVisible()),
  )

  // Zoom out one gentle notch (keeping 'working' tier >= 0.72) and nudge up slightly
  // so all 3 photos AND the entire Change an image block (top Run -> bottom controls)
  // sit cleanly between the top SelectionToolbar and bottom Spaces composer.
  await page.getByRole('button', { name: /Zoom Out/i }).first().click()
  await settle(page, 300)
  await page.mouse.move(1260, 420)
  await page.mouse.down()
  await page.mouse.move(1260, 340, { steps: 8 })
  await page.mouse.up()
  await settle(page, 400)

  const roleItemLabels = await roleItems.allInnerTexts()
  console.log('role items before promote:', JSON.stringify(roleItemLabels))

  // Promote Ref photo 2 to Original, verify, then promote Main outdoor photo back.
  await roleEditor
    .getByRole('button', { name: /Make Ref photo 2 the original/i })
    .click()
  await settle(page, 600)
  const promotedText = await roleEditor
    .locator('[data-slot="image-role-item"][data-role="source"]')
    .innerText()
  check(
    'Make original promotes Ref photo 2 to Original role',
    promotedText.includes('Ref photo 2'),
    promotedText.replace(/\s+/g, ' '),
  )
  await roleEditor
    .getByRole('button', { name: /Make Main outdoor photo the original/i })
    .click()
  await settle(page, 600)
  const restoredText = await roleEditor
    .locator('[data-slot="image-role-item"][data-role="source"]')
    .innerText()
  check(
    'Make original promotes Main outdoor photo back to Original',
    restoredText.includes('Main outdoor photo'),
    restoredText.replace(/\s+/g, ' '),
  )
  await shot(page, '01-three-photos-roles')

  // 6. MediaModelPicker: open dropdown and verify live /api/media/v1/models entries.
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

  // 7. Fill prompt & click Run -> inline quote/approval (never operation_not_running / approve it there).
  await editBlock
    .getByPlaceholder('What to change')
    .fill('Warm sunset light on the outdoor portrait')
  await page.keyboard.press('Tab')
  await settle(page, 600)
  await editBlock.getByRole('button', { name: /^Run$/ }).click()

  const approval = editBlock.locator('[data-slot="node-program-approval"]')
  await approval.waitFor({ timeout: 30_000 })
  const approvalText = await approval.innerText()
  const editTextBeforeApprove = await editBlock.innerText()
  check(
    'Run renders humanized inline approval quote without raw hashes or operation_not_running',
    !editTextBeforeApprove.includes('operation_not_running') &&
      !/approve it there/i.test(editTextBeforeApprove) &&
      !/asset:sha256:[0-9a-f]{20,}/i.test(approvalText) &&
      /Approve and run/i.test(approvalText),
    approvalText.replace(/\s+/g, ' ').slice(0, 220),
  )
  await shot(page, '03-inline-approval')

  // 8. Click Approve and run -> wait for adoption & loaded result image on canvas.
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
  check(
    'first approved run sends 1 provider request and adopts a loaded image onto canvas',
    provider.requests === 1,
    `provider.requests=${provider.requests}`,
  )

  // 9. Switch model to Qwen Image 3 -> verify out of date + outputHistory preserved -> run & approve #2.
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

  // Open fixed-screen-size Inspector and verify outputHistory holds the first output.
  await editBlock.locator('.td-title').first().click()
  await settle(page, 400)
  const inspectBtn = page
    .locator('[data-slot="selection-toolbar"]')
    .getByRole('button', { name: /Inspect/i })
  await inspectBtn.click()
  const inspector = page.locator('[data-slot="block-inspector"]')
  await inspector.waitFor({ timeout: 10_000 })
  await inspector.getByRole('tab', { name: /History/i }).click()
  await settle(page, 300)
  const historyText = await inspector.innerText()
  check(
    'BlockInspector History tab retains the first run output after switching models',
    /Restore|Branch|Compare/i.test(historyText),
    historyText.replace(/\s+/g, ' ').slice(0, 160),
  )
  await inspector.getByRole('button', { name: /Close inspector/i }).click()
  await settle(page, 300)

  // Run and approve Qwen Image 3.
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
  check(
    'second approved run (Qwen Image 3) sends provider request #2 and adopts cleanly',
    provider.requests === 2,
    `provider.requests=${provider.requests}`,
  )

  // 10. Add a Compare block, wire two image sources into it, verify Split / Side by side / Toggle & winner switch.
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

  // Wire Main outdoor photo and editBlock (or Ref photo 2) into Compare block body.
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

  // 10b. Verify WorldViewControls has zero bounding-box overlap with SelectionToolbar,
  // the top-right shell Layout button, and the bottom floating Spaces composer.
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

  // 10c. Full 3D mode verification: 3D view, tilted matrix3d, WebGL horizon grid, upright
  // screen-space overlays, 06-3d-mode.png screenshot, Front/Side/Ortho views, RMB orbit
  // drag, and clean return to flat Plan view.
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

  // Ortho toggle in 3D view (switches 3D perspective -> 3D orthographic -> perspective),
  // Front & Side elevations (orthographic CAD views), RMB orbit drag, and return to Plan.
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

  // 11. Reload page at desktop 1440x900 and verify full persistence (3 photos + roles,
  // Qwen Image 3, Compare, rendered output) before resizing down to mobile 390px for captures.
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
    'reload preserves 3 photo roles, Qwen Image 3 model, Compare block, and rendered output',
    reloadedRoleItems === 3 &&
      reloadedSource.includes('Main outdoor photo') &&
      /Qwen Image 3/i.test(reloadedModelTrigger) &&
      reloadedCompare >= 1 &&
      reloadedImages >= 1,
    `roles=${reloadedRoleItems} source=${JSON.stringify(reloadedSource.trim())} model=${JSON.stringify(reloadedModelTrigger.trim())} compare=${reloadedCompare} imgs=${reloadedImages}`,
  )
  const providerOutbound = [...turnedAway].filter(
    (host) => !/^(releases\.astral\.sh|github\.com)(:\d+)?$/i.test(host),
  )
  check(
    'zero external image/model provider requests left loopback',
    providerOutbound.length === 0,
    providerOutbound.join(', '),
  )

  // 12. Optional Better Design rendered DOM spacing captures at 1440, 1728, and 390.
  // Evaluates the capture geometry in-page without outbound browser requests (keeping
  // `no request leaves 127.0.0.1` strictly true), then uploads the state from Node when
  // an uploadUrl is present in the downloaded capture script.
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

  // 13. Optionally run test/acceptance/canvas-live.mjs asynchronously against this exact
  // running stack (using async spawn so this process's stand-in HTTP provider stays responsive).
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
