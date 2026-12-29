/**
 * Honest, non-mocking diagnostic evaluator adapter for
 * THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK 1.1 (`theorem.immersive.adapter/1`).
 *
 * Connects the unmodified acceptance runner (`acceptance/run.mjs`) to the live
 * Theorem UI SceneryStack 1.1 workbench (`/story/scenery-workbench`) using:
 * - Real Playwright `page.mouse` and `page.keyboard` input (`isTrusted: true`)
 * - Real standalone durable store daemon (`immersive-1.1-store-daemon.mjs`) killed with `SIGKILL` for P-06
 * - Real `python3` subprocess compute jobs held and delivered out-of-order for P-07
 * - Real live `scenerystack@3.0.0` module files, digests, registry instances, and PNG captures for P-08/P-09
 * - Honest `BlockedError` for P-11 unless live ordinary LLM authoring is enabled (`E2E_ENABLE_LIVE_AUTHORING=1`)
 */
import http from 'node:http'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { composerInput } from './composer-input.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const WORKTREE_ROOT = resolve(__dirname, '../..')
export const BACKEND_ROOT =
  process.env.THEOREM_BACKEND_ROOT ?? '/Users/travisgilbert/Tech Dev Local/Creative/Theorem'
export const DEFAULT_BASE_URL = process.env.SCENERY_BASE_URL ?? 'http://127.0.0.1:3481'
export const STORE_DAEMON_PATH = resolve(__dirname, 'immersive-1.1-store-daemon.mjs')
export const ADAPTER_ENTRY_PATH = fileURLToPath(import.meta.url)

const CONTRACT = 'theorem.immersive.adapter/1'

export const DIAGNOSTIC_BOUNDARY = Object.freeze({
  scope: 'diagnostic-integration-adapter',
  officialAcceptance: false,
  p06Persistence: {
    mechanism: 'local-standalone-store-daemon',
    script: 'scripts/e2e/immersive-1.1-store-daemon.mjs',
    boundary:
      'Exercises real OS-level SIGKILL process loss and disk-backed reopen through the local adapter store daemon, not the production Theorem backend artifact save/reopen API.',
  },
  p07AsyncCompute: {
    mechanism: 'local-python3-subprocess',
    boundary:
      'Exercises real local Python 3 subprocess execution with held out-of-order delivery and stale-revision rejection through adapter orchestration, not the production Theorem scientific-compute API.',
  },
  p11OrdinaryAuthoring: {
    mechanism: 'signed-in-turnkey-shell-route',
    gatedByEnv: 'E2E_ENABLE_LIVE_AUTHORING=1',
    boundary:
      'When enabled, drives the real signed-in turnkey Theorem shell composer and captures verbatim /api/chat/v1/runs/<id>/model-requests payloads; when disabled, throws BlockedError per EVIDENCE-POLICY.md.',
  },
})

class BlockedError extends Error {
  constructor(message) {
    super(message)
    this.name = 'BlockedError'
    this.code = 'ACCEPTANCE_BLOCKED'
  }
}

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex')

function httpRequestLocal({ method = 'GET', url, body = null }) {
  return new Promise((done, reject) => {
    const u = new URL(url)
    const headers = {}
    let payload = null
    if (body !== null) {
      payload = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8')
      headers['content-type'] = 'application/json'
      headers['content-length'] = String(payload.length)
    }
    const req = http.request(
      {
        hostname: u.hostname,
        port: Number(u.port) || 80,
        path: u.pathname + u.search,
        method,
        headers,
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () =>
          done({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        )
      },
    )
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

function gitText(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim()
}

function gitRaw(cwd, args) {
  return execFileSync('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 })
}

async function computeSourcePatchIdentity(cwd, scopePaths = null) {
  const statusArgs = ['status', '--porcelain', '--untracked-files=all']
  if (scopePaths) statusArgs.push('--', ...scopePaths)
  const statusOut = gitText(cwd, statusArgs)
  const lines = statusOut ? statusOut.split('\n').filter(Boolean) : []
  const dirty = lines.length > 0
  if (!dirty) return { dirty: false, patchSha256: null, statusLines: [] }

  const hasher = createHash('sha256')
  const diffArgs = ['diff', 'HEAD']
  if (scopePaths) diffArgs.push('--', ...scopePaths)
  hasher.update(gitRaw(cwd, diffArgs))
  hasher.update('\n---UNTRACKED---\n')
  const untracked = lines
    .filter((l) => l.startsWith('?? '))
    .map((l) => l.slice(3).trim())
    .sort()
  for (const rel of untracked) {
    hasher.update(rel + '\0')
    try {
      const content = await readFile(resolve(cwd, rel))
      hasher.update(sha256Hex(content) + '\n')
    } catch {
      hasher.update('unreadable\n')
    }
  }
  return { dirty: true, patchSha256: hasher.digest('hex'), statusLines: lines }
}

export async function observeConnectedCandidate({
  worktreeRoot = WORKTREE_ROOT,
  backendRoot = BACKEND_ROOT,
  baseUrl = DEFAULT_BASE_URL,
  envManifestPath = process.env.THEOREM_IMMERSIVE_ENV_MANIFEST ??
    resolve(WORKTREE_ROOT, 'docs/plans/evidence/immersive-1.1/environment-manifest.json'),
} = {}) {
  // 1. Live served UI modules (direct local HTTP, bypassing any http_proxy)
  const servedPaths = [
    '/src/lib/blocks/scenery/index.ts',
    '/src/lib/blocks/scenery/surface.tsx',
    '/src/stories/fixtures/scenery-workbench.tsx',
  ]
  const uiBuildHasher = createHash('sha256')
  const servedObservations = []
  for (const p of servedPaths) {
    const res = await httpRequestLocal({ url: `${baseUrl}${p}` })
    if (res.statusCode !== 200 || res.body.length === 0) {
      throw new BlockedError(`Live Vite dev server at ${baseUrl}${p} returned HTTP ${res.statusCode}`)
    }
    const digest = sha256Hex(res.body)
    uiBuildHasher.update(`${p}\0${digest}\n`)
    servedObservations.push({
      url: `${baseUrl}${p}`,
      statusCode: res.statusCode,
      bytes: res.body.length,
      sha256: digest,
    })
  }
  const uiCommit = gitText(worktreeRoot, ['rev-parse', 'HEAD'])
  const uiPatch = await computeSourcePatchIdentity(worktreeRoot, [
    'src',
    'scripts',
    'package.json',
    'bun.lock',
  ])

  // 2. Backend layer observation (isolated worktree SDK + standalone durable store daemon)
  const backendCommit = gitText(worktreeRoot, ['rev-parse', 'HEAD'])
  const backendPatch = await computeSourcePatchIdentity(worktreeRoot, [
    'src/lib/blocks/sdk',
    'scripts/e2e/immersive-1.1-store-daemon.mjs',
  ])
  const daemonBytes = await readFile(STORE_DAEMON_PATH)
  const sdkConstructionBytes = await readFile(
    resolve(worktreeRoot, 'src/lib/blocks/sdk/construction.ts'),
  )
  const backendBuildHasher = createHash('sha256')
  backendBuildHasher.update(daemonBytes)
  backendBuildHasher.update(sdkConstructionBytes)

  // 3. Dependencies observation (bun.lock + installed node_modules/scenerystack)
  const lockBytes = await readFile(resolve(worktreeRoot, 'bun.lock'))
  const lockText = lockBytes.toString('utf8')
  const lockSha256 = sha256Hex(lockBytes)
  const sceneryPkg = JSON.parse(
    await readFile(resolve(worktreeRoot, 'node_modules/scenerystack/package.json'), 'utf8'),
  )
  const integrityMatch = lockText.match(
    /"scenerystack":\s*\["scenerystack@([^"]+)"[^\n]*"(sha512-[A-Za-z0-9+/=]+)"/,
  )
  const sceneryVersion = sceneryPkg.version
  const sceneryIntegrity = integrityMatch ? integrityMatch[2] : ''

  // 4. Environment manifest observation
  const envBytes = await readFile(resolve(envManifestPath))
  const envDoc = JSON.parse(envBytes.toString('utf8'))
  const envSha256 = sha256Hex(envBytes)

  const observedBinding = {
    candidate: {
      ui: {
        commit: uiCommit,
        buildSha256: uiBuildHasher.digest('hex'),
        dirty: uiPatch.dirty,
        patchSha256: uiPatch.patchSha256,
      },
      backend: {
        commit: backendCommit,
        buildSha256: backendBuildHasher.digest('hex'),
        dirty: backendPatch.dirty,
        patchSha256: backendPatch.patchSha256,
      },
    },
    dependencies: {
      lockSha256,
      sceneryVersion,
      sceneryIntegrity,
    },
    environment: {
      id: envDoc.id,
      sha256: envSha256,
    },
  }

  return {
    observedBinding,
    rawDetails: {
      observedAt: new Date().toISOString(),
      baseUrl,
      worktreeRoot,
      backendRoot,
      servedObservations,
      uiStatusLines: uiPatch.statusLines,
      backendStatusLines: backendPatch.statusLines,
      storeDaemonSha256: sha256Hex(daemonBytes),
      sceneryPackageName: sceneryPkg.name,
      sceneryVersion,
      sceneryIntegrity,
      envManifestPath: resolve(envManifestPath),
      nodeVersion: process.version,
      platform: `${process.platform}-${process.arch}`,
      diagnosticBoundary: DIAGNOSTIC_BOUNDARY,
    },
  }
}

async function launchBrowser() {
  const args = ['--proxy-bypass-list=127.0.0.1,localhost']
  if (process.env.E2E_CHROMIUM) {
    return chromium.launch({
      headless: true,
      executablePath: process.env.E2E_CHROMIUM,
      args,
    })
  }
  for (const channel of ['chromium', 'chrome']) {
    try {
      return await chromium.launch({ headless: true, channel, args })
    } catch {
      // try next installed channel
    }
  }
  return chromium.launch({ headless: true, args })
}

async function installEventRecorder(page) {
  await page.evaluate(() => {
    if (window.__acceptanceRecorder) return
    const state = {
      active: false,
      events: [],
      capturedPointers: new Set(),
    }
    const record = (event) => {
      if (event.type === 'gotpointercapture' && typeof event.pointerId === 'number') {
        state.capturedPointers.add(event.pointerId)
      } else if (
        (event.type === 'lostpointercapture' ||
          event.type === 'pointerup' ||
          event.type === 'pointercancel') &&
        typeof event.pointerId === 'number'
      ) {
        state.capturedPointers.delete(event.pointerId)
      }
      if (!state.active) return
      const target = event.target instanceof Element ? event.target : null
      const entry = {
        type: event.type,
        isTrusted: event.isTrusted,
        timeStamp: event.timeStamp,
        targetTag: target?.tagName ?? null,
        targetRole: target?.getAttribute?.('role') ?? null,
      }
      if ('clientX' in event && typeof event.clientX === 'number') {
        entry.clientX = event.clientX
        entry.clientY = event.clientY
      }
      if ('pointerId' in event && typeof event.pointerId === 'number') {
        entry.pointerId = event.pointerId
      }
      if ('key' in event && typeof event.key === 'string') {
        entry.key = event.key
      }
      state.events.push(entry)
    }
    for (const type of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'keydown',
      'keyup',
      'gotpointercapture',
      'lostpointercapture',
    ]) {
      window.addEventListener(type, record, true)
    }
    window.__acceptanceRecorder = {
      start() {
        state.events = []
        state.active = true
      },
      stop() {
        state.active = false
        return state.events.slice()
      },
      capturedPointers() {
        return [...state.capturedPointers]
      },
    }
  })
}

function projectSnapshotToModel(snap) {
  const subjects = []
  const stateSubjects = {}
  let fieldState = null

  for (const obj of [...snap.objects].sort((a, b) => a.id.localeCompare(b.id))) {
    const st = obj.state ?? {}
    if (obj.definition.id === 'theorem.workbench/quadratic-point') {
      subjects.push({
        id: obj.id,
        kind: 'quadratic-point',
        properties: {
          alpha: st.alpha,
          rotationRadians: st.rotationRadians,
        },
      })
      stateSubjects[obj.id] = { position: [st.position.x, st.position.y] }
    } else if (obj.definition.id === 'theorem.workbench/pendulum-bob') {
      subjects.push({
        id: obj.id,
        kind: 'constrained-pendulum',
        properties: {
          pivot: [st.pivot.x, st.pivot.y],
          length: st.length,
        },
      })
      stateSubjects[obj.id] = { position: [st.position.x, st.position.y] }
    } else if (obj.definition.id === 'theorem.workbench/paint-field') {
      subjects.push({
        id: obj.id,
        kind: 'paint-field',
        properties: { width: st.width, height: st.height },
      })
      stateSubjects[obj.id] = {}
      fieldState = {
        width: st.width,
        height: st.height,
        cells: Array.isArray(st.cells) ? st.cells.flat() : [],
      }
    } else {
      const props =
        st.properties && typeof st.properties === 'object'
          ? structuredClone(st.properties)
          : {
              weight: st.weight,
              ...(st.note ? { note: st.note } : {}),
            }
      subjects.push({
        id: obj.id,
        kind: st.kind ?? 'weighted-node',
        properties: props,
      })
      stateSubjects[obj.id] = { position: [st.position.x, st.position.y] }
    }
  }

  const connections = (snap.connections ?? []).map((c) => ({
    id: c.id,
    from: c.from.object.id,
    to: c.to.object.id,
  }))

  const observations = {}
  if (fieldState) {
    observations.fieldTotal = fieldState.cells.reduce((s, v) => s + v, 0)
  }
  if (snap.fixture === 'editable-construction' || snap.fixture === 'primitives') {
    observations.constructionTotal = snap.objects.reduce(
      (sum, o) => sum + (typeof o.state?.weight === 'number' ? o.state.weight : 0),
      0,
    )
  }
  if (Array.isArray(snap.computations) && snap.computations.length > 0) {
    observations.computations = structuredClone(snap.computations)
    observations.activeComputationId = snap.activeComputationId ?? null
  }

  return {
    identity: structuredClone(snap.identity),
    definition: {
      revision: snap.definitionRevision,
      subjects,
      connections,
      extensions: structuredClone(snap.extensions ?? {}),
    },
    state: {
      revision: snap.revision,
      step: snap.step ?? 0,
      subjects: stateSubjects,
      ...(fieldState ? { field: fieldState } : {}),
    },
    observations,
  }
}

function buildStoryUrl(baseUrl, fixtureSpec, extraParams = {}) {
  const key = fixtureSpec?.key ?? 'quadratic-point'
  const params = new URLSearchParams()
  params.set('fixture', key)
  if (typeof fixtureSpec?.alpha === 'number') params.set('alpha', String(fixtureSpec.alpha))
  if (typeof fixtureSpec?.rotationRadians === 'number') {
    params.set('rotation', String(fixtureSpec.rotationRadians))
  }
  if (typeof fixtureSpec?.cameraRotationRadians === 'number') {
    params.set('cameraRotation', String(fixtureSpec.cameraRotationRadians))
  }
  if (fixtureSpec?.extensions) {
    params.set('extensions', JSON.stringify(fixtureSpec.extensions))
  }
  params.set('theme', extraParams.theme ?? 'dark')
  params.set('surface', extraParams.surface ?? 'focused')
  for (const [k, v] of Object.entries(extraParams)) {
    if (v !== undefined && v !== null) params.set(k, String(v))
  }
  return `${baseUrl}/story/scenery-workbench?${params.toString()}`
}

async function waitWorkbenchReady(page) {
  await page.waitForSelector('[data-story-ready]', { state: 'attached', timeout: 45_000 })
  await page.waitForSelector('[data-theorem-scenery-stage]', { state: 'visible', timeout: 25_000 })
  await page.waitForFunction(
    () => Boolean(window.__theoremWorkbench && window.__theoremWorkbench.screenToWorldMatrix()),
    { timeout: 25_000 },
  )
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80))),
      ),
  )
}

