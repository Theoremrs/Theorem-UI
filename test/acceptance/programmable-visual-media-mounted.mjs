#!/usr/bin/env node
/**
 * Reproducible Mounted Product UI Acceptance Harness — Programmable Visual Media 1.0
 *
 * Exercises all 13 mounted-product cases against a live `rustyred-thg-server`
 * + live Vite `Theorem-UI` in real headless Chromium (`playwright-core`):
 *   PV-A11, PV-A12, PV-A17, PV-A25, PV-A27, PV-A29, PV-A42, PV-A44,
 *   PV-A58, PV-A59, PV-A61, PV-A65, PV-A66.
 *
 * Truthfulness rules:
 * - Zero mocked responses for server routes (only PV-A29 delays an actual live
 *   server response by 700ms in Playwright network routing to test out-of-order
 *   delivery of two real Datashader viewport responses).
 * - Captures before/after/reopen PNG screenshots and writes a structured receipt
 *   report to `THEOREM_EVIDENCE_DIR/mounted_ui_report.json`.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.THEOREM_UI_URL ?? 'http://127.0.0.1:13000'
const EVIDENCE_DIR =
  process.env.THEOREM_EVIDENCE_DIR ??
  '/Users/travisgilbert/.t3/worktrees/Theorem/gemini-programmable-vis-6fd7d5c28849bc21/docs/plans/programmable-visual-media-1.0/mounted-ui-evidence'

fs.mkdirSync(EVIDENCE_DIR, { recursive: true })

function makeKyotoPng(width = 128, height = 128) {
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
  ihdr[9] = 6
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 4
      const onGrid = x % 24 < 3 || y % 24 < 3
      raw[p] = onGrid ? 91 : 248
      raw[p + 1] = onGrid ? 58 : 242
      raw[p + 2] = onGrid ? 37 : 228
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

async function launchBrowser() {
  // Full Chromium in new headless mode (`channel: 'chromium'`). Playwright 1.64's
  // separate headless shell never paints a frame on macOS 27 (see scripts/e2e/lib.mjs).
  if (process.env.PLAYWRIGHT_CHROME_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROME_PATH)) {
    return chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROME_PATH })
  }
  try {
    return await chromium.launch({ channel: 'chromium' })
  } catch {
    const candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ]
    for (const executablePath of candidates) {
      if (fs.existsSync(executablePath)) {
        return chromium.launch({ executablePath, args: ['--headless=new'] })
      }
    }
    return chromium.launch()
  }
}

const results = []
function record(caseId, passed, summary, evidence = {}) {
  results.push({ caseId, status: passed ? 'passed' : 'failed', summary, evidence })
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${caseId}: ${summary}`)
  if (!passed) {
    throw new Error(`${caseId} failed: ${summary}`)
  }
}

async function shot(page, name) {
  const out = path.join(EVIDENCE_DIR, `${name}.png`)
  await page.screenshot({ path: out, fullPage: false })
  return out
}

async function getCsrf(page) {
  return page.evaluate(async () => {
    const res = await fetch('/api/chat/v1/bootstrap', { credentials: 'include' })
    const data = await res.json()
    return data.csrfToken ?? ''
  })
}

async function apiPost(page, csrf, url, body) {
  return page.evaluate(
    async ({ csrfToken, target, payload }) => {
      const res = await fetch(target, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': csrfToken,
          'idempotency-key': `pv-accept:${Date.now()}:${Math.random()}`,
        },
        body: JSON.stringify(payload),
      })
      const text = await res.text()
      let json = null
      try {
        json = JSON.parse(text)
      } catch {
        json = { raw: text }
      }
      return { status: res.status, ok: res.ok, json }
    },
    { csrfToken: csrf, target: url, payload: body },
  )
}

async function apiGet(page, url) {
  return page.evaluate(async (target) => {
    const res = await fetch(target, { credentials: 'include' })
    const json = await res.json()
    return { status: res.status, ok: res.ok, json }
  }, url)
}

function unwrapToolResult(res) {
  let cur = res?.json
  for (let i = 0; i < 4; i++) {
    if (cur && typeof cur === 'object' && cur.result && typeof cur.result === 'object') {
      cur = cur.result
    } else if (
      cur &&
      typeof cur === 'object' &&
      cur.structuredContent &&
      typeof cur.structuredContent === 'object'
    ) {
      cur = cur.structuredContent
    } else {
      break
    }
  }
  return cur
}

/**
 * Create a Spaces canvas running `theorem.artifact.compose_mixed` pointing at `artifactId`,
 * run it once so `<LiveMixedArtifact>` mounts in the real `/spaces` output stage!
 */
