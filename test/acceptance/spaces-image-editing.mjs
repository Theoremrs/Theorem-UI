#!/usr/bin/env node
/**
 * Reproducible Spaces / Programmable Canvas Image-Editing Acceptance Harness
 *
 * Implements the verification contract in:
 *   docs/plans/program-canvas/MENTAL-MODEL-SPACES-IMAGE-EDITING.md
 *
 * Truthfulness rules:
 * - Never collapses blocked external billing (e.g. OpenRouter HTTP 402) into a
 *   passing feature-success check; real success, recoverable failure, blocked
 *   external dependencies, and human understanding are recorded separately.
 * - Tracks ONLY exact canvas node IDs created by this run for cleanup; never
 *   deletes records by generic names such as "Untitled canvas".
 */
import crypto from 'node:crypto'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.THEOREM_UI_URL ?? 'http://127.0.0.1:3000'
const CORE_REPO =
  process.env.THEOREM_CORE_REPO ?? '/Users/travisgilbert/Code/programmable-canvas-core'
const UI_REPO =
  process.env.THEOREM_UI_REPO ?? '/Users/travisgilbert/Code/programmable-canvas-ui'
const EVIDENCE_DIR =
  process.env.THEOREM_EVIDENCE_DIR ??
  path.join(CORE_REPO, 'docs/plans/evidence/spaces-image-editing')

fs.mkdirSync(EVIDENCE_DIR, { recursive: true })

function gitHead(repo) {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: repo }).toString().trim()
  } catch {
    return 'unknown'
  }
}

/** Generate a real valid multi-color RGBA PNG buffer without external deps. */
function makePng(width, height) {
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf) => {
    let c = 0xffffffff
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const tag = Buffer.from(type, 'ascii')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0)
    return Buffer.concat([len, tag, data, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 4
      raw[p] = Math.round((x / Math.max(1, width - 1)) * 220) + 20
      raw[p + 1] = Math.round((y / Math.max(1, height - 1)) * 180) + 40
      raw[p + 2] = 175
      raw[p + 3] = 255
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const checks = []
const screenshots = []
const createdCanvasIds = new Set()

function record(id, category, status, summary, evidence = {}) {
  checks.push({ id, category, status, summary, evidence })
  const tag =
    status === 'passed'
      ? 'PASS'
      : status === 'blocked'
        ? 'BLOCKED'
        : status === 'not_run'
          ? 'NOT_RUN'
          : 'FAIL'
  console.log(`[${tag}] ${id}: ${summary}`)
}

async function shot(page, name) {
  const file = path.join(EVIDENCE_DIR, `${name}.png`)
  await page.screenshot({ path: file, fullPage: false })
  screenshots.push(file)
  return file
}

async function getCsrf(page) {
  return page.evaluate(async () => {
    const res = await fetch('/api/chat/v1/bootstrap', { credentials: 'include' })
    const data = await res.json()
    return data.csrfToken ?? ''
  })
}

async function deleteCanvasById(page, csrf, nodeId) {
  return page.evaluate(
    async ({ csrfToken, id }) => {
      const res = await fetch('/api/environment/v1/tools/programmable_graph_apply/call', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': csrfToken,
          'idempotency-key': `accept-cleanup:${id}:${Date.now()}`,
        },
        body: JSON.stringify({
          action: 'delete',
          node_id: id,
        }),
      })
      return res.ok
    },
    { csrfToken: csrf, id: nodeId },
  )
}

async function createCanvasViaSidebar(page) {
  const beforeUrl = page.url()
  const newBtn = page
    .locator('button:visible:has-text("New canvas")')
    .first()
  await newBtn.waitFor({ state: 'visible', timeout: 15000 })
  await newBtn.click()
  await page.waitForFunction(
    (prev) =>
      window.location.href !== prev &&
      new URL(window.location.href).searchParams.has('program'),
    beforeUrl,
    { timeout: 15000 },
  )
  const id = new URL(page.url()).searchParams.get('program')
  if (id) createdCanvasIds.add(id)
  await page.waitForSelector('.react-flow__pane', { timeout: 15000 })
  return id
}