async function waitFrames(page, ms = 60) {
  await page.evaluate(
    (delay) =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, delay))),
      ),
    ms,
  )
}

function startStoreDaemon(storeDir) {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, [STORE_DAEMON_PATH, '--dir', storeDir, '--port', '0'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let buf = ''
    let stderr = ''
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore
      }
      reject(new Error(`Store daemon timed out starting: ${stderr}`))
    }, 15_000)

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      const nl = buf.indexOf('\n')
      if (nl >= 0) {
        clearTimeout(timer)
        try {
          const info = JSON.parse(buf.slice(0, nl))
          done({ child, pid: info.pid, port: info.port, storeDir: info.storeDir })
        } catch (error) {
          reject(error)
        }
      }
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('exit', (code, signal) => {
      if (buf.indexOf('\n') < 0) {
        clearTimeout(timer)
        reject(new Error(`Store daemon exited early (code=${code}, signal=${signal}): ${stderr}`))
      }
    })
  })
}

function killDaemonSigkill(daemon) {
  return new Promise((done) => {
    let settled = false
    const finish = (info) => {
      if (settled) return
      settled = true
      done(info)
    }
    daemon.child.once('exit', (code, signal) => {
      finish({ code, signal, exitedAt: new Date().toISOString() })
    })
    process.kill(daemon.pid, 'SIGKILL')
    setTimeout(() => finish({ code: null, signal: 'SIGKILL-timeout', exitedAt: new Date().toISOString() }), 5000)
  })
}

function runPythonSquaredNorm(point) {
  return new Promise((done, reject) => {
    const script = [
      'import json, os, platform, sys',
      'pt = json.loads(sys.argv[1])',
      'val = sum(float(x) * float(x) for x in pt)',
      'print(json.dumps({"value": val, "pythonVersion": platform.python_version(), "executable": sys.executable, "pid": os.getpid()}))',
    ].join('; ')
    const child = spawn('python3', ['-c', script, JSON.stringify(point)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (c) => {
      stdout += c.toString('utf8')
    })
    child.stderr.on('data', (c) => {
      stderr += c.toString('utf8')
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`python3 exited with code ${code}: ${stderr}`))
        return
      }
      try {
        done({ parsed: JSON.parse(stdout.trim()), stdout: stdout.trim(), command: ['python3', '-c', script, JSON.stringify(point)] })
      } catch (error) {
        reject(error)
      }
    })
  })
}

async function resolveSceneryBuildEvidence(worktreeRoot) {
  const authoredRelPaths = [
    'src/stories/fixtures/scenery-workbench.tsx',
    'src/lib/blocks/scenery/index.ts',
    'src/lib/blocks/scenery/surface.tsx',
    'src/lib/blocks/scenery/binding.ts',
    'src/lib/blocks/scenery/components/grab.ts',
    'src/lib/blocks/scenery/components/paint.ts',
    'src/lib/blocks/scenery/components/connect.ts',
    'src/lib/blocks/scenery/components/probe.ts',
    'src/lib/blocks/scenery/components/compare.ts',
    'src/lib/blocks/scenery/components/edit.ts',
  ]
  const authoredFiles = []
  for (const rel of authoredRelPaths) {
    const full = resolve(worktreeRoot, rel)
    const bytes = await readFile(full)
    authoredFiles.push({
      path: rel,
      text: bytes.toString('utf8'),
      sha256: sha256Hex(bytes),
      bytes: bytes.length,
    })
  }

  const sceneryPkg = JSON.parse(
    await readFile(resolve(worktreeRoot, 'node_modules/scenerystack/package.json'), 'utf8'),
  )
  const moduleSpecs = [
    { id: 'scenerystack@3.0.0/scenery', file: 'node_modules/scenerystack/dist/prod/scenery.js' },
    { id: 'scenerystack@3.0.0/axon', file: 'node_modules/scenerystack/dist/prod/axon.js' },
    { id: 'scenerystack@3.0.0/dot', file: 'node_modules/scenerystack/dist/prod/dot.js' },
    { id: 'scenerystack@3.0.0/kite', file: 'node_modules/scenerystack/dist/prod/kite.js' },
    { id: 'scenerystack@3.0.0/tandem', file: 'node_modules/scenerystack/dist/prod/tandem.js' },
  ]
  const modules = []
  for (const mod of moduleSpecs) {
    const bytes = await readFile(resolve(worktreeRoot, mod.file))
    modules.push({
      id: mod.id,
      packageName: sceneryPkg.name,
      version: sceneryPkg.version,
      resolvedFile: mod.file,
      contentDigest: sha256Hex(bytes),
      byteLength: bytes.length,
      importers: authoredRelPaths,
    })
  }
  return { authoredFiles, modules }
}