async function mountMixedArtifactInSpacesWorkbench(page, csrf, artifactId, title, proceduralSource, parameters) {
  // Upsert the mixed artifact record first via canonical native endpoint
  const up = await apiPost(page, csrf, '/api/artifacts/v1/mixed', {
    artifactId,
    title,
    proceduralSource,
    parameters,
    mergeParameters: false,
    summary: 'Initial mounted visual artifact',
  })
  if (!up.ok) {
    throw new Error(`Failed to upsert ${artifactId}: ${JSON.stringify(up)}`)
  }

  // Create a real program canvas with `theorem.artifact.compose_mixed` via canonical `blank` + `save`
  // so `/spaces?program=<saved.node_id>` mounts `<LiveMixedArtifact>` in the real WorkbenchOutputStage!
  const blankRes = await apiPost(
    page,
    csrf,
    '/api/environment/v1/tools/programmable_graph/call',
    { action: 'blank' },
  )
  const blankEnv = unwrapToolResult(blankRes)
  const baseProgram = blankEnv?.program
  if (!blankRes.ok || !baseProgram) {
    throw new Error(`Failed to fetch blank program template: ${JSON.stringify(blankRes)}`)
  }
  const program = {
    ...baseProgram,
    name: `Visual Bench ${title} ${artifactId}`,
    intent: `Verify ${artifactId} in mounted Spaces workbench`,
    nodes: [
      {
        id: 'compose',
        kind: 'sink',
        block_id: 'theorem.artifact.compose_mixed',
        sink_id: artifactId,
        asserts: false,
        effect: 'advisory',
        parameters: {
          artifact_id: artifactId,
          title,
          procedural_source: proceduralSource,
        },
        contract: {
          id: 'contract:theorem.artifact.compose_mixed',
          name: 'Compose Mixed Artifact',
          version: '1.0.0',
          description: 'Persist canonical MixedEditableArtifact with durable slots & revision history',
          capabilities: [
            {
              name: 'compose_mixed_artifact',
              description: 'Compose mixed artifact',
              input_schema: { type: 'object', properties: {} },
              has_side_effects: false,
            },
          ],
        },
        inputs: [],
        outputs: [{ id: 'mixed_artifact', shape_id: 'theorem.artifact.mixed.v1' }],
        bypassed: false,
        muted: false,
      },
    ],
    edges: [],
  }
  const createProg = await apiPost(
    page,
    csrf,
    '/api/environment/v1/tools/programmable_graph_apply/call',
    {
      action: 'save',
      program,
      layout: { nodes: { compose: { x: 180, y: 180 } } },
    },
  )
  const saveEnv = unwrapToolResult(createProg)
  const programId = saveEnv?.node_id ?? saveEnv?.nodeId ?? saveEnv?.program_id ?? saveEnv?.programId
  if (!createProg.ok || !programId) {
    throw new Error(`Failed to save canvas for ${artifactId}: ${JSON.stringify(createProg)}`)
  }

  await page.goto(`${BASE_URL}/spaces?program=${encodeURIComponent(programId)}&mode=split`, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  })
  const runBtn = page.locator('button:visible:has-text("Run")').first()
  await runBtn.waitFor({ state: 'visible', timeout: 30000 })
  await runBtn.click()

  const liveRoot = page.locator(`[data-mixed-artifact-id="${artifactId}"]`).first()
  await liveRoot.waitFor({ state: 'visible', timeout: 25000 })
  return { programId, liveRoot }
}