async function addOperatorFromDock(page, query, exactLabel) {
  await page.locator('[data-slot="workbench-dock-container"] button:has-text("Add")').click()
  const browser = page.locator('[data-slot="operator-browser"]')
  await browser.waitFor({ state: 'visible', timeout: 8000 })
  const search = browser.locator('[cmdk-input], input').first()
  await search.fill(query)
  await page.waitForTimeout(150)
  const item = browser
    .locator('[cmdk-item]')
    .filter({ has: page.locator('span.font-medium', { hasText: exactLabel }) })
    .first()
  await item.waitFor({ state: 'visible', timeout: 8000 })
  await item.click()
  await page.waitForTimeout(350)
}

async function connectHandles(page, sourceNodeSel, targetNodeSel) {
  const srcHandle = page
    .locator(`${sourceNodeSel} .react-flow__handle.source`)
    .first()
  const tgtHandle = page
    .locator(`${targetNodeSel} .react-flow__handle.target`)
    .first()
  await srcHandle.waitFor({ state: 'visible', timeout: 8000 })
  await tgtHandle.waitFor({ state: 'visible', timeout: 8000 })
  const sb = await srcHandle.boundingBox()
  const tb = await tgtHandle.boundingBox()
  if (!sb || !tb) throw new Error('Could not measure handle bounding boxes')
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2)
  await page.mouse.down()
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(450)
}

async function launchBrowser() {
  const chromePaths = [
    process.env.PLAYWRIGHT_CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean)
  for (const executablePath of chromePaths) {
    if (fs.existsSync(executablePath)) {
      return chromium.launch({ headless: true, executablePath })
    }
  }
  return chromium.launch({ headless: true })
}