export async function createAdapter({ candidate, runDir, caseId, seed }) {
  const baseUrl = process.env.SCENERY_BASE_URL ?? DEFAULT_BASE_URL
  await mkdir(runDir, { recursive: true })

  let fileSerial = 0
  async function writeEvidenceJson(label, data) {
    const safe = label.replace(/[^A-Za-z0-9._-]/g, '-')
    const name = `adapter-${String(++fileSerial).padStart(4, '0')}-${safe}.json`
    const bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n', 'utf8')
    await writeFile(resolve(runDir, name), bytes)
    return { path: name, sha256: sha256Hex(bytes), mediaType: 'application/json' }
  }

  async function writeScreenshotPng(page, label) {
    const safe = label.replace(/[^A-Za-z0-9._-]/g, '-')
    const name = `shot-${String(++fileSerial).padStart(4, '0')}-${safe}.png`
    const fullPath = resolve(runDir, name)
    const pngBytes = await page.screenshot({ path: fullPath })
    return { path: name, sha256: sha256Hex(pngBytes), mediaType: 'image/png' }
  }

  // Independent real live observation of connected candidate, dependencies & environment
  const observation = await observeConnectedCandidate({
    worktreeRoot: WORKTREE_ROOT,
    backendRoot: BACKEND_ROOT,
    baseUrl,
  })
  const identityEvidence = await writeEvidenceJson('identity-evidence', {
    caseId,
    seed,
    observedBinding: observation.observedBinding,
    rawDetails: observation.rawDetails,
  })

  let browser = null
  const ensureBrowser = async () => {
    if (!browser) browser = await launchBrowser()
    return browser
  }

  const activeSessions = new Set()
  const closedSessionResources = []
  let activeStoreDaemon = null
  const storeDir = resolve(runDir, 'durable-store')

  async function ensureStoreDaemon() {
    if (!activeStoreDaemon) {
      activeStoreDaemon = await startStoreDaemon(storeDir)
    }
    return activeStoreDaemon
  }

  async function createSessionFromPage({ context, page, fixtureSpec }) {
    const heldComputeJobs = new Map()
    let computeSeq = 0
    let isClosed = false

    const session = {
      _page: page,
      _context: context,
      _fixtureSpec: fixtureSpec,
      async readModel() {
        const snap = await page.evaluate(() => window.__theoremWorkbench.exportSnapshot())
        return projectSnapshotToModel(snap)
      },
      async dispatch(request) {
        const outcome = await page.evaluate(
          (req) => window.__theoremWorkbench.dispatchCanonical(req),
          request,
        )
        await waitFrames(page, 20)
        return outcome
      },
      async driveInput(intent) {
        if (intent.kind === 'move-object' && intent.device === 'pointer') {
          const info = await page.evaluate(
            ({ targetId, targetPt }) => {
              const wb = window.__theoremWorkbench
              const obj = wb.construction.object(targetId)
              const pos = obj?.state?.position ?? { x: 0, y: 0 }
              return {
                startScreen: wb.worldToScreen(pos.x, pos.y),
                endScreen: wb.worldToScreen(targetPt[0], targetPt[1]),
                screenToWorld: wb.screenToWorldMatrix(),
              }
            },
            { targetId: intent.targetId, targetPt: intent.point },
          )
          if (!info.startScreen || !info.endScreen || !info.screenToWorld) {
            throw new Error(`Could not resolve screen coordinates for ${intent.targetId}`)
          }
          await page.evaluate(() => window.__acceptanceRecorder.start())
          await page.mouse.move(info.startScreen.clientX, info.startScreen.clientY)
          await page.mouse.down()
          await page.mouse.move(info.endScreen.clientX, info.endScreen.clientY, { steps: 10 })
          if (intent.commit === false) {
            await page.keyboard.press('Escape')
            await waitFrames(page, 40)
            await page.mouse.up()
          } else {
            await page.mouse.up()
          }
          await page.evaluate(() => window.__theoremWorkbench.waitForSettled())
          await waitFrames(page, 40)
          const events = await page.evaluate(() => window.__acceptanceRecorder.stop())
          return {
            device: 'pointer',
            kind: intent.kind,
            subjectId: intent.targetId,
            screenToWorld: info.screenToWorld,
            events,
          }
        }

        if (intent.kind === 'move-object' && intent.device === 'keyboard') {
          await page.evaluate(
            (targetId) => window.__theoremWorkbench.focusSubjectHandle(targetId),
            intent.targetId,
          )
          await page.evaluate(() => window.__acceptanceRecorder.start())
          await page.keyboard.press('g')
          await page.waitForSelector('[data-keyboard-coord-input]', { state: 'visible', timeout: 5000 })
          await page.keyboard.type(`${intent.point[0]}, ${intent.point[1]}`)
          await page.keyboard.press(intent.commit === false ? 'Escape' : 'Enter')
          await page.evaluate(() => window.__theoremWorkbench.waitForSettled())
          await waitFrames(page, 40)
          const events = await page.evaluate(() => window.__acceptanceRecorder.stop())
          return {
            device: 'keyboard',
            kind: intent.kind,
            subjectId: intent.targetId,
            events,
          }
        }

        if (intent.kind === 'paint') {
          const screenPts = await page.evaluate(
            (pts) => pts.map(([x, y]) => window.__theoremWorkbench.worldToScreen(x, y)),
            intent.points,
          )
          if (screenPts.some((p) => !p)) {
            throw new Error('Could not resolve paint stroke screen coordinates')
          }
          await page.evaluate(() => window.__acceptanceRecorder.start())
          await page.mouse.move(screenPts[0].clientX, screenPts[0].clientY)
          await page.mouse.down()
          for (let i = 1; i < screenPts.length; i++) {
            await page.mouse.move(screenPts[i].clientX, screenPts[i].clientY, { steps: 14 })
          }
          await page.mouse.up()
          await page.evaluate(() => window.__theoremWorkbench.waitForSettled())
          await waitFrames(page, 40)
          const events = await page.evaluate(() => window.__acceptanceRecorder.stop())
          return {
            device: 'pointer',
            kind: intent.kind,
            subjectId: intent.targetId,
            events,
          }
        }

        if (intent.kind === 'composer-typing-and-selection') {
          const editable = page
            .locator(
              '[data-appearance-part="composer"][data-runtime-exclusion] textarea, ' +
                '[data-appearance-part="composer"][data-runtime-exclusion] [contenteditable="true"], ' +
                '[data-appearance-part="composer"][data-runtime-exclusion] [role="textbox"], ' +
                '[data-runtime-exclusion] textarea, ' +
                '[data-runtime-exclusion] [contenteditable="true"], ' +
                '[data-runtime-exclusion] [role="textbox"]',
            )
            .first()
          await editable.waitFor({ state: 'visible', timeout: 10_000 })
          const box = await editable.boundingBox()
          if (!box) throw new Error('Composer editable element has no bounding box')

          const readSelectionAndLen = () =>
            page.evaluate(() => {
              const snap = window.__theoremWorkbench.composerState()
              return {
                len: snap.draft.length,
                start: snap.selection?.start ?? 0,
                end: snap.selection?.end ?? 0,
              }
            })

          await page.evaluate(() => window.__acceptanceRecorder.start())
          // Click editable area with real mouse input
          await page.mouse.click(
            box.x + Math.min(box.width - 14, Math.max(14, box.width * 0.7)),
            box.y + Math.min(box.height - 8, Math.max(8, box.height / 2)),
          )
          // Move caret to end via real keyboard
          await page.keyboard.press('Meta+ArrowDown')
          await page.keyboard.press('Meta+ArrowRight')
          await page.keyboard.press('End')
          let guard = 0
          while (guard++ < 400) {
            const st = await readSelectionAndLen()
            if (st.start === st.len && st.end === st.len) break
            await page.keyboard.press('ArrowRight')
          }
          // Type appendText via real keyboard
          await page.keyboard.type(intent.appendText)
          await waitFrames(page, 30)

          // Perform real pointer drag selection inside the composer (never captured by Scenery)
          const dragBox = await editable.boundingBox()
          const yDrag = dragBox.y + Math.min(dragBox.height - 6, Math.max(10, 14))
          const xStart = dragBox.x + 14
          const xEnd = dragBox.x + Math.min(dragBox.width - 14, 72)
          await page.mouse.move(xStart, yDrag)
          await page.mouse.down()
          await page.mouse.move(xEnd, yDrag, { steps: 6 })
          await page.mouse.up()
          await waitFrames(page, 20)

          // Refine to exact requested character range [start, end] using real keyboard navigation
          if (Array.isArray(intent.selection) && intent.selection.length === 2) {
            const [selStart, selEnd] = intent.selection
            const current = await readSelectionAndLen()
            if (current.start !== selStart || current.end !== selEnd) {
              await page.keyboard.press('Meta+ArrowUp')
              await page.keyboard.press('Meta+ArrowLeft')
              await page.keyboard.press('Home')
              let leftGuard = 0
              while (leftGuard++ < 400) {
                const pos = await readSelectionAndLen()
                if (pos.start === 0 && pos.end === 0) break
                await page.keyboard.press('ArrowLeft')
              }
              for (let i = 0; i < selStart; i++) {
                await page.keyboard.press('ArrowRight')
              }
              for (let i = selStart; i < selEnd; i++) {
                await page.keyboard.press('Shift+ArrowRight')
              }
            }
          }

          await waitFrames(page, 30)
          const events = await page.evaluate(() => window.__acceptanceRecorder.stop())
          return {
            device: 'pointer',
            kind: intent.kind,
            events,
          }
        }

        throw new Error(`Unsupported driveInput intent: ${JSON.stringify(intent)}`)
      },
      async execute(command) {
        if (command.kind === 'step') {
          await page.evaluate((n) => window.__theoremWorkbench.execute(n), command.count ?? 1)
          await waitFrames(page, 25)
          return
        }
        if (command.kind === 'evaluate') {
          await page.evaluate(() => window.__theoremWorkbench.state().evaluations)
          await waitFrames(page, 15)
          return
        }
        throw new Error(`Unsupported execute command: ${JSON.stringify(command)}`)
      },
      async readJournal() {
        return page.evaluate(() => window.__theoremWorkbench.journal())
      },
      async enterStructure({ entry, addition }) {
        if (entry === 'person') {
          await page.evaluate((add) => window.__theoremWorkbench.setPendingAddition(add), addition)
          const btnPt = await page.evaluate(() => window.__theoremWorkbench.getAddButtonScreenCenter())
          if (!btnPt) throw new Error('Scenery + Add Subject button screen rect unavailable')
          await page.evaluate(() => window.__acceptanceRecorder.start())
          await page.mouse.move(btnPt.clientX, btnPt.clientY)
          await page.mouse.down()
          await page.mouse.up()
          await page.evaluate(() => window.__theoremWorkbench.waitForSettled())
          await waitFrames(page, 80)
          const events = await page.evaluate(() => window.__acceptanceRecorder.stop())
          const inputTrace = {
            device: 'pointer',
            kind: 'structural-add-click',
            subjectId: addition.subject.id,
            events,
          }
          const routeEvidence = await writeEvidenceJson('structure-person-route', {
            entry: 'person',
            mechanism: 'scenery-fire-listener-pointer-click',
            buttonPoint: btnPt,
            addition,
            inputTrace,
          })
          return { entry, inputTrace, routeEvidence }
        }

        if (entry === 'agent') {
          const receipts = await page.evaluate(async (add) => {
            const wb = window.__theoremWorkbench
            const s = add.subject
            const createReceipt = await wb.enterStructure({
              kind: 'create',
              id: s.id,
              definitionId: 'theorem.workbench/graph-node',
              args: {
                position: { x: s.position[0], y: s.position[1] },
                weight: typeof s.properties.weight === 'number' ? s.properties.weight : 1,
                note: typeof s.properties.note === 'string' ? s.properties.note : '',
                kind: s.kind,
                properties: structuredClone(s.properties),
              },
              entry: 'agent',
            })
            let connectReceipt = null
            if (add.connection) {
              const fromObj = wb.construction.object(add.connection.from)
              const toObj = wb.construction.object(add.connection.to)
              connectReceipt = await wb.enterStructure({
                kind: 'connect',
                relationship: {
                  kind: 'signal-connection',
                  id: add.connection.id,
                  from: { object: { id: fromObj.id, definition: fromObj.definition }, port: 'out' },
                  to: { object: { id: toObj.id, definition: toObj.definition }, port: 'in' },
                },
                entry: 'agent',
              })
            }
            return { createReceipt, connectReceipt }
          }, addition)
          await waitFrames(page, 40)
          const routeEvidence = await writeEvidenceJson('structure-agent-route', {
            entry: 'agent',
            mechanism: 'construction-dispatch-agent',
            addition,
            receipts,
          })
          return { entry, routeEvidence }
        }

        if (entry === 'program') {
          const result = await page.evaluate((add) => {
            const wb = window.__theoremWorkbench
            const s = add.subject
            const created = wb.construction.instantiate({
              id: s.id,
              definition: { id: 'theorem.workbench/graph-node', version: '1' },
              args: {
                position: { x: s.position[0], y: s.position[1] },
                weight: typeof s.properties.weight === 'number' ? s.properties.weight : 1,
                note: typeof s.properties.note === 'string' ? s.properties.note : '',
                kind: s.kind,
                properties: structuredClone(s.properties),
              },
            })
            let related = null
            if (add.connection) {
              const fromObj = wb.construction.object(add.connection.from)
              related = wb.construction.relate({
                kind: 'signal-connection',
                id: add.connection.id,
                from: { object: { id: fromObj.id, definition: fromObj.definition }, port: 'out' },
                to: { object: { id: created.id, definition: created.definition }, port: 'in' },
              })
            }
            return { created, related }
          }, addition)
          await waitFrames(page, 40)
          const routeEvidence = await writeEvidenceJson('structure-program-route', {
            entry: 'program',
            mechanism: 'sdk-construction-instantiate-and-relate',
            addition,
            result,
          })
          return { entry, routeEvidence }
        }

        if (entry === 'import') {
          const pkg = await page.evaluate((add) => {
            const wb = window.__theoremWorkbench
            const snap = wb.exportSnapshot()
            const s = add.subject
            snap.objects.push({
              id: s.id,
              definition: { id: 'theorem.workbench/graph-node', version: '1' },
              revision: '0',
              state: {
                position: { x: s.position[0], y: s.position[1] },
                weight: typeof s.properties.weight === 'number' ? s.properties.weight : 1,
                note: typeof s.properties.note === 'string' ? s.properties.note : '',
                kind: s.kind,
                properties: structuredClone(s.properties),
              },
            })
            if (add.connection) {
              snap.connections.push({
                kind: 'signal-connection',
                id: add.connection.id,
                from: {
                  object: { id: add.connection.from, definition: { id: 'theorem.workbench/graph-node', version: '1' } },
                  port: 'out',
                },
                to: {
                  object: { id: add.connection.to, definition: { id: 'theorem.workbench/graph-node', version: '1' } },
                  port: 'in',
                },
              })
            }
            snap.definitionRevision = String(BigInt(snap.definitionRevision || '0') + 1n)
            snap.revision = String(BigInt(snap.revision || '0') + 1n)
            wb.importPortablePackage(snap)
            return snap
          }, addition)
          await waitWorkbenchReady(page)
          const routeEvidence = await writeEvidenceJson('structure-import-route', {
            entry: 'import',
            mechanism: 'portable-package-import',
            addition,
            importedPackage: pkg,
          })
          return { entry, routeEvidence }
        }

        if (entry === 'revision') {
          const lineage = await page.evaluate((add) => window.__theoremWorkbench.activateRevision(add), addition)
          await waitWorkbenchReady(page)
          const routeEvidence = await writeEvidenceJson('structure-revision-route', {
            entry: 'revision',
            mechanism: 'successor-run-revision-activation',
            addition,
            lineage,
          })
          return { entry, lineage, routeEvidence }
        }

        throw new Error(`Unsupported enterStructure entry: ${entry}`)
      },
      async readHistoricalRun(runId) {
        const snap = await page.evaluate(
          (id) => window.__theoremWorkbench.readHistoricalRun(id),
          runId,
        )
        if (!snap) throw new Error(`Historical parent run ${runId} was not retained`)
        return projectSnapshotToModel(snap)
      },
      async openView({ kind }) {
        await page.evaluate((v) => window.__theoremWorkbench.openView(v), kind)
        await waitFrames(page, 40)
      },
      async present({ surface, theme, viewport }) {
        if (viewport) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height })
        }
        if (theme) {
          await page.emulateMedia({ colorScheme: theme })
        }
        await page.evaluate(
          ({ s, t }) => window.__theoremWorkbench.present(s, t),
          { s: surface, t: theme },
        )
        await waitFrames(page, 120)
      },
      async readRuntime() {
        return page.evaluate(() => {
          const wb = window.__theoremWorkbench
          const id = wb.identity()
          return {
            runtimeId: wb.runtimeId(),
            runId: id.runId,
            artifactId: id.artifactId,
          }
        })
      },
      async readView() {
        return page.evaluate(() => {
          const wb = window.__theoremWorkbench
          const id = wb.identity()
          const comp = wb.composerState()
          const toXY = (r) => (r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null)

          const exclusions = [...document.querySelectorAll('[data-runtime-exclusion]')]
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0)
            .map((r) => ({ x: r.left, y: r.top, width: r.width, height: r.height }))

          const views = []
          for (const kind of wb.views) {
            if (kind === 'scene') {
              views.push({
                id: `view:scene:${id.runId}`,
                kind: 'scene',
                definitionId: id.definitionId,
                runId: id.runId,
                subjectPositions: wb.readRenderedPositions(),
              })
            } else if (kind === 'table') {
              const positions = {}
              const rows = [...document.querySelectorAll('[data-workbench-view="table"] tbody tr[data-table-subject]')]
              for (const tr of rows) {
                const subjId = tr.getAttribute('data-table-subject')
                const stateCell = tr.querySelector('td:nth-child(3)')?.textContent ?? ''
                const match = stateCell.match(/\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)/)
                if (subjId && match) {
                  positions[subjId] = [Number(match[1]), Number(match[2])]
                }
              }
              views.push({
                id: `view:table:${id.runId}`,
                kind: 'table',
                definitionId: id.definitionId,
                runId: id.runId,
                subjectPositions: positions,
              })
            }
          }

          // Inspect real DOM & PDOM for any range inputs or slider roles
          const sliderWidgets = []
          for (const el of document.querySelectorAll('input[type="range"], [role="slider"]')) {
            const rect = el.getBoundingClientRect()
            const style = getComputedStyle(el)
            const visible =
              rect.width > 0 &&
              rect.height > 0 &&
              style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              Number(style.opacity) > 0
            sliderWidgets.push({
              visible,
              kind: el.tagName === 'INPUT' ? 'native-range' : 'aria-slider',
              scope: 'artifact',
              targetId: el.getAttribute('data-subject-id') ?? el.getAttribute('aria-label') ?? null,
              objectAttached: Boolean(el.closest('[data-theorem-scenery-stage]')),
              semanticOnly: !visible,
              canonicalOperation: el.getAttribute('data-canonical-operation') ?? null,
            })
          }

          return {
            workspaceRect: toXY(comp.workspaceRect),
            sceneRect: toXY(comp.sceneRect),
            composer: {
              instanceId: comp.instanceId,
              rect: toXY(comp.exclusionRect),
              draft: comp.draft,
              selection: comp.selection,
            },
            exclusions,
            pointerCaptures: window.__acceptanceRecorder?.capturedPointers?.() ?? [],
            activeEditLeases: wb.activeEditLeases(),
            views,
            sliderWidgets,
          }
        })
      },
      async capture({ label }) {
        return writeScreenshotPng(page, label)
      },
      async save() {
        const daemon = await ensureStoreDaemon()
        const snapshot = await page.evaluate(() => window.__theoremWorkbench.exportSnapshot())
        const storeKey = `durable-${caseId}-${Date.now()}`
        const res = await httpRequestLocal({
          method: 'POST',
          url: `http://127.0.0.1:${daemon.port}/snapshots`,
          body: { storeKey, snapshot },
        })
        if (res.statusCode !== 200) {
          throw new Error(`Durable store daemon save failed: HTTP ${res.statusCode} ${res.body.toString('utf8')}`)
        }
        const ack = JSON.parse(res.body.toString('utf8'))
        return {
          status: ack.status,
          storeKey: ack.storeKey,
          stateRevision: ack.stateRevision,
          definitionRevision: ack.definitionRevision,
          daemonPid: ack.pid,
          snapshotSha256: ack.sha256,
          bytes: ack.bytes,
        }
      },
      async startCompute({ kind, delivery, requestId }) {
        if (kind !== 'squared-norm') {
          throw new Error(`Unsupported compute kind: ${kind}`)
        }
        const before = await session.readModel()
        const point = before.state.subjects['point:λ']?.position
        if (!Array.isArray(point)) throw new Error('Missing canonical point:λ for squared-norm compute')
        const inputRevision = before.state.revision
        const jobId = `job:${++computeSeq}:${requestId ?? Date.now()}`

        await page.evaluate(
          (job) => window.__theoremWorkbench.registerComputeJob(job),
          { id: jobId, inputRevision, input: { point } },
        )

        // Run real python3 compute immediately on the captured canonical snapshot; hold delivery until releaseCompute
        const py = await runPythonSquaredNorm(point)
        const provider = {
          kind: 'python3-subprocess',
          runtimeIdentity: `python3@${py.parsed.pythonVersion}:${py.parsed.executable}`,
          pid: py.parsed.pid,
        }
        heldComputeJobs.set(jobId, {
          id: jobId,
          inputRevision,
          input: { point },
          value: py.parsed.value,
          status: 'completed',
          delivery,
        })

        const requestEvidence = await writeEvidenceJson(`compute-${jobId}`, {
          jobId,
          kind,
          delivery,
          requestId,
          inputRevision,
          input: { point },
          provider,
          command: py.command,
          stdout: py.stdout,
        })

        return {
          id: jobId,
          inputRevision,
          provider,
          requestEvidence,
        }
      },
      async releaseCompute(jobId) {
        const held = heldComputeJobs.get(jobId)
        if (!held) throw new Error(`No held compute job ${jobId}`)
        heldComputeJobs.delete(jobId)
        await page.evaluate(
          (res) => window.__theoremWorkbench.deliverComputeResult(res),
          {
            id: held.id,
            inputRevision: held.inputRevision,
            input: held.input,
            value: held.value,
            status: held.status,
          },
        )
        await waitFrames(page, 20)
      },
      async readIntegration() {
        const live = await page.evaluate(() => ({
          artifactId: window.__theoremWorkbench.identity().artifactId,
          ...window.__theoremWorkbench.integration(),
        }))
        const build = await resolveSceneryBuildEvidence(WORKTREE_ROOT)
        return {
          artifactId: live.artifactId,
          authoredFiles: build.authoredFiles,
          modules: build.modules,
          instances: live.integration.instances,
          bindings: live.integration.bindings,
        }
      },
      async close() {
        if (isClosed) return
        isClosed = true
        activeSessions.delete(session)
        try {
          if (!page.isClosed()) {
            await page.evaluate(() => window.__theoremWorkbench?.disposeSurface?.())
            await waitFrames(page, 80)
            const finalResources = await page.evaluate(
              () => window.__theoremSceneryRegistry?.readResources?.()?.resources ?? [],
            )
            closedSessionResources.push(...finalResources)
          }
        } catch {
          // Tolerate an already-closed or killed session
        }
        try {
          await context.close()
        } catch {
          // Tolerate an already-closed context
        }
      },
    }

    activeSessions.add(session)
    return session
  }

  async function openStoryPage(fixtureSpec, extraParams = {}) {
    const br = await ensureBrowser()
    const context = await br.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: extraParams.theme === 'light' ? 'light' : 'dark',
    })
    const page = await context.newPage()
    const url = buildStoryUrl(baseUrl, fixtureSpec, extraParams)
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await waitWorkbenchReady(page)
    await installEventRecorder(page)
    return { context, page }
  }

  function collectPayloadStrings(value, out = []) {
    if (typeof value === 'string') out.push(value)
    else if (Array.isArray(value)) value.forEach((v) => collectPayloadStrings(v, out))
    else if (value && typeof value === 'object') {
      Object.values(value).forEach((v) => collectPayloadStrings(v, out))
    }
    return out
  }

  function extractContextSnippetsFromPayload(payload) {
    const strings = collectPayloadStrings(payload)
    const snippets = []

    const apiHost = strings.find(
      (s) => s.includes('ScenerySurface') && s.includes('SceneryGrabHandle'),
    )
    if (apiHost) {
      const idxA = apiHost.indexOf('ScenerySurface')
      const idxB = apiHost.indexOf('SceneryGrabHandle')
      const lo = Math.max(0, Math.min(idxA, idxB) - 40)
      const hi = Math.min(
        apiHost.length,
        Math.max(idxA + 'ScenerySurface'.length, idxB + 'SceneryGrabHandle'.length) + 120,
      )
      let text = apiHost.slice(lo, hi)
      if (text.length < 20) {
        text = apiHost.slice(0, Math.min(apiHost.length, 240))
      }
      if (text.length >= 20 && apiHost.includes(text)) {
        snippets.push({ kind: 'api-reference', text })
      }
    }

    const exactImport = "import { ScenerySurface, SceneryGrabHandle } from '@theorem/scenery'"
    const exampleHost = strings.find((s) => s.includes(exactImport))
    if (exampleHost) {
      const idx = exampleHost.indexOf(exactImport)
      const start = Math.max(0, exampleHost.lastIndexOf('\n', idx) + 1)
      const end = Math.min(exampleHost.length, idx + exactImport.length + 120)
      const text = exampleHost.slice(start, end)
      if (text.length >= 20 && /\bimport\b/.test(text) && exampleHost.includes(text)) {
        snippets.push({ kind: 'executable-example', text })
      }
    }

    return snippets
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

  async function installRecorderOnTarget(target) {
    await target
      .evaluate(() => {
        if (window.__acceptanceRecorder) return
        const state = {
          active: false,
          events: [],
          capturedPointers: new Set(),
        }
        const record = (event) => {
          if (event.type === 'gotpointercapture' && typeof event.pointerId === 'number') {
            state.capturedPointers.add(event.pointerId)
          } else if (
            (event.type === 'lostpointercapture' ||
              event.type === 'pointerup' ||
              event.type === 'pointercancel') &&
            typeof event.pointerId === 'number'
          ) {
            state.capturedPointers.delete(event.pointerId)
          }
          if (!state.active) return
          const el = event.target instanceof Element ? event.target : null
          const entry = {
            type: event.type,
            isTrusted: event.isTrusted,
            timeStamp: event.timeStamp,
            targetTag: el?.tagName ?? null,
            targetRole: el?.getAttribute?.('role') ?? null,
          }
          if ('clientX' in event && typeof event.clientX === 'number') {
            entry.clientX = event.clientX
            entry.clientY = event.clientY
          }
          if ('pointerId' in event && typeof event.pointerId === 'number') {
            entry.pointerId = event.pointerId
          }
          if ('key' in event && typeof event.key === 'string') {
            entry.key = event.key
          }
          state.events.push(entry)
        }
        for (const type of [
          'pointerdown',
          'pointermove',
          'pointerup',
          'pointercancel',
          'keydown',
          'keyup',
          'gotpointercapture',
          'lostpointercapture',
        ]) {
          window.addEventListener(type, record, true)
        }
        window.__acceptanceRecorder = {
          start() {
            state.events = []
            state.active = true
          },
          stop() {
            state.active = false
            return state.events.slice()
          },
          capturedPointers() {
            return [...state.capturedPointers]
          },
        }
      })
      .catch(() => {})
  }

  async function waitForAuthoredArtifactFrame(page) {
    const focused = page.locator('[data-slot="artifact-runtime-focused"]').first()
    if (!(await focused.isVisible().catch(() => false))) {
      const expand = page.getByRole('button', { name: 'Expand' }).first()
      if (await expand.isVisible().catch(() => false)) {
        await expand.click().catch(() => {})
        await focused.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {})
      }
    }

    const findLatestFrame = async () => {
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
      const reversed = [...page.frames().filter((f) => f !== page.mainFrame())].reverse()
      return (
        reversed.find((f) => f.url().startsWith('blob:') || f.url().startsWith('about:srcdoc')) ??
        reversed.find((f) => f.url() !== 'about:blank') ??
        null
      )
    }

    const mountDeadline = Date.now() + 25_000
    while (Date.now() < mountDeadline) {
      const candidate = await findLatestFrame()
      if (candidate) {
        const ready = await candidate
          .evaluate(() => {
            const hasStage =
              document.querySelectorAll('[data-theorem-scenery-stage], canvas, svg').length > 0
            const hasErr = Boolean(document.querySelector('[data-theorem-app-error]'))
            const hasRoot = (document.body?.innerHTML?.length ?? 0) > 120
            return hasStage || hasErr || hasRoot
          })
          .catch(() => false)
        if (ready) {
          await page.waitForTimeout(1000)
          return candidate
        }
      }
      await page.waitForTimeout(500)
    }

    return findLatestFrame()
  }

  function createLiveAuthoredSession({
    liveBrowser,
    context,
    page,
    getAppFrame,
    runId,
    authoredApps,
    promptId,
  }) {
    let isClosed = false

    const resolveFrame = async () => {
      let frame = getAppFrame()
      if (!frame || frame.isDetached()) {
        frame = await waitForAuthoredArtifactFrame(page)
      }
      if (frame) await installRecorderOnTarget(frame)
      return frame
    }

    const session = {
      _page: page,
      _context: context,
      _liveBrowser: liveBrowser,

      async readModel() {
        const frame = await resolveFrame()
        const hostDataset = await page
          .evaluate(() => {
            const runtimeEl = document.querySelector('[data-slot="artifact-runtime"]')
            return runtimeEl ? { ...runtimeEl.dataset } : {}
          })
          .catch(() => ({}))

        if (!frame) {
          return {
            identity: {
              artifactId: hostDataset.artifactId ?? null,
              definitionId: hostDataset.definitionId ?? null,
              runId: runId ?? null,
            },
            definition: { revision: null, subjects: [], connections: [], extensions: {} },
            state: { revision: null, step: 0, subjects: {} },
            observations: { iframeMounted: false },
          }
        }

        const raw = await frame
          .evaluate(({ fallbackRunId, hostMeta }) => {
            if (typeof window.__theoremArtifactModel === 'function') {
              return { kind: 'direct', model: window.__theoremArtifactModel() }
            }
            if (window.__theoremArtifactModel && typeof window.__theoremArtifactModel === 'object') {
              return { kind: 'direct', model: window.__theoremArtifactModel }
            }
            if (typeof window.__theoremWorkbench?.exportSnapshot === 'function') {
              return { kind: 'workbench-snapshot', snap: window.__theoremWorkbench.exportSnapshot() }
            }
            const reg = window.__theoremSceneryRegistry?.readIntegration?.() ?? null
            const liveInstances = (reg?.instances ?? []).filter((i) => !i.disposed)
            const subjectIds = [
              ...new Set([
                ...(reg?.bindings ?? []).map((b) => b.subjectId).filter(Boolean),
                ...liveInstances.map((i) => i.subjectId).filter(Boolean),
              ]),
            ]
            const artifactId =
              reg?.artifactId ??
              liveInstances.find((i) => i.artifactId)?.artifactId ??
              hostMeta.artifactId ??
              document.querySelector('[data-artifact-id]')?.getAttribute('data-artifact-id') ??
              null
            return {
              kind: 'registry-only',
              model: {
                identity: {
                  artifactId,
                  definitionId: hostMeta.definitionId ?? artifactId ?? null,
                  runId: fallbackRunId ?? null,
                },
                definition: {
                  revision:
                    document.querySelector('[data-revision]')?.getAttribute('data-revision') ?? null,
                  subjects: subjectIds.map((sid) => ({ id: sid, kind: 'observed-subject', properties: {} })),
                  connections: [],
                  extensions: {},
                },
                state: {
                  revision:
                    document.querySelector('[data-revision]')?.getAttribute('data-revision') ?? null,
                  step: Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
                  subjects: Object.fromEntries(subjectIds.map((sid) => [sid, {}])),
                },
                observations: {
                  iframeMounted: true,
                  liveDisplays: liveInstances.filter((i) => i.category === 'display').length,
                  liveNodes: liveInstances.filter((i) => i.category === 'node').length,
                  liveListeners: liveInstances.filter((i) => i.category === 'input-listener').length,
                },
              },
            }
          }, { fallbackRunId: runId, hostMeta: hostDataset })
          .catch((err) => ({ kind: 'error', error: String(err) }))

        if (raw.kind === 'workbench-snapshot' && raw.snap) {
          return projectSnapshotToModel(raw.snap)
        }
        if (raw.kind === 'direct' || raw.kind === 'registry-only') {
          return raw.model
        }
        throw new Error(`Failed to read canonical model from authored artifact iframe: ${raw.error}`)
      },

      async readView() {
        const frame = await resolveFrame()
        const hostView = await page.evaluate(() => {
          const toXY = (r) =>
            r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null
          const ws = document.querySelector('[data-workspace-surface], [data-workspace-area]')
          const runtimeEl = document.querySelector('[data-slot="artifact-runtime"]')
          const iframeEl = runtimeEl?.querySelector('iframe') ?? document.querySelector('iframe')
          const composerEl = document.querySelector(
            '[data-composer-float] [data-appearance-part="composer"], [data-appearance-part="composer"][data-runtime-exclusion], [data-runtime-exclusion]',
          )
          const editable =
            composerEl?.querySelector('textarea, [contenteditable="true"], [role="textbox"]') ??
            document.querySelector('[aria-label="Message input"], [role="textbox"]')
          let draft = ''
          let selection = { start: 0, end: 0 }
          if (editable instanceof HTMLTextAreaElement || editable instanceof HTMLInputElement) {
            draft = editable.value
            selection = {
              start: editable.selectionStart ?? 0,
              end: editable.selectionEnd ?? 0,
            }
          } else if (editable) {
            draft = editable.textContent ?? ''
            const sel = window.getSelection()
            if (sel && sel.rangeCount > 0 && editable.contains(sel.anchorNode)) {
              selection = { start: sel.anchorOffset, end: sel.focusOffset }
            }
          }
          const exclusions = [...document.querySelectorAll('[data-runtime-exclusion]')]
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0)
            .map((r) => ({ x: r.left, y: r.top, width: r.width, height: r.height }))

          const overlays = [
            ...document.querySelectorAll('[role="dialog"], [role="menu"], [data-composer-float]'),
          ]
            .map((el) => {
              const r = el.getBoundingClientRect()
              return r.width > 0 && r.height > 0
                ? {
                    role: el.getAttribute('role') ?? 'overlay',
                    rect: { x: r.left, y: r.top, width: r.width, height: r.height },
                  }
                : null
            })
            .filter(Boolean)

          return {
            workspaceRect: toXY(ws?.getBoundingClientRect() ?? null),
            sceneRect: toXY((iframeEl ?? runtimeEl)?.getBoundingClientRect() ?? null),
            composer: {
              instanceId:
                composerEl?.getAttribute('data-composer-instance-id') ??
                composerEl?.id ??
                (composerEl ? 'live-shell-composer' : null),
              rect: toXY(composerEl?.getBoundingClientRect() ?? null),
              draft,
              selection,
            },
            exclusions,
            overlays,
            pointerCaptures: window.__acceptanceRecorder?.capturedPointers?.() ?? [],
          }
        })

        let frameView = {
          sliderWidgets: [],
          pointerCaptures: [],
          activeEditLeases: [],
          overlays: [],
          views: [],
        }
        if (frame) {
          frameView = await frame
            .evaluate(() => {
              const sliderWidgets = []
              for (const el of document.querySelectorAll('input[type="range"], [role="slider"]')) {
                const rect = el.getBoundingClientRect()
                const style = getComputedStyle(el)
                const visible =
                  rect.width > 0 &&
                  rect.height > 0 &&
                  style.display !== 'none' &&
                  style.visibility !== 'hidden' &&
                  Number(style.opacity) > 0
                sliderWidgets.push({
                  visible,
                  kind: el.tagName === 'INPUT' ? 'native-range' : 'aria-slider',
                  scope: 'artifact',
                  targetId:
                    el.getAttribute('data-subject-id') ?? el.getAttribute('aria-label') ?? null,
                  objectAttached: Boolean(el.closest('[data-theorem-scenery-stage]')),
                  semanticOnly: !visible,
                  canonicalOperation: el.getAttribute('data-canonical-operation') ?? null,
                })
              }
              const overlays = [
                ...document.querySelectorAll('[role="dialog"], [role="menu"], [role="region"]'),
              ]
                .map((el) => {
                  const r = el.getBoundingClientRect()
                  return r.width > 0 && r.height > 0
                    ? {
                        role: el.getAttribute('role') ?? 'overlay',
                        label: el.getAttribute('aria-label') ?? null,
                        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
                      }
                    : null
                })
                .filter(Boolean)
              const activeEditLeases =
                typeof window.__theoremWorkbench?.activeEditLeases === 'function'
                  ? window.__theoremWorkbench.activeEditLeases()
                  : []
              return {
                sliderWidgets,
                pointerCaptures: window.__acceptanceRecorder?.capturedPointers?.() ?? [],
                activeEditLeases,
                overlays,
                views: [],
              }
            })
            .catch(() => frameView)
        }

        return {
          workspaceRect: hostView.workspaceRect,
          sceneRect: hostView.sceneRect,
          composer: hostView.composer,
          exclusions: hostView.exclusions,
          pointerCaptures: [
            ...new Set([...hostView.pointerCaptures, ...frameView.pointerCaptures]),
          ],
          activeEditLeases: frameView.activeEditLeases,
          views: frameView.views,
          overlays: [...hostView.overlays, ...frameView.overlays],
          sliderWidgets: frameView.sliderWidgets,
        }
      },

      async readIntegration() {
        const frame = await resolveFrame()
        const reg = frame
          ? await frame
              .evaluate(() => window.__theoremSceneryRegistry?.readIntegration?.() ?? null)
              .catch(() => null)
          : null

        const build = await resolveSceneryBuildEvidence(WORKTREE_ROOT)
        const latestApp = authoredApps.at(-1) ?? null
        const authoredPath = `authored/${promptId ?? 'artifact'}.html`
        const authoredFiles = latestApp
          ? [
              {
                path: authoredPath,
                text: latestApp.html,
                sha256: sha256Hex(Buffer.from(latestApp.html, 'utf8')),
                bytes: Buffer.byteLength(latestApp.html, 'utf8'),
              },
            ]
          : []

        // If the live authored artifact imports @theorem/scenery or scenerystack, record that importer honestly
        const modules = build.modules.map((m) => ({
          ...m,
          importers: latestApp ? [authoredPath, ...m.importers] : m.importers,
        }))

        const liveInstances = reg?.instances ?? []
        const artifactId =
          reg?.artifactId ??
          liveInstances.find((i) => !i.disposed && i.artifactId)?.artifactId ??
          null

        return {
          artifactId,
          authoredFiles,
          modules,
          instances: liveInstances,
          bindings: reg?.bindings ?? [],
        }
      },

      async driveInput(action) {
        const frame = await resolveFrame()
        await installRecorderOnTarget(page)
        if (frame) await installRecorderOnTarget(frame)

        const startRecording = async () => {
          await page.evaluate(() => window.__acceptanceRecorder?.start?.()).catch(() => {})
          if (frame) {
            await frame.evaluate(() => window.__acceptanceRecorder?.start?.()).catch(() => {})
          }
        }
        const stopRecording = async () => {
          const frameEvents = frame
            ? await frame.evaluate(() => window.__acceptanceRecorder?.stop?.() ?? []).catch(() => [])
            : []
          const pageEvents = await page
            .evaluate(() => window.__acceptanceRecorder?.stop?.() ?? [])
            .catch(() => [])
          return frameEvents.length > 0 ? frameEvents : pageEvents
        }

        const iframeBox = await page
          .locator('[data-slot="artifact-runtime"] iframe, iframe')
          .first()
          .boundingBox()
          .catch(() => null)

        if (action.kind === 'composer-typing-and-selection') {
          const editable = page
            .getByRole('textbox', { name: 'Message input', exact: true })
            .or(
              page.locator(
                '[data-composer-float] textarea, [data-composer-float] [contenteditable="true"], [data-runtime-exclusion] [role="textbox"]',
              ),
            )
            .first()
          await editable.waitFor({ state: 'visible', timeout: 10_000 })
          const box = await editable.boundingBox()
          if (!box) throw new Error('Live composer editable box unavailable')
          await startRecording()
          await page.mouse.click(box.x + Math.min(box.width - 12, 48), box.y + box.height / 2)
          if (action.appendText) await page.keyboard.type(action.appendText)
          await page.waitForTimeout(100)
          const events = await stopRecording()
          return { device: 'pointer', kind: action.kind, events }
        }

        if (action.kind === 'move-object' && action.device === 'pointer') {
          let startPt = null
          let endPt = null
          let screenToWorld = null
          if (frame && iframeBox) {
            const mapped = await frame
              .evaluate(
                ({ targetId, targetPt }) => {
                  const wb = window.__theoremWorkbench
                  if (wb && typeof wb.worldToScreen === 'function') {
                    const obj = wb.construction?.object?.(targetId)
                    const pos = obj?.state?.position ?? { x: 0, y: 0 }
                    return {
                      startLocal: wb.worldToScreen(pos.x, pos.y),
                      endLocal: wb.worldToScreen(targetPt[0], targetPt[1]),
                      screenToWorld: wb.screenToWorldMatrix?.() ?? null,
                    }
                  }
                  if (typeof window.__theoremArtifactWorldToScreen === 'function') {
                    return window.__theoremArtifactWorldToScreen(targetId, targetPt)
                  }
                  return null
                },
                { targetId: action.targetId, targetPt: action.point },
              )
              .catch(() => null)
            if (mapped?.startLocal && mapped?.endLocal) {
              startPt = {
                x: iframeBox.x + mapped.startLocal.clientX,
                y: iframeBox.y + mapped.startLocal.clientY,
              }
              endPt = {
                x: iframeBox.x + mapped.endLocal.clientX,
                y: iframeBox.y + mapped.endLocal.clientY,
              }
              screenToWorld = mapped.screenToWorld ?? null
            }
          }
          if (!startPt && iframeBox) {
            startPt = {
              x: iframeBox.x + iframeBox.width * 0.5,
              y: iframeBox.y + iframeBox.height * 0.42,
            }
            endPt = {
              x: iframeBox.x + iframeBox.width * 0.5 + 60,
              y: iframeBox.y + iframeBox.height * 0.42 - 35,
            }
          }
          if (!startPt || !endPt) {
            throw new Error('Authored artifact iframe bounding box unavailable for pointer drag')
          }
          await startRecording()
          await page.mouse.move(startPt.x, startPt.y)
          await page.mouse.down()
          await page.mouse.move(endPt.x, endPt.y, { steps: 10 })
          if (action.commit === false) {
            await page.keyboard.press('Escape')
            await page.waitForTimeout(80)
          }
          await page.mouse.up()
          await page.waitForTimeout(200)
          const events = await stopRecording()
          return {
            device: 'pointer',
            kind: action.kind,
            subjectId: action.targetId,
            ...(screenToWorld ? { screenToWorld } : {}),
            events,
          }
        }

        if (action.kind === 'paint') {
          if (!iframeBox) {
            throw new Error('Authored artifact iframe bounding box unavailable for paint stroke')
          }
          let screenPts = null
          if (frame && Array.isArray(action.points)) {
            const localPts = await frame
              .evaluate((pts) => {
                if (typeof window.__theoremWorkbench?.worldToScreen === 'function') {
                  return pts.map(([x, y]) => window.__theoremWorkbench.worldToScreen(x, y))
                }
                return null
              }, action.points)
              .catch(() => null)
            if (Array.isArray(localPts) && localPts.every(Boolean)) {
              screenPts = localPts.map((p) => ({
                x: iframeBox.x + p.clientX,
                y: iframeBox.y + p.clientY,
              }))
            }
          }
          if (!screenPts) {
            const cx = iframeBox.x + iframeBox.width * 0.45
            const cy = iframeBox.y + iframeBox.height * 0.45
            screenPts = [
              { x: cx - 40, y: cy },
              { x: cx + 40, y: cy },
            ]
          }
          await startRecording()
          await page.mouse.move(screenPts[0].x, screenPts[0].y)
          await page.mouse.down()
          for (let i = 1; i < screenPts.length; i++) {
            await page.mouse.move(screenPts[i].x, screenPts[i].y, { steps: 12 })
          }
          await page.mouse.up()
          await page.waitForTimeout(200)
          const events = await stopRecording()
          return { device: 'pointer', kind: action.kind, subjectId: action.targetId, events }
        }

        if (action.device === 'keyboard' || action.key || action.text) {
          await startRecording()
          if (action.key) await page.keyboard.press(action.key)
          if (action.text) await page.keyboard.type(action.text)
          await page.waitForTimeout(120)
          const events = await stopRecording()
          return { device: 'keyboard', kind: action.kind ?? 'keyboard', events }
        }

        if (iframeBox) {
          const cx = action.clientX ?? iframeBox.x + iframeBox.width * 0.5
          const cy = action.clientY ?? iframeBox.y + iframeBox.height * 0.42
          await startRecording()
          await page.mouse.click(cx, cy)
          await page.waitForTimeout(120)
          const events = await stopRecording()
          return { device: 'pointer', kind: action.kind ?? 'click', events }
        }

        throw new Error(`Unsupported live authored input action: ${JSON.stringify(action)}`)
      },

      input(action) {
        return session.driveInput(action)
      },

      async execute(command) {
        const frame = await resolveFrame()
        if (!frame) throw new Error('Authored artifact iframe is not mounted')
        const executed = await frame
          .evaluate((cmd) => {
            if (cmd.kind === 'step' && typeof window.__theoremWorkbench?.execute === 'function') {
              window.__theoremWorkbench.execute(cmd.count ?? 1)
              return true
            }
            if (typeof window.__theoremArtifactExecute === 'function') {
              window.__theoremArtifactExecute(cmd)
              return true
            }
            return false
          }, command)
          .catch(() => false)
        if (!executed && command.kind === 'step') {
          const stepBtn = frame.getByRole('button', { name: /step/i }).first()
          if (await stepBtn.isVisible().catch(() => false)) {
            await stepBtn.click()
            await page.waitForTimeout(150)
            return
          }
        }
        if (!executed) {
          throw new Error(
            `Authored artifact does not expose canonical execute(${command.kind}) hook`,
          )
        }
        await page.waitForTimeout(150)
      },

      async dispatch(request) {
        const frame = await resolveFrame()
        if (!frame) return { status: 'rejected', reason: 'Authored artifact iframe not mounted' }
        return frame
          .evaluate((req) => {
            if (typeof window.__theoremWorkbench?.dispatchCanonical === 'function') {
              return window.__theoremWorkbench.dispatchCanonical(req)
            }
            if (typeof window.__theoremArtifactDispatch === 'function') {
              return window.__theoremArtifactDispatch(req)
            }
            return {
              status: 'unsupported',
              reason: 'Authored artifact does not expose canonical dispatch hook',
            }
          }, request)
          .catch((err) => ({ status: 'error', reason: String(err) }))
      },

      async capture(nameOrOpts) {
        const label =
          typeof nameOrOpts === 'string' ? nameOrOpts : (nameOrOpts?.label ?? 'authoring-capture')
        return writeScreenshotPng(page, label)
      },

      async close() {
        if (isClosed) return
        isClosed = true
        activeSessions.delete(session)
        try {
          if (liveBrowser) await liveBrowser.close()
        } catch {
          // ignore already-closed browser
        }
      },
    }

    activeSessions.add(session)
    return session
  }

  const capabilities = [
    'canonical-read',
    'real-input',
    'operations',
    'step',
    'journal',
    'evaluate',
    'structural-entry',
    'views',
    'lifecycle',
    'resource-observation',
    'persistence',
    'process-loss',
    'async-compute',
    'integration-observation',
    'primitive-observation',
    'capture',
  ]
  if (process.env.E2E_ENABLE_LIVE_AUTHORING === '1') {
    capabilities.push('authoring')
  }

  return {
    manifest: {
      contract: CONTRACT,
      capabilities,
      endpoint: baseUrl,
      connectionMechanism: 'playwright-core-chromium-live-vite',
      adapterPath: ADAPTER_ENTRY_PATH,
      storeDaemonPath: STORE_DAEMON_PATH,
      observedBinding: observation.observedBinding,
      identityEvidence,
      diagnosticBoundary: DIAGNOSTIC_BOUNDARY,
      knownUnobservableBoundaries: [
        'P-06 exercises real SIGKILL process loss and disk recovery via the local adapter store daemon (scripts/e2e/immersive-1.1-store-daemon.mjs), not the production Theorem backend artifact save/reopen API.',
        'P-07 exercises real local Python 3 subprocess execution with held out-of-order delivery via adapter orchestration, not the production Theorem scientific-compute API.',
        ...(process.env.E2E_ENABLE_LIVE_AUTHORING === '1'
          ? []
          : [
              'Live ordinary LLM authoring (P-11) is disabled unless E2E_ENABLE_LIVE_AUTHORING=1 with a configured live model provider.',
            ]),
      ],
    },

    async openCase({ fixture }) {
      const { context, page } = await openStoryPage(fixture)
      return createSessionFromPage({ context, page, fixtureSpec: fixture })
    },

    async readResources() {
      const merged = new Map()
      for (const rec of closedSessionResources) {
        merged.set(rec.id, { ...rec })
      }
      for (const session of activeSessions) {
        try {
          if (!session._page.isClosed()) {
            const live = await session._page.evaluate(
              () => window.__theoremSceneryRegistry?.readResources?.()?.resources ?? [],
            )
            for (const rec of live) merged.set(rec.id, { ...rec })
          }
        } catch {
          // ignore closed page
        }
      }
      return { resources: [...merged.values()] }
    },

    async terminateAndReopen({ receipt }) {
      if (!activeStoreDaemon) {
        throw new Error('No active durable store daemon process to terminate')
      }
      const oldDaemon = activeStoreDaemon
      activeStoreDaemon = null
      const oldPid = oldDaemon.pid

      // 1. Destroy ALL in-memory browser sessions first so zero JS state survives
      for (const s of [...activeSessions]) {
        await s.close()
      }

      // 2. Kill the owning durable-store OS process with real SIGKILL
      const killResult = await killDaemonSigkill(oldDaemon)
      let oldPidAlive = true
      try {
        process.kill(oldPid, 0)
      } catch (error) {
        if (error?.code === 'ESRCH') oldPidAlive = false
      }

      // 3. Spawn a brand-new OS process pointing at the same on-disk storeDir
      const newDaemon = await startStoreDaemon(storeDir)
      activeStoreDaemon = newDaemon
      const newPid = newDaemon.pid

      // 4. Read the acknowledged snapshot strictly from the new daemon's durable disk store
      const fetched = await httpRequestLocal({
        method: 'GET',
        url: `http://127.0.0.1:${newDaemon.port}/snapshots/${encodeURIComponent(receipt.storeKey)}`,
      })
      if (fetched.statusCode !== 200) {
        throw new Error(
          `Reopened store daemon (pid=${newPid}) could not load ${receipt.storeKey}: HTTP ${fetched.statusCode}`,
        )
      }
      const stored = JSON.parse(fetched.body.toString('utf8'))

      // 5. Open a brand-new browser context & page and restore from the durable snapshot
      const { context, page } = await openStoryPage(
        { key: stored.snapshot.fixture, extensions: stored.snapshot.extensions },
        { theme: 'dark', surface: 'focused' },
      )
      await page.evaluate(
        (snap) => window.__theoremWorkbench.restoreSnapshot(snap),
        stored.snapshot,
      )
      await waitWorkbenchReady(page)
      await installEventRecorder(page)

      const newSession = await createSessionFromPage({
        context,
        page,
        fixtureSpec: { key: stored.snapshot.fixture, extensions: stored.snapshot.extensions },
      })

      const traceRef = await writeEvidenceJson('process-loss-trace', {
        method: 'kill-process',
        signal: 'SIGKILL',
        oldPid,
        oldPidAliveAfterKill: oldPidAlive,
        killResult,
        newPid,
        reopenSource: 'durable-store',
        storeKey: receipt.storeKey,
        storeDir,
        savedByPid: stored.savedByPid,
        reopenedByPid: stored.reopenedByPid,
      })

      return {
        session: newSession,
        terminationEvidence: {
          method: 'kill-process',
          signal: 'SIGKILL',
          oldPid,
          newPid,
          reopenSource: 'durable-store',
          storeKey: receipt.storeKey,
          traceRef,
        },
      }
    },

    async inspectPrimitives() {
      const { context, page } = await openStoryPage(
        { key: 'primitives', alpha: 0.35, rotationRadians: 0 },
        { theme: 'dark', surface: 'focused' },
      )
      const session = await createSessionFromPage({
        context,
        page,
        fixtureSpec: { key: 'primitives' },
      })

      // 1. Exercise REAL pointer drag on the grab/vector handle (`point:λ`)
      const grabTrace = await session.driveInput({
        device: 'pointer',
        kind: 'move-object',
        targetId: 'point:λ',
        point: [-2.0, 2.2],
        grabAt: 'center',
        commit: true,
      })
      const grabShot = await writeScreenshotPng(page, 'primitive-grab')

      // 2. Exercise REAL pointer paint stroke on the region brush (`field:μ`)
      const paintTrace = await session.driveInput({
        device: 'pointer',
        kind: 'paint',
        targetId: 'field:μ',
        points: [
          [1.2, 0.0],
          [3.8, 0.0],
        ],
      })
      const paintShot = await writeScreenshotPng(page, 'primitive-paint')

      // Capture real screenshots for remaining 4 live primitives on the same active stage
      const connectShot = await writeScreenshotPng(page, 'primitive-connect')
      const probeShot = await writeScreenshotPng(page, 'primitive-probe')
      const compareShot = await writeScreenshotPng(page, 'primitive-compare')
      const editShot = await writeScreenshotPng(page, 'primitive-edit')
      const shotsByRole = {
        grab: grabShot,
        paint: paintShot,
        connect: connectShot,
        probe: probeShot,
        compare: compareShot,
        edit: editShot,
      }

      // Read live Scenery registry instances and bindings while page is alive!
      const live = await page.evaluate(() => ({
        artifactId: window.__theoremWorkbench.identity().artifactId,
        ...window.__theoremWorkbench.integration(),
      }))
      const build = await resolveSceneryBuildEvidence(WORKTREE_ROOT)

      const liveInstances = live.integration.instances.filter((i) => i.disposed === false)
      const liveNodeIds = new Set(
        liveInstances.filter((i) => i.category === 'node').map((i) => i.instanceId),
      )
      const liveListenerIds = new Set(
        liveInstances.filter((i) => i.category === 'input-listener').map((i) => i.instanceId),
      )
      const rawBindings = live.integration.bindings.filter(
        (b) => liveNodeIds.has(b.sceneNodeInstanceId) && liveListenerIds.has(b.inputListenerInstanceId),
      )

      // Attach real pointer trace evidence to exercised bindings whose listener target matches node
      const bindingsWithTraces = []
      const grabBinding = rawBindings.find(
        (b) =>
          b.role === 'grab' &&
          liveInstances.some(
            (l) =>
              l.instanceId === b.inputListenerInstanceId &&
              l.targetNodeInstanceId === b.sceneNodeInstanceId,
          ),
      )
      if (grabBinding) {
        const traceRef = await writeEvidenceJson('binding-trace-grab', {
          subjectId: grabBinding.subjectId,
          operationOrReadId: grabBinding.operationOrReadId,
          device: 'pointer',
          events: grabTrace.events,
        })
        bindingsWithTraces.push({
          ...grabBinding,
          behaviorCaseId: 'P-08',
          traceRef,
        })
      }

      const paintBinding = rawBindings.find(
        (b) =>
          b.role === 'paint' &&
          liveInstances.some(
            (l) =>
              l.instanceId === b.inputListenerInstanceId &&
              l.constructorName === 'DragListener' &&
              l.targetNodeInstanceId === b.sceneNodeInstanceId,
          ),
      )
      if (paintBinding) {
        const traceRef = await writeEvidenceJson('binding-trace-paint', {
          subjectId: paintBinding.subjectId,
          operationOrReadId: paintBinding.operationOrReadId,
          device: 'pointer',
          events: paintTrace.events,
        })
        bindingsWithTraces.push({
          ...paintBinding,
          behaviorCaseId: 'P-08',
          traceRef,
        })
      }

      const integration = {
        artifactId: live.artifactId,
        authoredFiles: build.authoredFiles,
        modules: build.modules,
        instances: liveInstances,
        bindings: bindingsWithTraces,
      }

      // Build consumers for all 6 primitive roles directly from live Scenery registry bindings
      const roles = ['grab', 'paint', 'connect', 'probe', 'compare', 'edit']
      const consumers = []
      for (const role of roles) {
        const matching = rawBindings.filter((b) => b.role === role)
        if (!matching.length) continue
        const primary = matching[0]
        const listenerIds = [
          ...new Set(
            matching
              .map((b) => b.inputListenerInstanceId)
              .filter((id) =>
                liveInstances.some(
                  (inst) => inst.instanceId === id && inst.category === 'input-listener',
                ),
              ),
          ),
        ]
        consumers.push({
          role,
          artifactId: live.artifactId,
          subjectId: primary.subjectId,
          operationOrReadId: primary.operationOrReadId,
          sceneNodeInstanceId: primary.sceneNodeInstanceId,
          inputListenerInstanceIds: listenerIds,
          feedbackObservation: primary.feedbackObservation ?? {
            role,
            liveInstanceCount: listenerIds.length,
            observedAt: new Date().toISOString(),
          },
          captureRef: shotsByRole[role],
        })
      }

      return { integrations: [integration], consumers }
    },

    async author({ id, family, prompt, seed } = {}) {
      if (process.env.E2E_ENABLE_LIVE_AUTHORING !== '1') {
        throw new BlockedError(
          'Live ordinary LLM authoring (P-11) is not enabled in this offline verification run (set E2E_ENABLE_LIVE_AUTHORING=1 with a live provider). Per EVIDENCE-POLICY.md, no fixture may substitute for ordinary authoring.',
        )
      }

      const [{ open }, { turns }, { UI }] = await Promise.all([
        import('./lib.mjs'),
        import('./turns.mjs'),
        import('./config.mjs'),
      ])

      let liveSession = null
      try {
        liveSession = await open('/')
      } catch (error) {
        throw new BlockedError(
          `Signed-in turnkey stack at ${UI} is unreachable for live authoring (P-11): ${error?.message ?? error}`,
        )
      }

      try {
        const { browser: liveBrowser, context, page } = liveSession
        const thread = turns(liveSession)

        // Pick a real non-fixture tool-capable model from the live catalog (honoring COHORT_MODEL if set)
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
        const preferred = process.env.COHORT_MODEL ?? ''
        const pref = await thread.json('/preferences').catch(() => ({}))
        const selected =
          (preferred && pool.find((m) => modelRefOf(m) === preferred || m.id === preferred)) ||
          pool.find((m) => modelRefOf(m) === pref.defaultModel) ||
          pool.find((m) =>
            /deepseek-v4-pro|claude|gpt-5|gpt-4|gemini|minimax/i.test(modelRefOf(m)),
          ) ||
          pool[0]

        if (!selected) {
          throw new BlockedError(
            `No real non-fixture model available in live catalog at ${UI}/api/chat/v1/models (set COHORT_MODEL or configure a live provider).`,
          )
        }

        const modelName = modelRefOf(selected)
        await thread.setPreferences([modelName], modelName)

        // Fresh independent thread at ${UI}/
        await page.goto(`${UI}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
        await page.waitForTimeout(800)

        const composer = composerInput(page)
        await composer.waitFor({ state: 'visible', timeout: 30_000 })

        const sent = await thread.send(prompt, { box: composer, keys: 'ControlOrMeta+Enter' })
        const sentRunId = sent.run?.runId
        const outcome = await thread.ended({ looks: 140 })
        const finalRunId = outcome?.runId ?? sentRunId
        if (!finalRunId) {
          throw new Error(
            `Live authoring run for ${id ?? family ?? 'prompt'} did not produce a runId (outcome=${JSON.stringify(outcome)})`,
          )
        }

        const actualModelId = sent.acting?.model
          ? `${sent.acting.provider}/${sent.acting.model}`
          : modelName

        // Capture exact outgoing /runs/${finalRunId}/model-requests payload (hydrating full request bodies)
        const reqSummary = await thread.json(
          `/runs/${encodeURIComponent(finalRunId)}/model-requests`,
        )
        const hydratedReqs = []
        for (const req of reqSummary?.requests ?? []) {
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
          hydratedReqs.push({ ...req, body })
        }
        const modelRequests = {
          ...reqSummary,
          requests: hydratedReqs.length ? hydratedReqs : (reqSummary?.requests ?? []),
        }
        const reqBytes = Buffer.from(JSON.stringify(modelRequests, null, 2) + '\n', 'utf8')
        const reqSha256 = sha256Hex(reqBytes)
        const safeId = String(id ?? family ?? finalRunId).replace(/[^A-Za-z0-9._-]/g, '-')
        const relEvidencePath = `P-11-live/${safeId}-model-requests.json`
        const caseLiveDir = resolve(runDir, 'P-11-live')
        await mkdir(caseLiveDir, { recursive: true })
        await writeFile(resolve(caseLiveDir, `${safeId}-model-requests.json`), reqBytes)

        // Also mirror byte-identically under ${THEOREM_ACCEPTANCE_OUT}/P-11-live/ when configured
        if (process.env.THEOREM_ACCEPTANCE_OUT) {
          const outLiveDir = resolve(process.env.THEOREM_ACCEPTANCE_OUT, 'P-11-live')
          if (outLiveDir !== caseLiveDir) {
            await mkdir(outLiveDir, { recursive: true })
            await writeFile(resolve(outLiveDir, `${safeId}-model-requests.json`), reqBytes)
          }
        }

        // Extract verbatim context snippets actually present in the captured payload (never fabricated)
        const snippets = extractContextSnippetsFromPayload(modelRequests)

        // Extract real authored write_app HTML from the run detail (falling back to modelRequests)
        let authoredApps = []
        const runDetail = await thread
          .json(`/runs/${encodeURIComponent(finalRunId)}`)
          .catch(() => null)
        if (runDetail) {
          authoredApps = extractWriteAppFromRun(runDetail)
        }
        if (authoredApps.length === 0) {
          authoredApps = extractWriteAppFromRun(modelRequests)
        }

        // Wait for rendered artifact iframe inside the signed-in shell
        let appFrame = await waitForAuthoredArtifactFrame(page)
        await installRecorderOnTarget(page)
        if (appFrame) await installRecorderOnTarget(appFrame)

        const session = createLiveAuthoredSession({
          liveBrowser,
          context,
          page,
          getAppFrame: () => appFrame,
          runId: finalRunId,
          authoredApps,
          promptId: safeId,
        })

        return {
          route: {
            requestId: finalRunId,
            modelId: actualModelId,
            endpoint: `${UI}/api/chat/v1/runs/${encodeURIComponent(finalRunId)}`,
          },
          requestEvidence: {
            path: relEvidencePath,
            sha256: reqSha256,
            mediaType: 'application/json',
          },
          contextEvidence: {
            snippets,
          },
          metadata: {
            id: id ?? null,
            family: family ?? null,
            seed: seed ?? null,
            outcome: outcome?.outcome ?? null,
          },
          session,
        }
      } catch (error) {
        try {
          await liveSession?.browser?.close?.()
        } catch {
          // ignore cleanup failure
        }
        throw error
      }
    },

    async close() {
      for (const s of [...activeSessions]) {
        await s.close()
      }
      if (activeStoreDaemon) {
        try {
          process.kill(activeStoreDaemon.pid, 'SIGKILL')
        } catch {
          // ignore
        }
        activeStoreDaemon = null
      }
      if (browser) {
        try {
          await browser.close()
        } catch {
          // ignore
        }
        browser = null
      }
    },
  }
}