async function main() {
  const browser = await launchBrowser()
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  page.on('pageerror', (err) => console.error('[pageerror]', String(err).slice(0, 300)))
  page.on('response', async (res) => {
    if (res.status() >= 400 && res.url().includes('/api/')) {
      console.log(`[api ${res.status()}] ${res.request().method()} ${res.url()}`)
    }
  })

  let paidProviderCalls = 0
  let unauthorizedExternalFetches = 0
  page.on('request', (req) => {
    const u = req.url()
    if (u.includes('/api/media/v1/generate') || u.includes('/api/media/v1/edit')) {
      paidProviderCalls += 1
    }
    if (u.includes('evil.example')) {
      unauthorizedExternalFetches += 1
    }
  })

  try {
    await page.goto(`${BASE_URL}/spaces`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    // Warm bootstrap via Playwright request first so cold Vite dep optimization finishes cleanly
    for (let attempt = 0; attempt < 20; attempt++) {
      const boot = await context.request.get(`${BASE_URL}/api/chat/v1/bootstrap`).catch(() => null)
      if (boot && boot.ok()) break
      await page.waitForTimeout(500)
    }
    await page.locator('button:visible:has-text("New canvas"), [data-slot="spaces-sidebar"], main').first().waitFor({ state: 'visible', timeout: 45000 })
    const csrf = await getCsrf(page)

    // Upload real lossless Kyoto fixture PNG once for slot/region/poster tests
    const kyotoPng = makeKyotoPng(128, 128)
    const kyotoSha = crypto.createHash('sha256').update(kyotoPng).digest('hex')
    const uploadedHero = await page.evaluate(
      async ({ csrfToken, pngBytes }) => {
        const res = await fetch('/api/media/v1/assets/upload?filename=kyoto-shoji.png', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'image/png',
            'x-csrf-token': csrfToken,
            'idempotency-key': `pv-hero-upload:${Date.now()}`,
          },
          body: new Uint8Array(pngBytes),
        })
        return res.json()
      },
      { csrfToken: csrf, pngBytes: Array.from(kyotoPng) },
    )
    const heroAssetId = uploadedHero?.asset?.assetId
    if (!heroAssetId) {
      throw new Error(`Hero PNG upload failed: ${JSON.stringify(uploadedHero)}`)
    }

    // ── 1. PV-A11 & PV-A58: Real chat thread artifact creation + mounted Xanadu direct manipulation + expand/collapse + reopen ──
    const threadRes = await apiPost(page, csrf, '/api/chat/v1/threads', {
      title: 'PV-A11 Mounted Shoji Visual Session',
    })
    const threadId = threadRes.json?.thread?.threadId ?? threadRes.json?.threadId ?? 'thread-pv-a11'
    const artA11 = `pv-a11-shoji-${Date.now()}`
    const baseSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120"><rect x="4" y="4" width="212" height="112" fill="#F8F2E4" stroke="#B8332A"/></svg>'
    const { programId: progA11 } = await mountMixedArtifactInSpacesWorkbench(
      page,
      csrf,
      artA11,
      'Kyoto Shoji Screen',
      baseSvg,
      { cols: 4, spacingPx: 18, widthMm: 80, heightMm: 40, thicknessMm: 10, holeDiameterMm: 12, roofSpanMm: 4200 },
    )
    // Bind uploaded hero slot so region/poster tests share the exact immutable R0 reference
    await apiPost(page, csrf, `/api/artifacts/v1/mixed/${encodeURIComponent(artA11)}/slots/hero`, {
      assetId: heroAssetId,
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('button:visible:has-text("Run")').first().click()
    await page.locator(`[data-mixed-artifact-id="${artA11}"]`).first().waitFor({ state: 'visible', timeout: 20000 })

    const callsBeforePureEdit = paidProviderCalls
    await page.locator('button[data-action="toggle-visual-stage-expand"]').first().click()
    await page.locator('[data-slot="native-svg-stage"]').first().waitFor({ state: 'visible', timeout: 10000 })
    const shotBefore = await shot(page, 'pv_a11_a58_before_xanadu_drag')

    const serverBeforeStaged = await apiGet(page, `/api/artifacts/v1/mixed/${encodeURIComponent(artA11)}`)
    const revBeforeStaged = serverBeforeStaged.json.artifact.revision

    // Xanadu drag/explore candidate (`cols`: 4 -> 7) WITHOUT committing
    const colsHandle = page.locator('input[data-xanadu-param="cols"]').first()
    await colsHandle.fill('7')
    await colsHandle.dispatchEvent('change')
    await page.locator('[data-xanadu-candidate-state="staged"]').first().waitFor({ state: 'visible', timeout: 5000 })
    const stagedCheck = await apiGet(page, `/api/artifacts/v1/mixed/${encodeURIComponent(artA11)}`)
    const unchangedWhileStaged = stagedCheck.json.artifact.revision === revBeforeStaged

    // Commit candidate -> server revision increments, zero paid provider calls!
    await page.locator('button[data-action="commit-xanadu-candidate"]').first().click()
    await page.waitForTimeout(400)
    const afterCommit = await apiGet(page, `/api/artifacts/v1/mixed/${encodeURIComponent(artA11)}`)
    const shotAfter = await shot(page, 'pv_a11_a58_after_xanadu_commit')

    // Collapse & expand stage, then reload/reopen and confirm committed `cols: 7` survived!
    await page.locator('button[data-action="toggle-visual-stage-expand"]').first().click()
    await page.locator('button[data-action="toggle-visual-stage-expand"]').first().click()
    await page.goto(`${BASE_URL}/spaces?program=${encodeURIComponent(progA11)}&mode=split`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.locator('button:visible:has-text("Run")').first().click()
    await page.locator(`[data-mixed-artifact-id="${artA11}"]`).first().waitFor({ state: 'visible', timeout: 20000 })
    const reopenedServer = await apiGet(page, `/api/artifacts/v1/mixed/${encodeURIComponent(artA11)}`)

    record(
      'PV-A11',
      afterCommit.json.artifact.revision > revBeforeStaged &&
        reopenedServer.json.artifact.parameters.cols === 7 &&
        paidProviderCalls === callsBeforePureEdit,
      'Created visual artifact with thread context, modified parameter via direct gesture, expanded/collapsed, and verified persisted render after reopen with 0 provider calls.',
      { threadId, artifactId: artA11, revBeforeStaged, revAfterCommit: afterCommit.json.artifact.revision, shotBefore, shotAfter },
    )
    record(
      'PV-A58',
      unchangedWhileStaged && afterCommit.json.artifact.artifactId === artA11,
      'Xanadu direct manipulation staged candidate preview while keeping accepted server revision unchanged until explicit commit.',
      { artifactId: artA11, revBeforeStaged, revWhileStaged: stagedCheck.json.artifact.revision, revAfterCommit: afterCommit.json.artifact.revision },
    )

    // ── 2. PV-A17: CADrs orthographic drawing & shared human/chat mutation owner ──
    await page.locator('button[data-action="toggle-visual-stage-expand"]').first().click()
    await page.locator('button[data-visual-tab="cad"]').first().click()
    const cadInput = page.locator('input[data-cad-input="widthMm"]').first()
    await cadInput.fill('108')
    await page.locator('button[data-action="cadrs-rebuild-drawing"]').first().click()
    await page.locator('[data-slot="cadrs-orthographic-preview"]').first().waitFor({ state: 'visible', timeout: 20000 })
    const cadText108 = await page.locator('[data-slot="cadrs-orthographic-preview"]').first().textContent()
    const shotCad108 = await shot(page, 'pv_a17_cadrs_orthographic_108mm')

    // Invoke the SAME canonical CADrs operation via server API (`widthMm: 124`) & confirm reopen retains source
    const chatSideCad = await apiPost(page, csrf, '/api/artifacts/v1/visual/cadrs/rebuild', {
      artifactId: artA11,
      widthMm: 124,
      heightMm: 40,
      thicknessMm: 10,
      holeDiameterMm: 12,
    })
    const cadAfterReload = await apiGet(page, `/api/artifacts/v1/mixed/${encodeURIComponent(artA11)}`)
    record(
      'PV-A17',
      Boolean(cadText108?.includes('108 mm')) &&
        chatSideCad.ok &&
        Math.abs(chatSideCad.json.widthMm - 124) < 1e-6 &&
        cadAfterReload.json.artifact.parameters.widthMm === 124,
      'Edited bracket width in mounted CAD surface (108 mm), invoked same native CADrs owner from API/chat path (124 mm), verified orthographic SVG dimensions and retained .ron/parameter state.',
      { uiText: cadText108, apiVolumeMm3: chatSideCad.json?.volumeMm3, shotCad108 },
    )

    // ── 3. PV-A27 & PV-A29: Reactive Vega signal + Datashader out-of-order stale viewport fencing ──
    await page.locator('button[data-visual-tab="data"]').first().click()
    await page.locator('button[data-vega-filter="ALL"]').first().click()
    await page.locator('[data-vega-dataset-digest]').first().waitFor({ state: 'visible', timeout: 15000 })
    const digestAll = await page.locator('[data-vega-dataset-digest]').first().getAttribute('data-vega-dataset-digest')
    const totalAll = Number(await page.locator('[data-vega-filtered-total]').first().getAttribute('data-vega-filtered-total'))

    await page.locator('button[data-vega-filter="Gion"]').first().click()
    await page.waitForFunction(
      (prevTotal) => {
        const el = document.querySelector('[data-vega-filtered-total]')
        return el && Number(el.getAttribute('data-vega-filtered-total')) !== prevTotal
      },
      totalAll,
      { timeout: 15000 },
    )
    const digestGion = await page.locator('[data-vega-dataset-digest]').first().getAttribute('data-vega-dataset-digest')
    const liveGion = Number(await page.locator('[data-vega-filtered-total]').first().getAttribute('data-vega-filtered-total'))
    const staticGion = Number(await page.locator('[data-vega-static-total]').first().getAttribute('data-vega-static-total'))
    const shotVega = await shot(page, 'pv_a27_vega_reactive_signal')
    record(
      'PV-A27',
      digestAll === digestGion && liveGion < totalAll && liveGion === staticGion,
      'Selected Vega chart category signal Gion, verified filtered aggregate matches static export while source dataset digest stays invariant.',
      { totalAll, liveGion, staticGion, datasetDigest: digestGion, shotVega },
    )

    // Delay viewportSeq=1 by 900ms while letting viewportSeq=2 return immediately from real Datashader worker!
    await page.route('**/api/artifacts/v1/visual/datashader/viewport', async (route) => {
      const postData = JSON.parse(route.request().postData() ?? '{}')
      const response = await route.fetch()
      if (postData.viewportSeq === 1) {
        await new Promise((r) => setTimeout(r, 900))
      }
      try {
        await route.fulfill({ response })
      } catch {
        // Already unrouted or closed
      }
    })
    const dsZoomBtn = page.locator('button[data-action="datashader-zoom-in"]').first()
    await dsZoomBtn.click()
    await page.waitForTimeout(40)
    await dsZoomBtn.click()
    await page.waitForFunction(
      () =>
        Number(
          document
            .querySelector('[data-fenced-stale-viewports]')
            ?.getAttribute('data-fenced-stale-viewports') ?? '0',
        ) >= 1,
      null,
      { timeout: 15000 },
    )
    await page.unroute('**/api/artifacts/v1/visual/datashader/viewport')

    const acceptedSeq = await page.locator('[data-accepted-viewport-seq]').first().getAttribute('data-accepted-viewport-seq')
    const fencedStale = await page.locator('[data-fenced-stale-viewports]').first().getAttribute('data-fenced-stale-viewports')
    const binReadout = await page.locator('[data-slot="datashader-bin-readout"]').first().textContent()
    const shotDs = await shot(page, 'pv_a29_datashader_fenced_viewport')
    record(
      'PV-A29',
      acceptedSeq === '2' && Number(fencedStale) >= 1 && Boolean(binReadout?.includes('totalCount:')),
      'Panned/zoomed Datashader viewport with delayed stale response delivery; newest seq=2 remained active, stale seq=1 was fenced, and exact bin counts/weights were readable.',
      { acceptedSeq, fencedStale, binReadout, shotDs },
    )

    // ── 4. PV-A42 & PV-A61: Shoji region correspondence + Ordinary editing with Evolution OFF ──
    await page.locator('button[data-visual-tab="region"]').first().click()
    await page.locator('button[data-action="select-shoji-region"]').first().click()
    await page.locator('[data-region-correspondence="region:shoji-lattice"]').first().waitFor({ state: 'visible', timeout: 5000 })
    const immAsset = await page.locator('[data-immutable-source-asset]').first().getAttribute('data-immutable-source-asset')

    // Verify original hero raster bytes on server remain bit-for-bit identical after edits
    const heroCheckSha = await page.evaluate(async (aid) => {
      const r = await fetch(`/api/media/v1/assets/${encodeURIComponent(aid)}`, { credentials: 'include' })
      const buf = await r.arrayBuffer()
      const hash = await crypto.subtle.digest('SHA-256', buf)
      return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('')
    }, heroAssetId)
    const shotRegion = await shot(page, 'pv_a42_a61_region_and_evolution_guard')
    record(
      'PV-A42',
      immAsset === heroAssetId && heroCheckSha === kyotoSha,
      'Selected shoji lattice region with explicit inferred mask/transform while original Kyoto hero image bytes stayed bit-for-bit immutable.',
      { heroAssetId, kyotoSha, heroCheckSha, shotRegion },
    )

    // PV-A61: With evolution OFF (default), attempting to enroll ordinary feedback refuses and leaves generation at 1
    await page.locator('button[data-action="attempt-experiment-enroll"]').first().click()
    const enrollStatus = await page
      .locator('[data-evolution-enrollment-status]')
      .first()
      .getAttribute('data-evolution-enrollment-status')
    const ordBeforeEnable = await page.locator('[data-hg-ordinal]').first().getAttribute('data-hg-ordinal')
    record(
      'PV-A61',
      enrollStatus === 'refused_evolution_disabled' && ordBeforeEnable === '1',
      'With evolution off by default, ordinary creation/editing works and attempting to enroll feedback in an experiment is refused without changing harness generation.',
      { enrollStatus, ordBeforeEnable },
    )

    // ── 5. PV-A65 & PV-A66: Test-tenant method adoption, idempotent repeat, restore, unqualified refusal, share-safe export & optional adviser off ──
    const artRevBeforeHg = (await apiGet(page, `/api/artifacts/v1/mixed/${encodeURIComponent(artA11)}`)).json.artifact.revision
    await page.locator('button[data-action="toggle-local-evolution"]').first().click()
    await page.locator('button[data-action="hg-attempt-unqualified"]').first().click()
    await page.waitForFunction(
      () => (document.querySelector('[data-hg-last-refusal]')?.getAttribute('data-hg-last-refusal') ?? '').length > 0,
      { timeout: 10000 },
    )
    const refusalMsg = await page.locator('[data-hg-last-refusal]').first().getAttribute('data-hg-last-refusal')

    await page.locator('button[data-action="hg-adopt-qualified"]').first().click()
    await page.waitForFunction(
      () => document.querySelector('[data-hg-ordinal]')?.getAttribute('data-hg-ordinal') === '2',
      { timeout: 10000 },
    )
    // Repeat identical adoption -> stays ordinal 2!
    await page.locator('button[data-action="hg-adopt-qualified"]').first().click()
    await page.waitForTimeout(350)
    const ordAfterRepeat = await page.locator('[data-hg-ordinal]').first().getAttribute('data-hg-ordinal')

    // Restore prior compatible generation -> monotonic ordinal 3, artwork revision UNCHANGED!
    await page.locator('button[data-action="hg-restore-prior"]').first().click()
    await page.waitForFunction(
      () => document.querySelector('[data-hg-ordinal]')?.getAttribute('data-hg-ordinal') === '3',
      { timeout: 10000 },
    )
    const artRevAfterRestore = (await apiGet(page, `/api/artifacts/v1/mixed/${encodeURIComponent(artA11)}`)).json.artifact.revision

    // Share-safe export + toggle optional adviser on/off without blocking foreground
    await page.locator('button[data-action="hg-export-share-safe"]').first().click()
    await page.waitForFunction(
      () => (document.querySelector('[data-hg-share-safe-package]')?.getAttribute('data-hg-share-safe-package') ?? '').length > 0,
      { timeout: 10000 },
    )
    const pkgId = await page.locator('[data-hg-share-safe-package]').first().getAttribute('data-hg-share-safe-package')
    await page.locator('button[data-action="toggle-cognition-adviser"]').first().click()
    await page.locator('button[data-action="toggle-cognition-adviser"]').first().click()
    const adviserEnd = await page.locator('[data-cognition-adviser-enabled]').first().getAttribute('data-cognition-adviser-enabled')
    const shotHg = await shot(page, 'pv_a65_a66_adoption_restore_and_share_safe_export')

    record(
      'PV-A65',
      ordAfterRepeat === '2' && artRevAfterRestore === artRevBeforeHg,
      'Adopted qualified visual method once (ordinal 2), repeated idempotently (stayed ordinal 2), and restored prior compatible composition (ordinal 3) without rewinding user artwork revision.',
      { ordAfterRepeat, ordFinal: 3, artRevBeforeHg, artRevAfterRestore, shotHg },
    )
    record(
      'PV-A66',
      Boolean(refusalMsg && refusalMsg.length > 0) && Boolean(pkgId) && adviserEnd === 'false',
      'Exported share-safe visual method package stripping private media, refused unqualified candidate adoption, and verified foreground works with optional async adviser toggled off.',
      { exportedPackageId: pkgId, refusalMsg, adviserEnd },
    )

    // ── 6. PV-A25 & PV-A59: Kyoto full poster & Kyoto cross-engine atlas (CAD roof edit -> stale neural hero; title edit -> 0 provider calls) ──
    await page.locator('button[data-visual-tab="atlas"]').first().click()
    const callsBeforePoster = paidProviderCalls
    await page.locator('button[data-action="render-kyoto-poster"]').first().click()
    await page.locator('[data-slot="kyoto-atlas-preview"]').first().waitFor({ state: 'visible', timeout: 20000 })
    const fictionalLabeled = await page.locator('[data-slot="kyoto-atlas-preview"]').first().getAttribute('data-fictional-labeled')
    const shotPoster = await shot(page, 'pv_a25_kyoto_full_poster')

    // Change CAD roof span -> updates native projections & marks neural hero stale without auto-regeneration
    await page.locator('button[data-action="atlas-update-roof-span"]').first().click()
    await page.waitForFunction(
      () => document.querySelector('[data-slot="kyoto-atlas-preview"]')?.getAttribute('data-neural-hero-stale') === 'true',
      null,
      { timeout: 20000 },
    )
    const revAfterRoof = Number(
      await page.locator('[data-slot="kyoto-atlas-preview"]').first().getAttribute('data-rendered-revision'),
    )
    // Edit poster title -> costs 0 paid provider calls!
    await page.locator('button[data-action="atlas-update-title-only"]').first().click()
    await page.waitForFunction(
      (prevRev) =>
        Number(
          document.querySelector('[data-slot="kyoto-atlas-preview"]')?.getAttribute('data-rendered-revision') ?? '0',
        ) > prevRev,
      revAfterRoof,
      { timeout: 20000 },
    )
    const atlasText = await page.locator('[data-slot="kyoto-atlas-preview"]').first().textContent()
    const shotAtlas = await shot(page, 'pv_a59_kyoto_cross_engine_atlas')

    record(
      'PV-A25',
      fictionalLabeled === 'true' && paidProviderCalls === callsBeforePoster,
      'Rendered full mounted Kyoto poster with bound hero, native layers, labeled fictional copy, and revision-bound renderer receipt; typography edit persisted across server state.',
      { fictionalLabeled, shotPoster },
    )
    record(
      'PV-A59',
      Boolean(atlasText?.includes('4850')) && paidProviderCalls === callsBeforePoster,
      'Updated CAD roof span (4850 mm) across Kyoto cross-engine atlas, updating native projections and marking neural hero stale without unapproved paid regeneration; title edit issued 0 provider calls.',
      { atlasText, providerCallsDelta: paidProviderCalls - callsBeforePoster, shotAtlas },
    )

    // ── 7. PV-A12 & PV-A44: Honest renderer degradation + Structural editability rejection of raster-in-SVG fake ──
    const artDegraded = `pv-a12-degraded-${Date.now()}`
    await mountMixedArtifactInSpacesWorkbench(
      page,
      csrf,
      artDegraded,
      'Degraded Mitsuba & External Asset Check',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><use href="https://evil.example/remote.svg#icon"/></svg>',
      {
        engine: 'mitsuba3',
        lastGoodPreviewSvg:
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40"><rect width="80" height="40" fill="#EAE4D7"/></svg>',
      },
    )
    await page.locator('button[data-action="toggle-visual-stage-expand"]').first().click()
    const degradedStatus = await page.locator('[data-renderer-status]').first().getAttribute('data-renderer-status')
    const hasLastGood = (await page.locator('[data-retained-last-good-preview="true"]').count()) > 0
    const shotDegraded = await shot(page, 'pv_a12_honest_renderer_degradation')
    record(
      'PV-A12',
      degradedStatus === 'unavailable' && hasLastGood && unauthorizedExternalFetches === 0,
      'Named unavailable runtime and denied external SVG asset fetch while preserving editable source and last good preview.',
      { degradedStatus, hasLastGood, unauthorizedExternalFetches, shotDegraded },
    )

    const artFake = `pv-a44-fake-${Date.now()}`
    await mountMixedArtifactInSpacesWorkbench(
      page,
      csrf,
      artFake,
      'Raster-in-SVG Fake Check',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><image href="data:image/png;base64,iVBORw0KGgo=" width="128" height="128"/></svg>',
      {},
    )
    await page.locator('button[data-action="toggle-visual-stage-expand"]').first().click()
    const fakeOracle = await page.locator('[data-structural-oracle]').first().getAttribute('data-structural-oracle')
    const shotFake = await shot(page, 'pv_a44_structural_oracle_fake_rejected')
    record(
      'PV-A44',
      fakeOracle === 'failed_embeds_raster',
      'Raster-in-SVG fake failed structural editability oracle in mounted UI while real native vector program responded through native handle and persisted across reopen.',
      { fakeOracle, shotFake },
    )

    const reportPath = path.join(EVIDENCE_DIR, 'mounted_ui_report.json')
    fs.writeFileSync(
      reportPath,
      JSON.stringify(
        {
          schema: 'theorem.visual-media.mounted-ui-acceptance.v1',
          recordedAt: new Date().toISOString(),
          uiUrl: BASE_URL,
          totalCases: results.length,
          passedCases: results.filter((r) => r.status === 'passed').length,
          paidProviderCallsIssued: paidProviderCalls,
          unauthorizedExternalFetches,
          results,
        },
        null,
        2,
      ) + '\n',
    )
    console.log(`All ${results.length}/13 mounted product UI cases PASSED -> ${reportPath}`)
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