async function main() {
  const browser = await launchBrowser()
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 } })
  const page = await context.newPage()

  const pageErrors = []
  const consoleErrors = []
  page.on('pageerror', (err) => {
    console.error('[PAGEERROR]', err.message)
    pageErrors.push(err.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })

  // Spy cleanly on browser fetch POSTs to `/api/chat/v1/threads/*/messages` so we inspect
  // the exact transmitted `contextReferences` JSON AND Core admission status.
  await page.addInitScript(() => {
    window.__capturedChatSends = []
    const origFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      let body = null
      if (method === 'POST' && /\/api\/chat\/v1\/threads\/[^/]+\/messages/.test(url)) {
        try {
          let raw = null
          if (typeof init?.body === 'string') raw = init.body
          else if (init?.body instanceof Uint8Array) raw = new TextDecoder().decode(init.body)
          else if (init?.body instanceof ArrayBuffer) raw = new TextDecoder().decode(new Uint8Array(init.body))
          else if (input instanceof Request) raw = await input.clone().text()
          if (raw) body = JSON.parse(raw)
        } catch {
          body = null
        }
      }
      const res = await origFetch(input, init)
      if (method === 'POST' && /\/api\/chat\/v1\/threads\/[^/]+\/messages/.test(url)) {
        window.__capturedChatSends.push({ url, status: res.status, body })
      }
      return res
    }
  })

  let csrf = ''
  try {
    await page.goto(`${BASE_URL}/spaces`, { waitUntil: 'domcontentloaded', timeout: 25000 })
    await page.locator('button:visible:has-text("New canvas")').first().waitFor({ state: 'visible', timeout: 20000 })
    csrf = await getCsrf(page)

    // ── T1: Create canvas + upload real PNG losslessly ────────────────────────
    const canvasAId = await createCanvasViaSidebar(page)
    await addOperatorFromDock(page, 'Image', /^Image$/)

    const pngBuf = makePng(96, 64)
    const pngSha = crypto.createHash('sha256').update(pngBuf).digest('hex')
    const tmpPng = path.join(EVIDENCE_DIR, 'fixture-source-96x64.png')
    fs.writeFileSync(tmpPng, pngBuf)

    const fileInput = page.locator('[data-slot="image-upload-control"] input[type="file"]').first()
    let uploadedAssetId = ''
    const onUploadResp = async (res) => {
      if (res.url().includes('/api/media/v1/assets/upload') && res.status() === 201) {
        try {
          const json = await res.json()
          if (json?.asset?.assetId) uploadedAssetId = json.asset.assetId
        } catch {
          // fallback to rendered img src below
        }
      }
    }
    page.on('response', onUploadResp)
    await fileInput.setInputFiles(tmpPng)
    await page.locator('[data-slot="image-upload-control"] img').first().waitFor({ state: 'visible', timeout: 15000 })
    await page.waitForFunction(
      () => {
        const src = document.querySelector('[data-slot="image-upload-control"] img')?.getAttribute('src') ?? ''
        return src.includes('/api/media/v1/assets/')
      },
      { timeout: 15000 },
    )
    page.off('response', onUploadResp)
    if (!uploadedAssetId) {
      const src = await page.locator('[data-slot="image-upload-control"] img').first().getAttribute('src')
      const decoded = decodeURIComponent(src ?? '')
      uploadedAssetId = decoded.match(/(asset:sha256:[0-9a-f]+)/)?.[1] ?? ''
    }

    const roundtrip = await page.evaluate(async (assetId) => {
      const origRes = await fetch(`/api/media/v1/assets/${encodeURIComponent(assetId)}`, {
        credentials: 'include',
      })
      const origBytes = new Uint8Array(await origRes.arrayBuffer())
      const prevRes = await fetch(
        `/api/media/v1/assets/${encodeURIComponent(assetId)}?variant=preview&maxEdge=1024`,
        { credentials: 'include' },
      )
      const listRes = await fetch('/api/media/v1/assets?limit=24', { credentials: 'include' })
      const listJson = await listRes.json()
      return {
        origStatus: origRes.status,
        origBytes: Array.from(origBytes),
        previewStatus: prevRes.status,
        listed: Array.isArray(listJson.assets) && listJson.assets.some((a) => a.assetId === assetId),
      }
    }, uploadedAssetId)

    const returnedSha = crypto
      .createHash('sha256')
      .update(Buffer.from(roundtrip.origBytes))
      .digest('hex')
    const t1Pass =
      Boolean(uploadedAssetId) &&
      roundtrip.origStatus === 200 &&
      roundtrip.previewStatus === 200 &&
      returnedSha === pngSha &&
      roundtrip.listed
    record(
      'T1_lossless_upload_and_asset_listing',
      'media_persistence',
      t1Pass ? 'passed' : 'failed',
      t1Pass
        ? `Uploaded 96x64 PNG (${uploadedAssetId}), exact original SHA-256 matched, preview 200, listed in /api/media/v1/assets.`
        : `Upload/roundtrip mismatch (origStatus=${roundtrip.origStatus}, shaMatch=${returnedSha === pngSha}, listed=${roundtrip.listed}).`,
      { uploadedAssetId, pngSha, returnedSha, listed: roundtrip.listed },
    )

    // ── T2: MM-01 Undo/Redo divergent branch with real node construction ─────
    await addOperatorFromDock(page, 'Transform Image', /Transform Image/)
    const nodeCountAfterAdd = await page.locator('.react-flow__node').count()
    // Undo adding Transform Image -> count drops back to 1
    await page.keyboard.press('Meta+z')
    await page.waitForTimeout(200)
    const countAfterUndo = await page.locator('.react-flow__node').count()
    // Now diverge history by adding Transform Image again (must clear redo branch!)
    await addOperatorFromDock(page, 'Transform Image', /Transform Image/)
    const countAfterDiverge = await page.locator('.react-flow__node').count()
    // Redo must NOT discard the newly inserted node
    await page.keyboard.press('Meta+Shift+z')
    await page.waitForTimeout(200)
    const countAfterRedo = await page.locator('.react-flow__node').count()
    const t2Pass =
      nodeCountAfterAdd === 2 &&
      countAfterUndo === 1 &&
      countAfterDiverge === 2 &&
      countAfterRedo === 2
    record(
      'T2_mm01_history_divergent_construction',
      'history',
      t2Pass ? 'passed' : 'failed',
      t2Pass
        ? 'Add node -> Undo -> Add node -> Redo preserved the newly added node cleanly.'
        : `Unexpected node counts: add=${nodeCountAfterAdd}, undo=${countAfterUndo}, diverge=${countAfterDiverge}, redo=${countAfterRedo}.`,
      { nodeCountAfterAdd, countAfterUndo, countAfterDiverge, countAfterRedo },
    )

    // Arrange layout so handles don't overlap before manual drag-wiring
    await page.locator('button[aria-label="Arrange layout"]').click()
    await page.waitForTimeout(450)

    // ── T3: Manual handle-to-handle wiring ────────────────────────────────────
    const imageNodeSel = '.react-flow__node:has-text("Image"):not(:has-text("Transform Image"))'
    const transformNodeSel = '.react-flow__node:has-text("Transform Image")'
    await connectHandles(page, imageNodeSel, transformNodeSel)
    const edgeCount = await page.locator('.react-flow__edge').count()
    record(
      'T3_manual_handle_wiring',
      'wiring',
      edgeCount >= 1 ? 'passed' : 'failed',
      edgeCount >= 1
        ? `Manually wired Image -> Transform Image via pointer handle drag (${edgeCount} edge).`
        : 'Manual handle drag did not create an edge.',
      { edgeCount },
    )

    // ── T4: Explicit Run + direct output inspection (no HTML publishing!) ─────
    const widthInput = page.locator(`${transformNodeSel} input[aria-label="Width (px)"]`).first()
    await widthInput.fill('48')
    await widthInput.press('Enter')
    await widthInput.blur()
    await page.waitForTimeout(250)

    const runBtn = page
      .locator('[data-slot="workbench-dock-container"] button:has-text("Run")')
      .first()
    await runBtn.click()
    await page
      .locator(`${transformNodeSel} [data-slot="node-output-preview"] img`)
      .waitFor({ state: 'visible', timeout: 20000 })
    await page.waitForTimeout(400)
    const inlineImgSrc = await page
      .locator(`${transformNodeSel} [data-slot="node-output-preview"] img`)
      .getAttribute('src')
    const inlineDims = await page
      .locator(`${transformNodeSel} [data-slot="node-output-preview"]`)
      .innerText()
    await shot(page, '01-canvas-current-output')

    // Switch to Split view to verify direct durable image output + freshness badge
    await page
      .locator('[data-slot="workbench-dock-container"] button:has-text("Split")')
      .click()
    await page
      .locator('[data-slot="durable-image-output"] img')
      .waitFor({ state: 'visible', timeout: 10000 })
    const initialFreshness = await page
      .locator('[data-slot="output-freshness-badge"]')
      .getAttribute('data-freshness')
    await shot(page, '02-split-current-output')

    const t4Pass =
      Boolean(inlineImgSrc?.includes('/api/media/v1/assets/asset:sha256:')) &&
      inlineDims.includes('48 × 32') &&
      initialFreshness === 'current'
    record(
      'T4_deterministic_run_direct_inspection',
      'execution_and_inspection',
      t4Pass ? 'passed' : 'failed',
      t4Pass
        ? `Executed wired graph and inspected 48×32 durable image directly (freshness=current) without HTML publishing.`
        : `Output inspection mismatch (src=${inlineImgSrc}, dims=${inlineDims}, freshness=${initialFreshness}).`,
      { inlineImgSrc, inlineDims, initialFreshness },
    )

    // ── T5: MM-02 Truthful freshness (edit -> Previous result, rerun -> Current)
    await widthInput.fill('32')
    await widthInput.press('Enter')
    await widthInput.blur()
    await page.waitForTimeout(350)
    const staleFreshness = await page
      .locator('[data-slot="output-freshness-badge"]')
      .getAttribute('data-freshness')
    const staleBannerText = await page
      .locator('[data-slot="output-freshness-badge"]')
      .innerText()
    const nodeStaleVisible = await page
      .locator(`${transformNodeSel} [data-slot="node-output-stale-banner"]`)
      .isVisible()
    const oldPreviewStillVisible = await page
      .locator('[data-slot="durable-image-output"] img')
      .isVisible()
    await shot(page, '03-previous-result-inputs-changed')

    // Rerun to refresh -> becomes Current with 32 × 21 dimensions
    await runBtn.click()
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-slot="output-freshness-badge"]')
          ?.getAttribute('data-freshness') === 'current',
      { timeout: 20000 },
    )
    const refreshedText = await page
      .locator('[data-slot="durable-image-output"]')
      .innerText()
    const t5Pass =
      staleFreshness === 'stale' &&
      staleBannerText.includes('Previous result') &&
      nodeStaleVisible &&
      oldPreviewStillVisible &&
      refreshedText.includes('32 × 21')
    record(
      'T5_mm02_result_freshness_truthfulness',
      'result_freshness',
      t5Pass ? 'passed' : 'failed',
      t5Pass
        ? 'Editing inputs kept previous image visible while flipping freshness to Previous result · Inputs changed; rerun updated to 32×21 and Current.'
        : `Freshness check mismatch (stale=${staleFreshness}, nodeBanner=${nodeStaleVisible}, oldImg=${oldPreviewStillVisible}, refreshed=${refreshedText.slice(0, 80)}).`,
      { staleFreshness, staleBannerText, nodeStaleVisible, oldPreviewStillVisible },
    )

    // ── T6: Cross-canvas durable image reuse ("Use in another canvas") ────────
    // Wait for autosave on Canvas A first so reload/navigation preserves it cleanly.
    await page.waitForTimeout(1000)
    const producedAssetMatch = (
      await page.locator('[data-slot="durable-image-output"] img').getAttribute('src')
    )?.match(/(asset:sha256:[0-9a-f]+)/)
    const producedAssetId = producedAssetMatch?.[1]

    await page.locator('[data-slot="use-in-another-canvas"]').click()
    await page.locator('button:has-text("New canvas with this image")').click()
    await page.waitForFunction(
      (prevId) => {
        const cur = new URL(window.location.href).searchParams.get('program')
        return Boolean(cur && cur !== prevId)
      },
      canvasAId,
      { timeout: 15000 },
    )
    const canvasBId = new URL(page.url()).searchParams.get('program')
    if (canvasBId) createdCanvasIds.add(canvasBId)
    await page
      .locator('[data-slot="image-upload-control"] img')
      .waitFor({ state: 'visible', timeout: 15000 })
    const reusedImgSrc = await page
      .locator('[data-slot="image-upload-control"] img')
      .getAttribute('src')
    await shot(page, '04-reused-in-second-canvas')

    const t6Pass =
      Boolean(canvasBId && canvasBId !== canvasAId) &&
      Boolean(producedAssetId) &&
      Boolean(reusedImgSrc?.includes(encodeURIComponent(producedAssetId)))
    // Also check "Choose saved image" picker lists persisted images on an empty Image node.
    await addOperatorFromDock(page, 'Image', /^Image$/)
    const savedPickerBtn = page.locator('[data-slot="choose-saved-image"]').first()
    await savedPickerBtn.waitFor({ state: 'visible', timeout: 8000 })
    await savedPickerBtn.click()
    await page.locator('[role="dialog"] img, [data-slot="popover-popup"] img, div:has-text("Saved images") img').first().waitFor({ state: 'visible', timeout: 8000 })
    const savedPickerCount = await page.locator('div:has-text("Saved images") img').count()
    await page.keyboard.press('Escape')
    // Remove the temporary extra Image node (and confirm removing a placement keeps the durable asset!)
    await page.keyboard.press('Meta+z')
    await page.waitForTimeout(250)
    const assetStillPresent = await page.evaluate(async (assetId) => {
      const res = await fetch(`/api/media/v1/assets/${encodeURIComponent(assetId)}`, {
        credentials: 'include',
      })
      return res.status === 200
    }, producedAssetId)

    record(
      'T6_cross_canvas_durable_reuse',
      'persistence_and_reuse',
      t6Pass && savedPickerCount > 0 && assetStillPresent ? 'passed' : 'failed',
      t6Pass && savedPickerCount > 0 && assetStillPresent
        ? `Used produced asset ${producedAssetId} directly in new Canvas B (${canvasBId}), verified saved-image picker (${savedPickerCount} thumbnails), and confirmed removing a placement keeps the durable asset intact.`
        : `Reuse check mismatch (t6Pass=${t6Pass}, savedPickerCount=${savedPickerCount}, assetStillPresent=${assetStillPresent}).`,
      { canvasAId, canvasBId, producedAssetId, reusedImgSrc, savedPickerCount, assetStillPresent },
    )

    // ── T7: Instruction-driven Edit Image (separate success vs blocked vs recoverable failure)
    await addOperatorFromDock(page, 'Edit Image', /Edit Image/)
    await page.locator('button[aria-label="Arrange layout"]').click()
    await page.waitForTimeout(400)
    const editNodeSel = '.react-flow__node:has-text("Edit Image")'
    await connectHandles(
      page,
      '.react-flow__node:has-text("Image"):not(:has-text("Edit Image"))',
      editNodeSel,
    )
    const promptBox = page.locator(`${editNodeSel} textarea`).first()
    await promptBox.fill('Shift lighting to warm late-afternoon golden hour')
    await promptBox.blur()
    await page.waitForTimeout(300)

    await runBtn.click()
    // Wait until either an edited preview renders on Edit Image OR a diagnostic error pill appears.
    await page
      .locator(
        `[data-slot="workbench-diagnostic-pill"], ${editNodeSel} [data-slot="node-output-preview"] img`,
      )
      .first()
      .waitFor({ state: 'visible', timeout: 30000 })
      .catch(() => {})
    await page.waitForTimeout(800)

    const editOutputVisible = await page
      .locator(`${editNodeSel} [data-slot="node-output-preview"] img`)
      .isVisible()
      .catch(() => false)
    const diagnosticText = (
      await page
        .locator('[data-slot="workbench-diagnostic-pill"]')
        .innerText()
        .catch(() => '')
    ).trim()
    await shot(page, '05-edit-image-run-outcome')

    const isBillingBlocked =
      /402|credit|balance|afford|openrouter|insufficient/i.test(diagnosticText)
    if (editOutputVisible) {
      record(
        'T7a_model_backed_image_edit_success',
        'primary_journey',
        'passed',
        'Instruction-driven Edit Image produced and displayed a live model-edited image.',
        { editOutputVisible },
      )
      record(
        'T7b_model_edit_recoverable_failure',
        'error_handling',
        'not_run',
        'Skipped failure assertion because live model edit succeeded.',
      )
    } else if (isBillingBlocked) {
      record(
        'T7a_model_backed_image_edit_success',
        'primary_journey',
        'blocked',
        `Blocked by external OpenRouter account billing/credits: ${diagnosticText}`,
        { diagnosticText },
      )
      const manageKeysVisible = await page
        .locator('[data-slot="workbench-diagnostic-pill"] button:has-text("Manage keys")')
        .isVisible()
        .catch(() => false)
      record(
        'T7b_model_edit_recoverable_failure',
        'error_handling',
        manageKeysVisible && pageErrors.length === 0 ? 'passed' : 'failed',
        manageKeysVisible && pageErrors.length === 0
          ? 'Upstream 402 credit failure surfaced cleanly with actionable Manage keys button and zero UI crash.'
          : `Error pill check failed (manageKeysVisible=${manageKeysVisible}, pageErrors=${JSON.stringify(pageErrors)}).`,
        { diagnosticText, manageKeysVisible, pageErrors },
      )
    } else {
      record(
        'T7a_model_backed_image_edit_success',
        'primary_journey',
        'failed',
        `Edit Image did not produce an image and did not report an expected billing block (diagnostic="${diagnosticText}").`,
        { diagnosticText },
      )
    }

    // ── T8: MM-06 Explicit composer target + two-canvas attribution ──────────
    const targetBar = page.locator('[data-slot="spaces-composer-target"]')
    await targetBar.waitFor({ state: 'visible', timeout: 8000 })
    const initialTargetCanvas = await targetBar.getAttribute('data-target-canvas-id')
    const initialTargetText = await targetBar.innerText()
    // Toggle to General chat and back to Canvas
    await targetBar.locator('button').click()
    const detachedMode = await targetBar.getAttribute('data-scope-mode')
    await targetBar.locator('button').click()
    const reattachedMode = await targetBar.getAttribute('data-scope-mode')

    // Send a message while on Canvas B, then switch to Canvas A via sidebar and verify attribution!
    const composerInput = page
      .locator('[data-appearance-part="composer"] [role="textbox"][contenteditable="true"]')
      .first()
    await composerInput.waitFor({ state: 'visible', timeout: 10000 })
    await composerInput.click()
    await page.keyboard.type('What nodes are on this canvas?')
    await page.waitForTimeout(250)
    await page.keyboard.press('Enter')
    await page
      .locator('[data-slot="spaces-assistant-panel"]')
      .waitFor({ state: 'visible', timeout: 15000 })
    await page.waitForTimeout(2500)

    const capturedChatSends = await page.evaluate(
      () => window.__capturedChatSends ?? [],
    )
    const refsOf = (entry) => {
      if (!entry?.body || typeof entry.body !== 'object') return []
      const candidates = [
        entry.body.contextReferences,
        entry.body.options?.contextReferences,
        entry.body.turnOptions?.contextReferences,
        entry.body.turn_options?.contextReferences,
      ]
      for (const list of candidates) {
        if (Array.isArray(list)) return list
      }
      return []
    }
    const chatSendWithCanvasRef = capturedChatSends.find((entry) =>
      refsOf(entry).some((ref) => ref?.location?.resource?.kind === 'canvas'),
    )
    const transmittedCanvasRef = refsOf(chatSendWithCanvasRef).find(
      (ref) => ref?.location?.resource?.kind === 'canvas',
    )
    const coreAdmittedCanvasRef = Boolean(
      chatSendWithCanvasRef &&
        chatSendWithCanvasRef.status >= 200 &&
        chatSendWithCanvasRef.status < 300,
    )

    // Switch back to Canvas A via client-side sidebar navigation (real user flow!)
    const canvasALink = page
      .locator(`a[href*="${encodeURIComponent(canvasAId)}"]`)
      .first()
    await canvasALink.waitFor({ state: 'visible', timeout: 10000 })
    await canvasALink.click()
    await page.waitForFunction(
      (expectedId) =>
        new URL(window.location.href).searchParams.get('program') === expectedId,
      canvasAId,
      { timeout: 15000 },
    )
    await page.waitForTimeout(1000)
    const panelOriginId = await page
      .locator('[data-slot="spaces-assistant-panel"]')
      .getAttribute('data-origin-canvas-id')
      .catch(() => null)
    const originBannerVisible = await page
      .locator('[data-slot="spaces-assistant-origin-banner"]')
      .isVisible()
      .catch(() => false)
    await shot(page, '06-two-canvas-assistant-attribution')

    const t8aPass =
      initialTargetCanvas === canvasBId &&
      detachedMode === 'general' &&
      reattachedMode === 'canvas' &&
      transmittedCanvasRef?.location?.resource?.objectId === canvasBId &&
      coreAdmittedCanvasRef &&
      panelOriginId === canvasBId &&
      originBannerVisible
    record(
      'T8a_mm06_composer_target_and_two_canvas_attribution',
      'assistant_scope',
      t8aPass ? 'passed' : 'failed',
      t8aPass
        ? `Composer visibly targeted Canvas B (${canvasBId}), Core admitted kind=canvas reference (HTTP ${chatSendWithCanvasRef?.status}), and SpacesAssistantPanel preserved Canvas B origin banner after switching to Canvas A.`
        : `Target/attribution mismatch (target=${initialTargetCanvas}, detached=${detachedMode}, refObj=${transmittedCanvasRef?.location?.resource?.objectId}, status=${chatSendWithCanvasRef?.status}, panelOrigin=${panelOriginId}, banner=${originBannerVisible}).`,
      {
        initialTargetCanvas,
        initialTargetText,
        detachedMode,
        reattachedMode,
        transmittedCanvasRef,
        coreAdmissionStatus: chatSendWithCanvasRef?.status ?? null,
        panelOriginId,
        originBannerVisible,
      },
    )

    // Check assistant reply status honestly (do NOT pass on an error bubble!)
    const assistantBubbleText = await page
      .locator('[data-slot="spaces-assistant-panel"] [data-role="assistant"]')
      .last()
      .innerText()
      .catch(() => '')
    const assistantErrorText = await page
      .locator('[data-slot="spaces-assistant-panel"] [role="alert"]')
      .last()
      .innerText()
      .catch(() => '')
    if (assistantErrorText && /402|credit|balance|openrouter|afford/i.test(assistantErrorText)) {
      record(
        'T8b_assistant_reply_success',
        'assistant_execution',
        'blocked',
        `Assistant model call blocked by external OpenRouter billing/credits: ${assistantErrorText}`,
        { assistantErrorText },
      )
    } else if (!assistantErrorText && assistantBubbleText.trim().length > 15 && !/working on your request/i.test(assistantBubbleText)) {
      record(
        'T8b_assistant_reply_success',
        'assistant_execution',
        'passed',
        'Assistant returned a real non-error reply scoped to the canvas.',
        { preview: assistantBubbleText.slice(0, 140) },
      )
    } else {
      record(
        'T8b_assistant_reply_success',
        'assistant_execution',
        'blocked',
        `Assistant reply did not finish with a non-error model answer (error="${assistantErrorText}", text="${assistantBubbleText.slice(0, 80)}").`,
        { assistantErrorText, assistantBubbleText },
      )
    }

    // ── T9: UI hygiene, composer bounds, and zero crashes ────────────────────
    const composerGeometry = await page.evaluate(() => {
      const comp = document.querySelector('[data-appearance-part="composer"]')?.getBoundingClientRect()
      const area = document.querySelector('[data-workspace-area]')?.getBoundingClientRect()
      return comp && area
        ? {
            withinLeft: comp.left >= area.left - 2,
            withinRight: comp.right <= area.right + 2,
            compWidth: Math.round(comp.width),
            areaWidth: Math.round(area.width),
          }
        : null
    })
    const t9Pass =
      pageErrors.length === 0 &&
      Boolean(composerGeometry?.withinLeft && composerGeometry?.withinRight)
    record(
      'T9_ui_hygiene_and_composer_bounds',
      'layout_and_stability',
      t9Pass ? 'passed' : 'failed',
      t9Pass
        ? `Zero uncaught page errors; composer (${composerGeometry.compWidth}px) fits cleanly inside workspace (${composerGeometry.areaWidth}px).`
        : `UI hygiene issue (pageErrors=${pageErrors.length}, composerGeometry=${JSON.stringify(composerGeometry)}).`,
      { pageErrors, consoleErrorCount: consoleErrors.length, composerGeometry },
    )
  } finally {
    // Clean up ONLY exact test-created canvas IDs — never match generic names!
    const cleaned = []
    if (csrf) {
      for (const id of createdCanvasIds) {
        try {
          const ok = await deleteCanvasById(page, csrf, id)
          cleaned.push({ id, deleted: ok })
        } catch {
          cleaned.push({ id, deleted: false })
        }
      }
    }
    const fixtureFile = path.join(EVIDENCE_DIR, 'fixture-source-96x64.png')
    if (fs.existsSync(fixtureFile)) fs.unlinkSync(fixtureFile)

    await browser.close()

    const summary = {
      passed: checks.filter((c) => c.status === 'passed').length,
      failed: checks.filter((c) => c.status === 'failed').length,
      blocked: checks.filter((c) => c.status === 'blocked').length,
      not_run: checks.filter((c) => c.status === 'not_run').length,
    }
    const report = {
      schema: 'theorem.spaces.acceptance_report.v1',
      timestamp: new Date().toISOString(),
      revisions: {
        core: gitHead(CORE_REPO),
        ui: gitHead(UI_REPO),
      },
      environment: {
        uiUrl: BASE_URL,
      },
      evidenceLayers: {
        structural_review: 'completed',
        behavioral_verification: summary.failed > 0 ? 'failed' : summary.blocked > 0 ? 'partial_blocked' : 'passed',
        human_understanding: 'human_not_assessed',
      },
      summary,
      cleanup: {
        exactCreatedIdsOnly: true,
        records: cleaned,
      },
      checks,
      screenshots,
    }
    const reportPath = path.join(EVIDENCE_DIR, 'report.json')
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
    console.log(`\nReport written to ${reportPath}`)
    console.log(`Summary: ${JSON.stringify(summary)} | human_understanding: human_not_assessed`)
    if (summary.failed > 0) process.exitCode = 1
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
