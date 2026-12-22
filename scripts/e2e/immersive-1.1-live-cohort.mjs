/**
 * Real-model ordinary authoring runner for THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK 1.1:
 *   - P-11 diagnostic probes (AUTH-01 optimization, AUTH-02 painted field)
 *   - TR-27 6-trial unfamiliar-family generalization cohort (GEN-SPATIAL x2, GEN-CONSTRUCTION x2, GEN-CHOICE x2)
 *
 * Strictly obeys SPECIFICATION.md §7.2 and EVIDENCE-POLICY.md:
 *   - Fresh independent thread per trial
 *   - Ordinary write_app route through the real signed-in shell composer
 *   - Zero hand-editing of generated artifacts, zero framework patches within a cohort
 *   - Retains exact outgoing model-requests payload, authored source, imports,
 *     live Scenery runtime inspection, visible slider count, compositor screenshots,
 *     first attempt, and any bounded repair attempts (max 2)
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { composerInput } from './composer-input.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const SPEC_DIR =
  process.env.THEOREM_SPEC_DIR ??
  '/Users/travisgilbert/.gemini/antigravity/brain/f2cab43f-8e19-4c07-9e2c-c0c7c9bcc38a/scratch/spec-zip/THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK-1.1'
const OUT_DIR =
  process.env.COHORT_OUT_DIR ??
  resolve(ROOT, 'docs/plans/evidence/immersive-1.1/live-cohort')
const ARTIFACT_COPY_DIR = process.env.COHORT_ARTIFACT_DIR ?? ''
const MODE = (process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] ?? 'all').toLowerCase()
const MAX_REPAIRS = Number(process.env.COHORT_MAX_REPAIRS ?? 2)
const PREFERRED_MODEL = process.env.COHORT_MODEL ?? ''

const { open } = await import('./lib.mjs')
const { turns } = await import('./turns.mjs')
const { UI } = await import('./config.mjs')

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

const scenarios = JSON.parse(await readFile(resolve(SPEC_DIR, 'acceptance/scenarios.json'), 'utf8'))
const { AUTHORING_PROMPTS } = await import(
  new URL('file://' + resolve(SPEC_DIR, 'acceptance/generate.mjs')).href
)
const { libraryImports } = await import(
  new URL('file://' + resolve(SPEC_DIR, 'acceptance/oracles.mjs')).href
)

function buildTrialList() {
  const trials = []
  if (MODE === 'p11' || MODE === 'all') {
    for (const p of AUTHORING_PROMPTS) {
      trials.push({
        trialId: p.id,
        kind: 'p11-diagnostic',
        promptId: p.id,
        family: p.family,
        probe: p.probe,
        prompt: p.prompt,
      })
    }
  }
  if (MODE === 'cohort' || MODE === 'all') {
    for (const p of scenarios.authoringPrompts) {
      for (let run = 1; run <= 2; run++) {
        trials.push({
          trialId: `${p.id}-T${run}`,
          kind: 'unfamiliar-cohort',
          promptId: p.id,
          family: p.family,
          trialNumber: run,
          prompt: p.prompt,
          requiredTask: p.requiredTask,
        })
      }
    }
  }
  return trials
}

function collectStrings(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => collectStrings(v, out))
  return out
}

function extractWriteAppFromRun(runDetail) {
  const found = []
  const seen = new Set()
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    const name = node.name ?? node.toolName ?? node.tool ?? node.function?.name
    if (name === 'write_app') {
      const args = node.arguments ?? node.input ?? node.args ?? node.function?.arguments
      const parsed =
        typeof args === 'string'
          ? (() => {
              try {
                return JSON.parse(args)
              } catch {
                return args
              }
            })()
          : args
      if (parsed && typeof parsed === 'object') {
        const html =
          parsed.html ??
          parsed.source ??
          parsed.code ??
          parsed.artifact?.html ??
          parsed.artifact?.source ??
          (typeof parsed.artifact === 'string' ? parsed.artifact : null)
        if (typeof html === 'string' && html.length > 0 && !seen.has(html)) {
          seen.add(html)
          found.push({
            title: parsed.title ?? parsed.artifact?.title ?? null,
            documentId: parsed.documentId ?? null,
            html,
          })
        }
      }
    }
    for (const v of Object.values(node)) walk(v)
  }
  walk(runDetail)
  return found
}

async function inspectRenderedArtifact(page, trialDir, label) {
  // Ensure focused workspace is open if an artifact card rendered
  const focused = page.locator('[data-slot="artifact-runtime-focused"]').first()
  if (!(await focused.isVisible().catch(() => false))) {
    const expand = page.getByRole('button', { name: 'Expand' }).first()
    if (await expand.isVisible().catch(() => false)) {
      await expand.click().catch(() => {})
      await focused.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {})
    }
  }

  // Wait up to 20s for the visible/latest artifact iframe to finish compiling and render non-empty content
  const findActiveAppFrame = async () => {
    const visibleHandle = await page
      .locator(
        '[data-slot="artifact-runtime"][data-visible="true"] iframe, [data-slot="artifact-runtime-focused"] iframe',
      )
      .last()
      .elementHandle()
      .catch(() => null)
    if (visibleHandle) {
      const cf = await visibleHandle.contentFrame().catch(() => null)
      if (cf) return cf
    }
    const childFrames = [...page.frames().filter((f) => f !== page.mainFrame())].reverse()
    for (const f of childFrames) {
      const score = await f
        .evaluate(() => {
          if (document.querySelector('[data-theorem-scenery-stage]')) return 4
          if (document.querySelector('canvas, svg')) return 3
          if (document.querySelector('[data-theorem-app-error]')) return 2
          return (document.body?.innerHTML?.length ?? 0) > 40 ? 1 : 0
        })
        .catch(() => 0)
      if (score > 0) return f
    }
    return (
      childFrames.find((f) => f.url().startsWith('blob:') || f.url().startsWith('about:srcdoc')) ??
      childFrames.find((f) => f.url() !== 'about:blank') ??
      null
    )
  }

  const mountDeadline = Date.now() + 20_000
  while (Date.now() < mountDeadline) {
    const active = await findActiveAppFrame()
    const ok = active
      ? await active
          .evaluate(() => {
            const hasStage = document.querySelectorAll('[data-theorem-scenery-stage], canvas, svg').length > 0
            const hasErr = Boolean(document.querySelector('[data-theorem-app-error]'))
            const hasRoot = (document.body?.innerHTML?.length ?? 0) > 120
            return hasStage || hasErr || hasRoot
          })
          .catch(() => false)
      : false
    if (ok) break
    await page.waitForTimeout(500)
  }
  await page.waitForTimeout(1500)

  const hostInfo = await page.evaluate(() => {
    const ws = document.querySelector('[data-workspace-surface], [data-workspace-area]')
    const focusedEl = document.querySelector('[data-slot="artifact-runtime-focused"]')
    const runtimeEl =
      document.querySelector('[data-slot="artifact-runtime"][data-visible="true"]') ??
      document.querySelector('[data-slot="artifact-runtime"]')
    const iframeEl = runtimeEl?.querySelector('iframe') ?? document.querySelector('iframe')
    const composerCard = document.querySelector(
      '[data-composer-float] [data-appearance-part="composer"], [data-runtime-exclusion]',
    )
    const degradations = window.__theoremCapabilityDegradations ?? []
    return {
      hasFocusedWorkspace: Boolean(focusedEl),
      hasRuntime: Boolean(runtimeEl),
      runtimeDataset: runtimeEl ? { ...runtimeEl.dataset } : null,
      workspaceRect: ws ? ws.getBoundingClientRect().toJSON() : null,
      sceneRect: iframeEl ? iframeEl.getBoundingClientRect().toJSON() : runtimeEl ? runtimeEl.getBoundingClientRect().toJSON() : null,
      composerRect: composerCard ? composerCard.getBoundingClientRect().toJSON() : null,
      capabilityDegradations: degradations,
    }
  })

  // Inspect inside the currently visible/active artifact iframe
  let frameInfo = { present: false }
  const appFrame = await findActiveAppFrame()

  if (appFrame) {
    frameInfo = await appFrame.evaluate(() => {
      const rangeInputs = document.querySelectorAll('input[type="range"]').length
      const ariaSliders = [...document.querySelectorAll('[role="slider"]')].map((el) => {
        const r = el.getBoundingClientRect()
        return {
          visible: r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden',
          tag: el.tagName,
          label: el.getAttribute('aria-label') ?? el.textContent?.slice(0, 60) ?? '',
        }
      })
      const sceneryStages = document.querySelectorAll('[data-theorem-scenery-stage]').length
      const canvases = document.querySelectorAll('canvas').length
      const svgs = document.querySelectorAll('svg').length
      const reg = window.__theoremSceneryRegistry?.readIntegration?.() ?? null
      const textPreview = (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 400)
      const hasErrorOverlay = /error|exception|failed to build|cannot resolve/i.test(
        document.querySelector('[data-theorem-app-error], .error')?.textContent ?? '',
      )
      return {
        present: true,
        url: location.href,
        rangeInputs,
        visibleAriaSliders: ariaSliders.filter((s) => s.visible).length,
        ariaSliders,
        sceneryStages,
        canvases,
        svgs,
        sceneryRegistry: reg
          ? {
              liveDisplays: reg.instances.filter((i) => i.category === 'display' && !i.disposed).length,
              liveNodes: reg.instances.filter((i) => i.category === 'node' && !i.disposed).length,
              liveListeners: reg.instances.filter((i) => i.category === 'input-listener' && !i.disposed).length,
              roles: [...new Set(reg.bindings.map((b) => b.role).filter(Boolean))],
            }
          : null,
        textPreview,
        hasErrorOverlay,
      }
    }).catch((err) => ({ present: true, error: String(err) }))
  }

  // Screenshot BEFORE interaction (full page + upper stage clip excluding bottom composer/mascot)
  const beforePath = join(trialDir, `${label}-before.png`)
  const beforePng = await page.screenshot({ path: beforePath })
  if (ARTIFACT_COPY_DIR) {
    await writeFile(join(ARTIFACT_COPY_DIR, `${label}-before.png`), beforePng)
  }

  // Exercise a real pointer drag/click inside the rendered artifact stage (away from composer)
  let realInteraction = { exercised: false }
  if (hostInfo.sceneRect && hostInfo.sceneRect.width > 200 && hostInfo.sceneRect.height > 200) {
    const stageClip = {
      x: Math.max(0, Math.round(hostInfo.sceneRect.x + 20)),
      y: Math.max(0, Math.round(hostInfo.sceneRect.y + 44)),
      width: Math.max(100, Math.round(hostInfo.sceneRect.width - 40)),
      height: Math.max(100, Math.round(hostInfo.sceneRect.height * 0.6)),
    }
    const beforeStageClip = await page.screenshot({ clip: stageClip })
    const cx = Math.round(hostInfo.sceneRect.x + hostInfo.sceneRect.width * 0.5)
    const cy = Math.round(hostInfo.sceneRect.y + hostInfo.sceneRect.height * 0.42)
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + 60, cy - 35, { steps: 10 })
    await page.mouse.up()
    await page.waitForTimeout(450)
    const afterStageClip = await page.screenshot({ clip: stageClip })
    const afterPath = join(trialDir, `${label}-after.png`)
    const afterPng = await page.screenshot({ path: afterPath })
    if (ARTIFACT_COPY_DIR) {
      await writeFile(join(ARTIFACT_COPY_DIR, `${label}-after.png`), afterPng)
    }
    const pixelsChanged = !beforeStageClip.equals(afterStageClip)
    realInteraction = {
      exercised: true,
      dragFrom: [cx, cy],
      dragTo: [cx + 60, cy - 35],
      pixelsChanged,
      stageClip,
      beforeSha256: sha256(beforePng),
      afterSha256: sha256(afterPng),
    }
  }

  return {
    hostInfo,
    frameInfo,
    beforeScreenshot: { path: beforePath, sha256: sha256(beforePng), bytes: beforePng.length },
    realInteraction,
  }
}

await mkdir(OUT_DIR, { recursive: true })
if (ARTIFACT_COPY_DIR) await mkdir(ARTIFACT_COPY_DIR, { recursive: true })

const session = await open('/')
const { page, context } = session
const thread = turns(session)

// Confirm capability records publication reached backend
await page.waitForTimeout(1500)
const capCheck = await context.request
  .get(`${UI}/api/artifacts/v1/capabilities`)
  .then(async (r) => ({ status: r.status(), body: await r.text() }))
  .catch((e) => ({ status: 0, error: String(e) }))

// Pick a real tool-capable model from the live catalog
const modelRefOf = (m) =>
  m?.ref ?? (m?.provider ? `${m.provider}/${m.model ?? m.id}` : (m?.id ?? m?.model ?? ''))
const catalog = await thread.json('/models').catch(() => ({}))
const models = catalog.models ?? catalog.catalog ?? []
const realModels = models.filter((m) => {
  const ref = modelRefOf(m)
  return Boolean(ref) && !ref.startsWith('fixture/') && m.provider !== 'fixture'
})
const toolModels = realModels.filter(
  (m) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes('tools'),
)
const pool = toolModels.length > 0 ? toolModels : realModels
const pref = await thread.json('/preferences').catch(() => ({}))
const selected =
  (PREFERRED_MODEL && pool.find((m) => modelRefOf(m) === PREFERRED_MODEL || m.id === PREFERRED_MODEL)) ||
  pool.find((m) => modelRefOf(m) === pref.defaultModel) ||
  pool.find((m) => /deepseek-v4-pro|claude|gpt-5|gpt-4|gemini|minimax/i.test(modelRefOf(m))) ||
  pool[0]

if (!selected) {
  console.error('BLOCKED: No real model available in live catalog:', JSON.stringify(catalog).slice(0, 400))
  await session.browser.close()
  process.exit(2)
}

const modelName = modelRefOf(selected)
console.log('LIVE COHORT MODEL:', modelName)
console.log('CAPABILITIES ENDPOINT:', capCheck.status, 'has @theorem/scenery:', capCheck.body?.includes('library:@theorem/scenery') ?? false)
await thread.setPreferences([modelName], modelName)

const trials = buildTrialList()
const report = {
  schema: 'theorem.immersive.live-cohort-report/1',
  specVersion: '1.1',
  startedAt: new Date().toISOString(),
  provenance: 'diagnostic-real-model-turnkey',
  officialAcceptance: false,
  humanFeatureAcceptance: 'not-assessed',
  model: modelName,
  uiEndpoint: UI,
  capabilitiesPublished: capCheck.body?.includes('library:@theorem/scenery') ?? false,
  mode: MODE,
  trials: [],
}

function summarizeTrials(trialList) {
  const byKind = (kind) => trialList.filter((t) => t.kind === kind)
  const summarize = (list) => ({
    total: list.length,
    passedDiagnostic: list.filter((t) => t.status === 'passed-diagnostic').length,
    failed: list.filter((t) => t.status !== 'passed-diagnostic').length,
    firstAttemptPassed: list.filter(
      (t) =>
        t.attempts[0] &&
        t.attempts[0].hasArtifact &&
        t.attempts[0].zeroSliders &&
        t.attempts[0].usesScenery &&
        t.attempts[0].noErrorOverlay,
    ).length,
    contractDeliveredInAll: list.every(
      (t) =>
        t.attempts[0]?.contractMarkers?.sceneryApiReference &&
        t.attempts[0]?.contractMarkers?.executableImportExample &&
        t.attempts[0]?.contractMarkers?.noSliderRule,
    ),
  })
  return {
    all: summarize(trialList),
    p11Diagnostic: summarize(byKind('p11-diagnostic')),
    unfamiliarCohort: summarize(byKind('unfamiliar-cohort')),
  }
}

async function flushReports(currentReport) {
  const modePath = join(OUT_DIR, `report-${MODE}.json`)
  await writeFile(modePath, JSON.stringify(currentReport, null, 2) + '\n')

  // Merge into combined cohort-report.json by trialId so separate --mode=p11 and --mode=cohort runs preserve both
  const combinedPath = join(OUT_DIR, 'cohort-report.json')
  let priorTrials = []
  try {
    const existing = JSON.parse(await readFile(combinedPath, 'utf8'))
    if (Array.isArray(existing.trials)) priorTrials = existing.trials
  } catch {
    // first run
  }
  const byId = new Map(priorTrials.map((t) => [t.trialId, t]))
  for (const t of currentReport.trials) byId.set(t.trialId, t)
  const mergedTrials = [...byId.values()]
  const merged = {
    ...currentReport,
    mode: mergedTrials.length > currentReport.trials.length ? 'combined' : currentReport.mode,
    trials: mergedTrials,
    summary: summarizeTrials(mergedTrials),
  }
  await writeFile(combinedPath, JSON.stringify(merged, null, 2) + '\n')
}

for (const trial of trials) {
  const trialStarted = Date.now()
  const trialDir = join(OUT_DIR, trial.trialId)
  await mkdir(trialDir, { recursive: true })
  console.log(`\n=== [${trial.trialId}] (${trial.family}) ===`)

  // Fresh independent thread for every trial (SPEC §7.2)
  await page.goto(`${UI}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.waitForTimeout(1000)

  const composer = composerInput(page)
  await composer.waitFor({ state: 'visible', timeout: 30_000 })

  const attempts = []
  let currentPrompt = trial.prompt
  let finalStatus = 'failed'

  for (let attemptIdx = 0; attemptIdx <= MAX_REPAIRS; attemptIdx++) {
    const attemptLabel = attemptIdx === 0 ? `${trial.trialId}-attempt0` : `${trial.trialId}-repair${attemptIdx}`
    const attemptStart = Date.now()

    const sent = await thread.send(currentPrompt, { box: composer, keys: 'ControlOrMeta+Enter' })
    const runId = sent.run?.runId
    console.log(`  [${attemptLabel}] sent runId=${runId} acting=${JSON.stringify(sent.acting)}`)

    const outcome = await thread.ended({ looks: 140 }) // up to 7 min
    const durationMs = Date.now() - attemptStart
    const finalRunId = outcome?.runId ?? runId
    console.log(`  [${attemptLabel}] ended in ${(durationMs / 1000).toFixed(1)}s outcome=${JSON.stringify(outcome?.outcome ?? outcome)}`)

    // Capture exact outgoing model-requests payload (hydrating full request bodies from /model-requests/{requestId})
    let modelRequests = null
    let modelRequestRef = null
    let contractMarkers = {}
    if (finalRunId) {
      const summary = await thread
        .json(`/runs/${encodeURIComponent(finalRunId)}/model-requests`)
        .catch((e) => ({ error: String(e) }))
      const hydrated = []
      for (const req of summary?.requests ?? []) {
        if (!req?.requestId) continue
        const bodyRes = await thread
          .api(
            `/runs/${encodeURIComponent(finalRunId)}/model-requests/${encodeURIComponent(req.requestId)}`,
          )
          .catch(() => null)
        let body = null
        if (bodyRes?.ok()) {
          const raw = await bodyRes.text()
          try {
            body = JSON.parse(raw)
          } catch {
            body = raw
          }
        }
        hydrated.push({ ...req, body })
      }
      modelRequests = { ...summary, requests: hydrated.length ? hydrated : (summary?.requests ?? []) }
      const reqBytes = Buffer.from(JSON.stringify(modelRequests, null, 2) + '\n', 'utf8')
      const reqPath = join(trialDir, `${attemptLabel}-model-requests.json`)
      await writeFile(reqPath, reqBytes)
      modelRequestRef = { path: reqPath, sha256: sha256(reqBytes), bytes: reqBytes.length }
      const strings = collectStrings(modelRequests)
      contractMarkers = {
        actualPromptInRequest: strings.some((s) => s.includes(trial.prompt)),
        sceneryApiReference: strings.some(
          (s) => s.includes('ScenerySurface') && (s.includes('SceneryGrabHandle') || s.includes('createSceneryGrabHandle')),
        ),
        executableImportExample: strings.some(
          (s) => s.includes("from '@theorem/scenery'") && s.includes('createRoot'),
        ),
        sharedControlPreset: strings.some(
          (s) => s.includes('createSceneryActionBar') && s.includes('fitSubject'),
        ),
        noSliderRule: strings.some((s) => s.includes('No visible slider widgets')),
        fullWorkspaceRule: strings.some((s) => s.includes('Full-workspace subject-first')),
        writeAppOffered: strings.some((s) => s.includes('write_app')),
      }
    }

    // Extract authored HTML from the run events (falling back to modelRequests tool_calls if needed)
    let authoredApps = []
    if (finalRunId) {
      const runDetail = await thread.json(`/runs/${encodeURIComponent(finalRunId)}`).catch(() => null)
      if (runDetail) {
        await writeFile(join(trialDir, `${attemptLabel}-run.json`), JSON.stringify(runDetail, null, 2) + '\n')
        authoredApps = extractWriteAppFromRun(runDetail)
      }
      if (authoredApps.length === 0 && modelRequests) {
        authoredApps = extractWriteAppFromRun(modelRequests)
      }
    }
    const latestApp = authoredApps.at(-1) ?? null
    let authoredRef = null
    let detectedSceneryImports = []
    if (latestApp) {
      const htmlBytes = Buffer.from(latestApp.html, 'utf8')
      const htmlPath = join(trialDir, `${attemptLabel}-authored.html`)
      await writeFile(htmlPath, htmlBytes)
      authoredRef = { path: htmlPath, sha256: sha256(htmlBytes), bytes: htmlBytes.length, title: latestApp.title }
      detectedSceneryImports = libraryImports(latestApp.html)
    }

    const inspection = await inspectRenderedArtifact(page, trialDir, attemptLabel)
    const hasArtifact = Boolean(inspection.hostInfo.hasRuntime && inspection.frameInfo.present)
    const zeroSliders = (inspection.frameInfo.rangeInputs ?? 0) === 0 && (inspection.frameInfo.visibleAriaSliders ?? 0) === 0
    const liveDisplays = inspection.frameInfo.sceneryRegistry?.liveDisplays ?? 0
    const liveNodes = inspection.frameInfo.sceneryRegistry?.liveNodes ?? 0
    const liveListeners = inspection.frameInfo.sceneryRegistry?.liveListeners ?? 0
    const usesScenery =
      detectedSceneryImports.length > 0 &&
      (liveDisplays > 0 || (inspection.frameInfo.sceneryStages ?? 0) > 0) &&
      (liveNodes >= 2 || liveListeners >= 1 || (inspection.frameInfo.canvases ?? 0) > 0)
    const noErrorOverlay = !inspection.frameInfo.hasErrorOverlay

    const attemptRecord = {
      attempt: attemptIdx,
      label: attemptLabel,
      runId: finalRunId,
      threadUrl: page.url(),
      modelUsed: sent.acting?.model ? `${sent.acting.provider}/${sent.acting.model}` : modelName,
      durationMs,
      outcome: outcome?.outcome ?? null,
      contractMarkers,
      modelRequestRef,
      authoredRef,
      detectedSceneryImports,
      hasArtifact,
      zeroSliders,
      usesScenery,
      noErrorOverlay,
      inspection,
    }
    attempts.push(attemptRecord)

    const cleanPass = hasArtifact && zeroSliders && usesScenery && noErrorOverlay
    console.log(
      `  [${attemptLabel}] hasArtifact=${hasArtifact} usesScenery=${usesScenery} imports=${JSON.stringify(detectedSceneryImports)} zeroSliders=${zeroSliders} pixelsChanged=${inspection.realInteraction?.pixelsChanged}`,
    )

    if (cleanPass) {
      finalStatus = 'passed-diagnostic'
      break
    }

    // Bounded repair prompt (ordinary user feedback only; zero hand-edits!)
    if (attemptIdx < MAX_REPAIRS) {
      const reasons = []
      if (!hasArtifact) reasons.push('the artifact did not render in the workspace')
      if (!usesScenery) reasons.push('it did not use @theorem/scenery (ScenerySurface + SceneryStack components)')
      if (!zeroSliders) reasons.push('it included visible slider widgets, which must be replaced with direct manipulation on the subject')
      if (!noErrorOverlay) reasons.push('the rendered artifact hit a build or runtime error')
      currentPrompt = `Please revise the artifact in place so it fixes these issues: ${reasons.join('; ')}. Keep the subject full-bleed across the entire workspace behind the composer with zero sliders.`
    }
  }

  report.trials.push({
    ...trial,
    status: finalStatus,
    totalDurationMs: Date.now() - trialStarted,
    attempts,
  })

  // Flush incremental report after every trial so progress is never lost
  await flushReports(report)
}

report.finishedAt = new Date().toISOString()
report.summary = summarizeTrials(report.trials)

await flushReports(report)
console.log('\n=== LIVE COHORT SUMMARY ===')
console.log(JSON.stringify(report.summary, null, 2))
await session.browser.close()
process.exit(0)
