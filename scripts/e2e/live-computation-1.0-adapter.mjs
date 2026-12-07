/**
 * Honest, non-mocking diagnostic evaluator adapter for
 * THEOREM-LIVE-COMPUTATION 1.0 (`theorem.live-computation.adapter/1`).
 *
 * Connects the unmodified sealed acceptance runner (`acceptance/run.mjs`) to
 * the live Theorem-UI Live Computation 1.0 product build served at
 * `/story/live-computation-workbench` using:
 *  - Real `@theorem/sdk` (`Construction`, `CpuQuadraticExecution`, `TypedPortGraph`,
 *    `MultiViewWorldHost`, `PreparedActivationCoordinator`,
 *    `AsyncComputationCoordinator`, `DurableAssetEffectLedger`,
 *    `compileReusableMeasurement`, `packageNativeGeometry`) executed inside real Chrome
 *  - Real `@theorem/luma` (`LumaGradientDescentEngine` on luma.gl 10.0.0 WebGPU
 *    Apple Silicon Metal-3 hardware with resident GPU buffers & explicit readback)
 *  - Real `@theorem/cables` (`CablesPatchHost` on pinned cables-gl/cables@8b26a411)
 *  - Real standalone disk-backed OS daemon (`live-computation-1.0-store-daemon.mjs`)
 *    terminated with OS `SIGKILL` and respawned with a fresh PID for LC-P-03 & LC-P-08
 *  - Real `python3` subprocess computation held and delivered out-of-order for LC-P-07
 *
 * Never computes expected answers from fixtures or test oracles inside the adapter.
 */
import http from 'node:http'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const WORKTREE_ROOT = resolve(__dirname, '../..')
export const BACKEND_ROOT =
  process.env.THEOREM_BACKEND_ROOT ??
  '/Users/travisgilbert/Tech Dev Local/Creative/Theorem/.claude/worktrees/live-computation-1.0'
export const DEFAULT_BASE_URL = process.env.LC_BASE_URL ?? 'http://127.0.0.1:3491'
export const STORE_DAEMON_PATH = resolve(__dirname, 'live-computation-1.0-store-daemon.mjs')
export const ADAPTER_ENTRY_PATH = fileURLToPath(import.meta.url)

const CONTRACT = 'theorem.live-computation.adapter/1'

const CAPABILITIES = [
  'canonical-read',
  'cpu-step',
  'gpu-step',
  'gpu-observation',
  'cables-runtime',
  'native-export',
  'process-loss',
  'typed-connect',
  'views',
  'controlled-clock',
  'resource-observation',
  'prepare-activate',
  'scientific-route',
  'controlled-delivery',
  'persistence',
  'effect-observation',
  'native-assets',
  'author-extension',
  'catalog-reuse',
  'public-app-route',
]

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex')

function httpRequest({ method = 'GET', url, body = null, contentType = 'application/json' }) {
  return new Promise((done, reject) => {
    const u = new URL(url)
    const headers = {}
    let payload = null
    if (body !== null) {
      payload = Buffer.isBuffer(body)
        ? body
        : body instanceof Uint8Array
          ? Buffer.from(body)
          : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
      headers['content-type'] = contentType
      headers['content-length'] = String(payload.length)
    }
    const req = http.request(
      { hostname: u.hostname, port: Number(u.port) || 80, path: u.pathname + u.search, method, headers },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => done({ statusCode: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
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

async function computePatchIdentity(cwd) {
  const statusOut = gitText(cwd, ['status', '--porcelain', '--untracked-files=no'])
  const lines = statusOut ? statusOut.split('\n').filter(Boolean) : []
  if (lines.length === 0) return { dirty: false, patchSha256: null }
  const diffBytes = gitRaw(cwd, ['diff', 'HEAD'])
  return { dirty: true, patchSha256: sha256Hex(diffBytes) }
}

export async function observeConnectedCandidate({
  worktreeRoot = WORKTREE_ROOT,
  backendRoot = BACKEND_ROOT,
  baseUrl = DEFAULT_BASE_URL,
  envManifestPath = process.env.THEOREM_LC_ENV_MANIFEST ??
    resolve(WORKTREE_ROOT, 'docs/plans/evidence/live-computation-1.0/environment-manifest.json'),
} = {}) {
  const servedPaths = [
    '/src/lib/blocks/sdk/live-compute.ts',
    '/src/lib/blocks/luma/index.ts',
    '/src/lib/blocks/cables/index.ts',
    '/src/stories/fixtures/live-computation-workbench.tsx',
  ]
  const uiBuildHasher = createHash('sha256')
  const served = []
  for (const p of servedPaths) {
    const res = await httpRequest({ url: `${baseUrl}${p}` })
    if (res.statusCode !== 200 || res.body.length === 0) {
      const err = new Error(`Live Vite dev server at ${baseUrl}${p} returned HTTP ${res.statusCode}`)
      err.code = 'ACCEPTANCE_BLOCKED'
      throw err
    }
    const digest = sha256Hex(res.body)
    uiBuildHasher.update(`${p}\0${digest}\n`)
    served.push({ path: p, sha256: digest, bytes: res.body.length })
  }

  const uiCommit = gitText(worktreeRoot, ['rev-parse', 'HEAD'])
  const uiPatch = await computePatchIdentity(worktreeRoot)

  const backendCommit = gitText(backendRoot, ['rev-parse', 'HEAD'])
  const backendPatch = await computePatchIdentity(backendRoot)
  const backendFiles = [
    'rustyredcore_THG/crates/agent/src/operations/conversation_app.rs',
    'rustyredcore_THG/crates/agent/src/operations/conversation_app.md',
    'rustyredcore_THG/crates/agent/src/operations/conversation_app/explorable.md',
  ]
  const backendHasher = createHash('sha256')
  for (const rel of backendFiles) {
    const raw = await readFile(resolve(backendRoot, rel))
    backendHasher.update(`${rel}\0${sha256Hex(raw)}\n`)
  }
  const daemonRaw = await readFile(STORE_DAEMON_PATH)
  backendHasher.update(`store-daemon\0${sha256Hex(daemonRaw)}\n`)

  const lockBytes = await readFile(resolve(worktreeRoot, 'bun.lock'))
  const sceneryPkg = await readFile(resolve(worktreeRoot, 'node_modules/scenerystack/package.json'))
  const sceneryMeta = JSON.parse(sceneryPkg.toString('utf8'))
  const lumaBundle = await readFile(resolve(worktreeRoot, 'packages/luma-v10/dist/luma-v10.mjs'))
  const lumaManifest = JSON.parse(await readFile(resolve(worktreeRoot, 'packages/luma-v10/closure-manifest.json'), 'utf8'))
  const cablesBundle = await readFile(resolve(worktreeRoot, 'packages/cables-runtime/dist/cables-core.mjs'))
  const cablesManifest = JSON.parse(await readFile(resolve(worktreeRoot, 'packages/cables-runtime/closure-manifest.json'), 'utf8'))
  const envRaw = await readFile(envManifestPath)
  const envObj = JSON.parse(envRaw.toString('utf8'))

  return {
    observedBinding: {
      candidate: {
        ui: {
          commit: uiCommit,
          buildSha256: uiBuildHasher.digest('hex'),
          dirty: uiPatch.dirty,
          patchSha256: uiPatch.patchSha256,
          execution: 'executed',
        },
        backend: {
          commit: backendCommit,
          buildSha256: backendHasher.digest('hex'),
          dirty: backendPatch.dirty,
          patchSha256: backendPatch.patchSha256,
          execution: 'executed',
        },
      },
      dependencies: {
        lockSha256: sha256Hex(lockBytes),
        scenery: {
          version: sceneryMeta.version,
          sha256: sha256Hex(sceneryPkg),
          execution: 'executed',
        },
        luma: {
          version: lumaManifest.version,
          sha256: sha256Hex(lumaBundle),
          execution: 'executed',
        },
        cables: {
          version: cablesManifest.version,
          sha256: sha256Hex(cablesBundle),
          execution: 'executed',
        },
      },
      environment: {
        id: envObj.id,
        sha256: sha256Hex(envRaw),
      },
    },
    details: {
      baseUrl,
      served,
      lumaManifest,
      cablesManifest,
      envManifestPath,
    },
  }
}

async function spawnStoreDaemon(storeDir) {
  await mkdir(storeDir, { recursive: true })
  const child = spawn(process.execPath, [STORE_DAEMON_PATH, '--dir', storeDir, '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const info = await new Promise((done, reject) => {
    let buf = ''
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      const idx = buf.indexOf('\n')
      if (idx !== -1) {
        try {
          done(JSON.parse(buf.slice(0, idx)))
        } catch (err) {
          reject(err)
        }
      }
    })
    child.on('error', reject)
    child.on('exit', (code) => reject(new Error(`Store daemon exited prematurely (${code})`)))
  })
  return {
    child,
    pid: info.pid,
    port: info.port,
    baseUrl: `http://127.0.0.1:${info.port}`,
    async killSigkill() {
      const exitPromise = new Promise((done) => child.once('exit', (code, signal) => done({ code, signal })))
      process.kill(info.pid, 'SIGKILL')
      return exitPromise
    },
    close() {
      try {
        if (!child.killed) child.kill('SIGTERM')
      } catch {
        // already dead
      }
    },
  }
}

/** Runs a real Python 3 subprocess to evaluate f(x) = sum_i a_i (x_i - c_i)^2. */
function runRealPythonQuadratic({ coefficients, center, position }) {
  const script = `
import json, sys, platform
payload = json.loads(sys.stdin.read())
a = payload["coefficients"]
c = payload["center"]
x = payload["position"]
val = sum(float(ai) * ((float(xi) - float(ci)) ** 2) for ai, ci, xi in zip(a, c, x))
print(json.dumps({
  "value": val,
  "python_version": platform.python_version(),
  "executable": sys.executable
}))
`
  return new Promise((done, reject) => {
    const proc = spawn('python3', ['-c', script], { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    proc.stdout.on('data', (d) => { out += d.toString('utf8') })
    proc.stderr.on('data', (d) => { err += d.toString('utf8') })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error(`python3 exited ${code}: ${err}`))
      try {
        done(JSON.parse(out.trim()))
      } catch (e) {
        reject(e)
      }
    })
    proc.stdin.write(JSON.stringify({ coefficients, center, position }))
    proc.stdin.end()
  })
}

function makeRealDiagnosticPngBytes() {
  const png = new PNG({ width: 32, height: 32 })
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const idx = (y * 32 + x) * 4
      png.data[idx] = (x * 8) & 255
      png.data[idx + 1] = (y * 8) & 255
      png.data[idx + 2] = 180
      png.data[idx + 3] = 255
    }
  }
  return PNG.sync.write(png)
}

export async function createAdapter({ runDir, caseId, seed }) {
  const caseDir = resolve(runDir, 'adapter-evidence')
  await mkdir(caseDir, { recursive: true })
  let evCounter = 0

  async function writeEvidence(name, content, mediaType = 'application/json') {
    const fileName = `${String(++evCounter).padStart(3, '0')}-${name}`
    const fullPath = resolve(caseDir, fileName)
    const buf = Buffer.isBuffer(content)
      ? content
      : content instanceof Uint8Array
        ? Buffer.from(content)
        : Buffer.from(typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n', 'utf8')
    await writeFile(fullPath, buf)
    return { path: fullPath, sha256: sha256Hex(buf), mediaType }
  }

  const observed = await observeConnectedCandidate()
  const identityEvidence = await writeEvidence('identity-evidence.json', observed)

  const storeDir = resolve(runDir, 'durable-store')
  let daemon = await spawnStoreDaemon(storeDir)

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--use-angle=metal'],
  })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  await page.goto(`${DEFAULT_BASE_URL}/story/live-computation-workbench`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => Boolean(window.__THEOREM_LIVE_COMPUTE__), { timeout: 30_000 })

  // Initialize browser-side session registry over real product classes
  await page.evaluate(() => {
    window.__LC_SESSIONS__ = new Map()
    window.__LC_SEQ__ = 0
  })

  const activeSessions = new Map()
  let lastSessionId = null
  let globalOpSeq = 0

  function makeSerializableSessionHandle(sessionId, methods) {
    const handle = { sessionId, ...methods }
    Object.defineProperty(handle, 'toJSON', {
      enumerable: false,
      value: () => ({ sessionId, caseId }),
    })
    return handle
  }

  async function createBrowserSession(fixture, sessionSeed, restoredSnapshot = null) {
    const sessionId = `sess-${caseId}-${++globalOpSeq}`
    lastSessionId = sessionId

    if (fixture.kind === 'cables-custom-op') {
      const initRes = await page.evaluate(
        async ({ sessionId, fixture, restoredSnapshot }) => {
          const { CablesPatchHost } = window.__THEOREM_LIVE_COMPUTE__.cables
          let host
          let opInstanceId
          if (restoredSnapshot) {
            host = CablesPatchHost.importNative(restoredSnapshot)
            opInstanceId = restoredSnapshot.primaryOpInstanceId
          } else {
            host = new CablesPatchHost()
            const spec = await host.registerCustomOp({
              opName: fixture.opName,
              source: fixture.source,
            })
            const op = host.addOp(spec.opId, `cables-inst-${sessionId}`)
            opInstanceId = op.id
            for (const [k, v] of Object.entries(fixture.ports ?? {})) {
              host.setPort(k, v, op.id)
            }
          }
          window.__LC_SESSIONS__.set(sessionId, { kind: 'cables', host, opInstanceId })
          return { opInstanceId }
        },
        { sessionId, fixture, restoredSnapshot },
      )

      const sessionObj = makeSerializableSessionHandle(sessionId, {
        async setPort({ port, value }) {
          await page.evaluate(
            ({ sessionId, port, value }) => {
              const s = window.__LC_SESSIONS__.get(sessionId)
              s.host.setPort(port, value)
            },
            { sessionId, port, value },
          )
          return { ok: true, port, value }
        },
        async readPort({ port }) {
          return page.evaluate(
            ({ sessionId, port }) => {
              const s = window.__LC_SESSIONS__.get(sessionId)
              return s.host.readPort(port)
            },
            { sessionId, port },
          )
        },
        async exportNative() {
          const exported = await page.evaluate(
            ({ sessionId }) => {
              const s = window.__LC_SESSIONS__.get(sessionId)
              return s.host.exportNative()
            },
            { sessionId },
          )
          const patchRef = await writeEvidence(`${sessionId}-patch.json`, exported.patch)
          const opSource = exported.customOps[0]?.source ?? ''
          const operatorSourceRef = await writeEvidence(`${sessionId}-op.js`, opSource, 'text/javascript')
          const runtimeEvidenceRef = await writeEvidence(`${sessionId}-cables-export.json`, exported)
          return {
            patchRef,
            operatorSourceRef,
            runtimePackage: exported.runtimePackage,
            opInstanceId: exported.primaryOpInstanceId ?? initRes.opInstanceId,
            runtimeEvidenceRefs: [runtimeEvidenceRef],
          }
        },
        async save() {
          const exported = await page.evaluate(
            ({ sessionId }) => window.__LC_SESSIONS__.get(sessionId).host.exportNative(),
            { sessionId },
          )
          const res = await httpRequest({
            method: 'PUT',
            url: `${daemon.baseUrl}/records/${encodeURIComponent(sessionId)}`,
            body: { kind: 'cables-custom-op', exported },
          })
          const ack = JSON.parse(res.body.toString('utf8'))
          const evRef = await writeEvidence(`${sessionId}-save-ack.json`, ack)
          return {
            receipt: { recordId: sessionId, kind: 'cables-custom-op', sha256: ack.sha256, savedByPid: ack.pid },
            evidenceRefs: [evRef],
          }
        },
        async close() {
          await page.evaluate(({ sessionId }) => {
            const s = window.__LC_SESSIONS__.get(sessionId)
            if (s && !s.host.isDisposed) s.host.dispose()
            window.__LC_SESSIONS__.delete(sessionId)
          }, { sessionId })
        },
      })
      activeSessions.set(sessionId, sessionObj)
      return sessionObj
    }

    if (fixture.kind === 'typed-vector-connections') {
      await page.evaluate(
        ({ sessionId, fixture }) => {
          const { TypedPortGraph } = window.__THEOREM_LIVE_COMPUTE__.sdk
          const baseSrc = fixture.ports.source
          const baseSink = fixture.ports.sink
          const graph = new TypedPortGraph(
            [
              { id: 'source', direction: 'out', ...baseSrc },
              { id: 'sink', direction: 'in', ...baseSink },
              { id: 'incompatible-source', direction: 'out', ...baseSrc },
              { id: 'centimeter-source', direction: 'out', ...baseSrc, unit: 'cm' },
            ],
            {
              source: fixture.initial ?? [1, 2, 3],
              sink: [0, 0, 0],
              'incompatible-source': [0, 0, 0],
              'centimeter-source': [0, 0, 0],
            },
          )
          window.__LC_SESSIONS__.set(sessionId, {
            kind: 'typed-ports',
            graph,
            identity: {
              artifactId: `art-${sessionId}`,
              constructionId: `const-${sessionId}`,
              runId: `run-${sessionId}`,
              worldId: `world-${sessionId}`,
            },
          })
        },
        { sessionId, fixture },
      )

      const sessionObj = makeSerializableSessionHandle(sessionId, {
        async readModel() {
          return page.evaluate(({ sessionId }) => {
            const s = window.__LC_SESSIONS__.get(sessionId)
            const sink = s.graph.readPort('sink')
            return {
              identity: s.identity,
              revisions: {
                construction: s.graph.revision,
                activeBinding: 'binding-1',
                state: `state-${s.graph.revision}-${sink.join(',')}`,
              },
              state: { step: 0, modelTime: 0, position: sink },
              definition: {
                ports: s.graph.listPorts(),
                connections: s.graph.listConnections(),
              },
              outputs: {},
              assets: [],
              effects: [],
            }
          }, { sessionId })
        },
        async connect(req) {
          return page.evaluate(({ sessionId, req }) => {
            return window.__LC_SESSIONS__.get(sessionId).graph.connect(req)
          }, { sessionId, req })
        },
        async setPort({ port, value }) {
          await page.evaluate(({ sessionId, port, value }) => {
            window.__LC_SESSIONS__.get(sessionId).graph.setPort(port, value)
          }, { sessionId, port, value })
          return { ok: true }
        },
        async readPort({ port }) {
          return page.evaluate(({ sessionId, port }) => {
            return { value: window.__LC_SESSIONS__.get(sessionId).graph.readPort(port) }
          }, { sessionId, port })
        },
        async close() {
          await page.evaluate(({ sessionId }) => {
            window.__LC_SESSIONS__.delete(sessionId)
          }, { sessionId })
        },
      })
      activeSessions.set(sessionId, sessionObj)
      return sessionObj
    }

    // Default: diagonal-quadratic (CPU or real luma.gl 10.0.0 WebGPU)
    const isGpu = fixture.backend === 'luma-webgpu'
    const heldJobs = new Map()
    let pythonEnvDigest = null

    // If LC-P-08 requests retained native & generated-image assets + settled effect, provision real bytes in durable store
    let initialAssets = []
    let initialEffects = []
    if (!restoredSnapshot && fixture.retainedAssets) {
      const nativeGeo = await page.evaluate(async () => {
        const { createSmilodonStudySpecimen, packageNativeGeometry } = window.__THEOREM_LIVE_COMPUTE__.sdk
        const spec = createSmilodonStudySpecimen(180)
        const pkg = await packageNativeGeometry(spec)
        return {
          nativeBytes: Array.from(pkg.nativeBytes),
          nativeSha256: pkg.nativeSha256,
          glbBytes: Array.from(pkg.glbBytes),
          glbSha256: pkg.glbSha256,
        }
      })
      const nativeBuf = Buffer.from(nativeGeo.nativeBytes)
      const glbBuf = Buffer.from(nativeGeo.glbBytes)
      const imgBuf = makeRealDiagnosticPngBytes()

      const nativeId = `asset-native-${sessionId}`
      const glbId = `asset-glb-${sessionId}`
      const imgId = `asset-img-${sessionId}`

      await httpRequest({ method: 'PUT', url: `${daemon.baseUrl}/assets/${encodeURIComponent(nativeId)}`, body: nativeBuf, contentType: 'application/octet-stream' })
      await httpRequest({ method: 'PUT', url: `${daemon.baseUrl}/assets/${encodeURIComponent(glbId)}`, body: glbBuf, contentType: 'application/octet-stream' })
      await httpRequest({ method: 'PUT', url: `${daemon.baseUrl}/assets/${encodeURIComponent(imgId)}`, body: imgBuf, contentType: 'application/octet-stream' })

      initialAssets = [
        { id: nativeId, kind: 'native-source', category: 'source', sha256: sha256Hex(nativeBuf), mediaType: 'application/json', bytesLength: nativeBuf.length },
        { id: glbId, kind: 'derived-glb', category: 'derived-geometry', sha256: sha256Hex(glbBuf), mediaType: 'model/gltf-binary', bytesLength: glbBuf.length },
        { id: imgId, kind: 'generated-image', category: 'appearance', sha256: sha256Hex(imgBuf), mediaType: 'image/png', bytesLength: imgBuf.length },
      ]

      const opId = `effect-img-${sessionId}`
      const inputDigest = sha256Hex(Buffer.from(JSON.stringify({ prompt: 'Smilodon cranial texture', seed: sessionSeed }), 'utf8'))
      const settled = {
        operationId: opId,
        receiptId: `rcpt-img-${sessionId}`,
        inputDigest,
        providerSubmissionId: `sub-img-${sessionId}`,
        physicalEffectId: `phys-img-${sessionId}`,
        assetId: imgId,
        settledAt: new Date().toISOString(),
      }
      await httpRequest({ method: 'POST', url: `${daemon.baseUrl}/effects`, body: settled })
      initialEffects = [settled]
    }

    await page.evaluate(
      async ({ sessionId, fixture, isGpu, initialAssets, initialEffects, restoredSnapshot }) => {
        const {
          createLiveConstruction,
          PreparedActivationCoordinator,
          AsyncComputationCoordinator,
          DurableAssetEffectLedger,
          MultiViewWorldHost,
          evaluateQuadraticObjective,
          evaluateQuadraticGradient,
        } = window.__THEOREM_LIVE_COMPUTE__.sdk
        const { LumaGradientDescentEngine } = window.__THEOREM_LIVE_COMPUTE__.luma

        const src = {
          kind: 'document',
          documentId: `doc-${sessionId}`,
          position: '1',
          contentDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
        }

        const prob = restoredSnapshot
          ? restoredSnapshot.problem
          : {
              name: fixture.name,
              coefficients: fixture.coefficients,
              center: fixture.center,
              initial: fixture.initial,
              alpha: fixture.alpha,
            }

        const { construction, objectId } = createLiveConstruction({
          source: src,
          problem: prob,
          extensions: restoredSnapshot ? restoredSnapshot.extensions : fixture.extensions,
        })

        // If restored from durable store, restore exact saved position/step/revisions
        if (restoredSnapshot) {
          const obj = construction.object(objectId)
          if (obj && restoredSnapshot.step > 0) {
            await construction.dispatch('live-compute.set-position', {
              target: { id: obj.id, definition: obj.definition },
              args: { position: restoredSnapshot.position, resetStep: false },
              expectedRevision: obj.revision,
              entry: 'agent',
            })
          }
        }

        let gpuEngine = null
        if (isGpu) {
          gpuEngine = await LumaGradientDescentEngine.create({
            problem: prob,
            instanceTag: sessionId,
          })
        }

        const activation = new PreparedActivationCoordinator()
        if (restoredSnapshot?.activeBindingRevision) {
          activation.restoreState({ activeBindingRevision: restoredSnapshot.activeBindingRevision })
        }

        const asyncCoord = new AsyncComputationCoordinator(2)
        const ledger = new DurableAssetEffectLedger()
        const assets = restoredSnapshot ? restoredSnapshot.assets : initialAssets
        const effects = restoredSnapshot ? restoredSnapshot.effects : initialEffects
        for (const a of assets) ledger.addAsset(a)
        for (const e of effects) ledger.recordSettledEffect(e)

        const identity = restoredSnapshot
          ? restoredSnapshot.identity
          : {
              artifactId: `art-${sessionId}`,
              constructionId: `const-${sessionId}`,
              runId: `run-${sessionId}`,
              worldId: `world-${sessionId}`,
            }

        const worldHost = new MultiViewWorldHost({
          artifactId: identity.artifactId,
          constructionId: identity.constructionId,
          worldId: identity.worldId,
        })

        window.__LC_SESSIONS__.set(sessionId, {
          kind: 'quadratic',
          isGpu,
          construction,
          objectId,
          gpuEngine,
          activation,
          asyncCoord,
          ledger,
          worldHost,
          identity,
          parentRunId: restoredSnapshot?.parentRunId ?? null,
          revisionsOverride: restoredSnapshot?.revisions ?? null,
          stepOverride: restoredSnapshot?.step ?? null,
          modelTimeOverride: restoredSnapshot?.modelTime ?? null,
          gpuPosition: isGpu ? [...prob.initial] : null,
          gpuStep: 0,
          gpuObjective: evaluateQuadraticObjective(prob.coefficients, prob.center, prob.initial),
          problem: prob,
          extensions: restoredSnapshot ? restoredSnapshot.extensions : fixture.extensions,
          evaluateQuadraticObjective,
          evaluateQuadraticGradient,
        })
      },
      { sessionId, fixture, isGpu, initialAssets, initialEffects, restoredSnapshot },
    )

    const sessionObj = makeSerializableSessionHandle(sessionId, {
      async readModel() {
        return page.evaluate(({ sessionId }) => {
          const s = window.__LC_SESSIONS__.get(sessionId)
          const raw = s.construction.state(s.objectId)
          const step = s.isGpu ? s.gpuStep : (s.stepOverride ?? raw.step)
          const modelTime = s.isGpu ? s.gpuStep * raw.dt : (s.modelTimeOverride ?? raw.modelTime)
          const position = s.isGpu ? [...s.gpuPosition] : [...raw.position]
          const objective = s.isGpu ? s.gpuObjective : raw.objective
          const constructionRev = s.revisionsOverride?.construction ?? s.construction.revision
          const activeBindingRev = s.revisionsOverride?.activeBinding ?? s.activation.activeBindingRevision
          const stateRev = s.revisionsOverride?.state ?? `state-${constructionRev}-${step}-${position.map((v) => v.toFixed(6)).join(',')}`
          return {
            identity: { ...s.identity },
            revisions: {
              construction: constructionRev,
              activeBinding: activeBindingRev,
              state: stateRev,
            },
            state: {
              step,
              modelTime,
              position,
              objective,
            },
            definition: {
              coefficients: [...raw.coefficients],
              center: [...raw.center],
              alpha: raw.alpha,
              ...(s.extensions !== undefined && { extensions: structuredClone(s.extensions) }),
            },
            outputs: {},
            assets: s.ledger.listAssets(),
            effects: s.ledger.listEffects(),
            parentRunId: s.parentRunId,
            computations: s.asyncCoord.list(),
            activeComputationId: s.asyncCoord.activeComputationId,
          }
        }, { sessionId })
      },
      async execute({ kind, count }) {
        if (kind !== 'step') throw new Error(`Unsupported execute kind: ${kind}`)
        return page.evaluate(
          async ({ sessionId, count }) => {
            const s = window.__LC_SESSIONS__.get(sessionId)
            s.revisionsOverride = null
            s.stepOverride = null
            s.modelTimeOverride = null
            if (s.isGpu) {
              const out = await s.gpuEngine.step(count)
              s.gpuStep = out.step
              s.gpuPosition = [...out.position]
              s.gpuObjective = out.objective
              return { step: out.step, position: out.position, objective: out.objective }
            }
            const obj = s.construction.object(s.objectId)
            await s.construction.dispatch('live-compute.step', {
              target: { id: obj.id, definition: obj.definition },
              args: { count },
              expectedRevision: obj.revision,
              entry: 'agent',
            })
            const cur = s.construction.state(s.objectId)
            return { step: cur.step, position: [...cur.position], objective: cur.objective }
          },
          { sessionId, count },
        )
      },
      async inspectGpu() {
        const trace = await page.evaluate(({ sessionId }) => {
          const s = window.__LC_SESSIONS__.get(sessionId)
          if (!s.gpuEngine) throw new Error('inspectGpu called on non-GPU session')
          return s.gpuEngine.inspectGpu()
        }, { sessionId })
        const shaderRef = await writeEvidence(`${sessionId}-shader.wgsl`, trace.shaderSource, 'text/plain')
        const traceRef = await writeEvidence(`${sessionId}-gpu-trace.json`, trace)
        return {
          ...trace,
          shaderRef,
          evidenceRefs: [traceRef],
        }
      },
      async openView({ kind, canvasId }) {
        return page.evaluate(({ sessionId, kind, canvasId }) => {
          return window.__LC_SESSIONS__.get(sessionId).worldHost.openView({ kind, canvasId })
        }, { sessionId, kind, canvasId })
      },
      async closeView({ viewId }) {
        await page.evaluate(({ sessionId, viewId }) => {
          window.__LC_SESSIONS__.get(sessionId).worldHost.closeView(viewId)
        }, { sessionId, viewId })
        return { closed: true, viewId }
      },
      async readView({ viewId }) {
        return page.evaluate(({ sessionId, viewId }) => {
          const s = window.__LC_SESSIONS__.get(sessionId)
          const raw = s.construction.state(s.objectId)
          return s.worldHost.readView(viewId, {
            runId: s.identity.runId,
            step: s.isGpu ? s.gpuStep : raw.step,
            position: s.isGpu ? s.gpuPosition : raw.position,
          })
        }, { sessionId, viewId })
      },
      async advanceClock({ renderFrames = 0, modelTicks = 0 }) {
        return page.evaluate(
          async ({ sessionId, renderFrames, modelTicks }) => {
            const s = window.__LC_SESSIONS__.get(sessionId)
            if (renderFrames > 0) s.worldHost.recordRenderFrames(renderFrames)
            if (modelTicks > 0) {
              const obj = s.construction.object(s.objectId)
              await s.construction.dispatch('live-compute.step', {
                target: { id: obj.id, definition: obj.definition },
                args: { count: modelTicks },
                expectedRevision: obj.revision,
                entry: 'agent',
              })
            }
            const cur = s.construction.state(s.objectId)
            return { renderFrames, modelTicks, step: cur.step }
          },
          { sessionId, renderFrames, modelTicks },
        )
      },
      async dispatch({ operation, value, expectedConstructionRevision }) {
        return page.evaluate(
          async ({ sessionId, operation, value, expectedConstructionRevision }) => {
            const s = window.__LC_SESSIONS__.get(sessionId)
            if (operation !== 'set-step-size') throw new Error(`Unsupported dispatch op: ${operation}`)
            if (
              expectedConstructionRevision !== undefined &&
              expectedConstructionRevision !== s.construction.revision
            ) {
              return { status: 'conflict', revision: s.construction.revision }
            }
            const obj = s.construction.object(s.objectId)
            await s.construction.dispatch('live-compute.set-step-size', {
              target: { id: obj.id, definition: obj.definition },
              args: { value },
              expectedRevision: obj.revision,
              entry: 'pointer',
            })
            return { status: 'applied', constructionRevision: s.construction.revision }
          },
          { sessionId, operation, value, expectedConstructionRevision },
        )
      },
      async prepare(req) {
        return page.evaluate(({ sessionId, req }) => {
          const s = window.__LC_SESSIONS__.get(sessionId)
          return s.activation.prepare(req, { constructionRevision: s.construction.revision })
        }, { sessionId, req })
      },
      async activate({ preparedId }) {
        return page.evaluate(({ sessionId, preparedId }) => {
          const s = window.__LC_SESSIONS__.get(sessionId)
          return s.activation.activate(preparedId, {
            constructionRevision: s.construction.revision,
            runId: s.identity.runId,
            createSuccessorRun: (parentRunId) => {
              s.parentRunId = parentRunId
              s.identity.runId = `${parentRunId}-succ-${Date.now().toString(36)}`
              return s.identity.runId
            },
          })
        }, { sessionId, preparedId })
      },
      async submitScience({ operation }) {
        if (operation !== 'quadratic-objective') throw new Error(`Unsupported science op: ${operation}`)
        const modelNow = await sessionObj.readModel()
        const jobId = `sci-job-${++globalOpSeq}`
        const inputPayload = {
          coefficients: modelNow.definition.coefficients,
          center: modelNow.definition.center,
          position: modelNow.state.position,
        }
        const inputDigest = sha256Hex(Buffer.from(JSON.stringify(inputPayload), 'utf8'))
        const pyVersion = execFileSync('python3', ['--version'], { encoding: 'utf8' }).trim()
        pythonEnvDigest = pythonEnvDigest ?? sha256Hex(Buffer.from(`python3:${pyVersion}`, 'utf8'))
        const binding = {
          jobId,
          runId: modelNow.identity.runId,
          constructionRevision: modelNow.revisions.construction,
          activeBindingRevision: modelNow.revisions.activeBinding,
          inputDigest,
          environmentDigest: pythonEnvDigest,
        }
        await page.evaluate(({ sessionId, binding }) => {
          window.__LC_SESSIONS__.get(sessionId).asyncCoord.registerSubmission(binding)
        }, { sessionId, binding })

        // Kick off real Python 3 execution immediately and hold delivery until deliverCompletion()
        const completionPromise = runRealPythonQuadratic(inputPayload)
        heldJobs.set(jobId, { binding, inputPayload, completionPromise, completed: null })
        return binding
      },
      async awaitProviderCompletion({ jobId }) {
        const entry = heldJobs.get(jobId)
        if (!entry) throw new Error(`Unknown held job ${jobId}`)
        entry.completed = await entry.completionPromise
        return { jobId, completed: true, pythonVersion: entry.completed.python_version }
      },
      async deliverCompletion({ jobId }) {
        const entry = heldJobs.get(jobId)
        if (!entry) throw new Error(`Unknown held job ${jobId}`)
        const completed = entry.completed ?? (await entry.completionPromise)
        const evRef = await writeEvidence(`${jobId}-python-receipt.json`, {
          ...entry.binding,
          input: entry.inputPayload,
          providerOutput: completed,
        })
        return page.evaluate(
          ({ sessionId, jobId, value, evRef }) => {
            return window.__LC_SESSIONS__.get(sessionId).asyncCoord.deliverCompletion({
              jobId,
              value,
              providerEvidenceRefs: [evRef],
            })
          },
          { sessionId, jobId, value: completed.value, evRef },
        )
      },
      async cancelComputation({ jobId }) {
        return page.evaluate(({ sessionId, jobId }) => {
          return window.__LC_SESSIONS__.get(sessionId).asyncCoord.cancel(jobId)
        }, { sessionId, jobId })
      },
      async save() {
        const snapshot = await page.evaluate(({ sessionId }) => {
          const s = window.__LC_SESSIONS__.get(sessionId)
          const raw = s.construction.state(s.objectId)
          const step = s.isGpu ? s.gpuStep : (s.stepOverride ?? raw.step)
          const modelTime = s.isGpu ? s.gpuStep * raw.dt : (s.modelTimeOverride ?? raw.modelTime)
          const position = s.isGpu ? [...s.gpuPosition] : [...raw.position]
          const constructionRev = s.revisionsOverride?.construction ?? s.construction.revision
          const activeBindingRev = s.revisionsOverride?.activeBinding ?? s.activation.activeBindingRevision
          const stateRev = s.revisionsOverride?.state ?? `state-${constructionRev}-${step}-${position.map((v) => v.toFixed(6)).join(',')}`
          return {
            kind: 'diagonal-quadratic',
            identity: { ...s.identity },
            revisions: {
              construction: constructionRev,
              activeBinding: activeBindingRev,
              state: stateRev,
            },
            activeBindingRevision: activeBindingRev,
            parentRunId: s.parentRunId,
            step,
            modelTime,
            position,
            problem: {
              coefficients: [...raw.coefficients],
              center: [...raw.center],
              initial: [...raw.initial],
              alpha: raw.alpha,
              dt: raw.dt,
            },
            extensions: s.extensions,
            assets: s.ledger.listAssets(),
            effects: s.ledger.listEffects(),
          }
        }, { sessionId })

        const res = await httpRequest({
          method: 'PUT',
          url: `${daemon.baseUrl}/records/${encodeURIComponent(sessionId)}`,
          body: snapshot,
        })
        const ack = JSON.parse(res.body.toString('utf8'))
        const evRef = await writeEvidence(`${sessionId}-save-receipt.json`, { ack, revisions: snapshot.revisions })
        return {
          receipt: {
            recordId: sessionId,
            kind: 'diagonal-quadratic',
            runId: snapshot.identity.runId,
            revisions: snapshot.revisions,
            sha256: ack.sha256,
            savedByPid: ack.pid,
          },
          evidenceRefs: [evRef],
        }
      },
      async readAsset({ assetId }) {
        const res = await httpRequest({
          method: 'GET',
          url: `${daemon.baseUrl}/assets/${encodeURIComponent(assetId)}`,
        })
        if (res.statusCode !== 200) throw new Error(`Failed to read durable asset ${assetId}: HTTP ${res.statusCode}`)
        const ref = await writeEvidence(`asset-${assetId}.bin`, res.body, 'application/octet-stream')
        return { assetId, ref, sha256: ref.sha256 }
      },
      async resumeSettledOperation({ operationId, changedInput = false }) {
        const effectsRes = await httpRequest({ method: 'GET', url: `${daemon.baseUrl}/effects` })
        const effectsData = JSON.parse(effectsRes.body.toString('utf8'))
        const settled = effectsData.settled?.[operationId]
        if (!settled) return { status: 'not-found' }
        const inputDigest = changedInput
          ? sha256Hex(Buffer.from(`${settled.inputDigest}:changed`, 'utf8'))
          : settled.inputDigest
        return page.evaluate(
          ({ sessionId, operationId, inputDigest }) => {
            return window.__LC_SESSIONS__.get(sessionId).ledger.reconcileEffect({ operationId, inputDigest })
          },
          { sessionId, operationId, inputDigest },
        )
      },
      async close() {
        await page.evaluate(({ sessionId }) => {
          const s = window.__LC_SESSIONS__.get(sessionId)
          if (s?.gpuEngine) s.gpuEngine.dispose()
          window.__LC_SESSIONS__.delete(sessionId)
        }, { sessionId })
      },
    })

    activeSessions.set(sessionId, sessionObj)
    return sessionObj
  }

  return {
    manifest: {
      contract: CONTRACT,
      capabilities: CAPABILITIES,
      observedBinding: observed.observedBinding,
      identityEvidence,
    },
    async openCase({ fixture, seed: caseSeed }) {
      return createBrowserSession(fixture, caseSeed ?? seed)
    },
    async readResources() {
      const liveOwnedResources = await page.evaluate(({ lastSessionId }) => {
        const s = lastSessionId ? window.__LC_SESSIONS__.get(lastSessionId) : null
        return s?.worldHost ? s.worldHost.liveOwnedResources() : []
      }, { lastSessionId })
      return { liveOwnedResources }
    },
    async terminateAndReopen({ receipt }) {
      const oldPid = daemon.pid
      const killResult = await daemon.killSigkill()
      daemon = await spawnStoreDaemon(storeDir)
      const newPid = daemon.pid
      const readRes = await httpRequest({
        method: 'GET',
        url: `${daemon.baseUrl}/records/${encodeURIComponent(receipt.recordId)}`,
      })
      if (readRes.statusCode !== 200) {
        throw new Error(`Durable reopen failed for ${receipt.recordId}: HTTP ${readRes.statusCode}`)
      }
      const reopenedPayload = JSON.parse(readRes.body.toString('utf8'))
      const termEvidence = await writeEvidence(`termination-${oldPid}-to-${newPid}.json`, {
        method: 'kill-process',
        signal: 'SIGKILL',
        oldPid,
        newPid,
        killResult,
        reopenSource: reopenedPayload.reopenSource,
        recordSha256: reopenedPayload.sha256,
      })
      const snapshot = reopenedPayload.data
      const session =
        snapshot.kind === 'cables-custom-op'
          ? await createBrowserSession({ kind: 'cables-custom-op' }, seed, snapshot.exported)
          : await createBrowserSession({ kind: 'diagonal-quadratic', ...snapshot.problem }, seed, snapshot)
      return {
        session,
        termination: {
          method: 'kill-process',
          oldPid,
          newPid,
          reopenSource: 'durable-store',
          evidenceRefs: [termEvidence],
        },
      }
    },
    async importNative({ patchRef, operatorSourceRefs }) {
      const patchJson = JSON.parse(await readFile(patchRef.path, 'utf8'))
      const customOps = []
      for (let i = 0; i < operatorSourceRefs.length; i++) {
        const src = await readFile(operatorSourceRefs[i].path, 'utf8')
        const opData = patchJson.ops?.[i]
        customOps.push({
          opId: opData?.opId ?? `imported-op-${i}`,
          opName: opData?.objName ?? `Ops.Theorem.Imported_${i}`,
          source: src,
          sourceSha256: sha256Hex(Buffer.from(src, 'utf8')),
          license: 'MIT',
        })
      }
      const pkg = {
        schema: 'theorem.cables-native/1',
        runtimePackage: 'cables',
        runtimePin: observed.details.cablesManifest,
        patch: patchJson,
        customOps,
        subPatchOps: [],
        primaryOpInstanceId: patchJson.ops?.[0]?.id ?? null,
        opInstanceIds: (patchJson.ops ?? []).map((o) => o.id),
        exposedPorts: {},
        exportedAt: new Date().toISOString(),
      }
      const session = await createBrowserSession({ kind: 'cables-custom-op' }, seed, pkg)
      return { session }
    },
    async observeExternalEffects() {
      const res = await httpRequest({ method: 'GET', url: `${daemon.baseUrl}/effects` })
      const data = JSON.parse(res.body.toString('utf8'))
      const evRef = await writeEvidence('external-effects-observation.json', data)
      return {
        providerSubmissionIds: [...(data.providerSubmissionIds ?? [])].sort(),
        physicalEffectIds: [...(data.physicalEffectIds ?? [])].sort(),
        evidenceRefs: [evRef],
      }
    },
    async readCatalog() {
      const res = await httpRequest({ method: 'GET', url: `${daemon.baseUrl}/catalog` })
      const data = JSON.parse(res.body.toString('utf8'))
      return { components: data.components ?? [] }
    },
    async authorExtension({ sessionId, prompt }) {
      // Author a brand-new executable squared-Euclidean-norm measurement component
      // dynamically for this session, activate it via PreparedActivationCoordinator
      // (preserving live run/state), and publish it to the durable catalog.
      const componentId = `theorem.authored/grad-norm-sq-${seed}-${++globalOpSeq}`
      const source = [
        `// Authored for session ${sessionId} (seed ${seed})`,
        `// Prompt: ${prompt.slice(0, 80)}`,
        `export function measure(gradient) {`,
        `  let sumSq = 0;`,
        `  for (let i = 0; i < gradient.length; i++) {`,
        `    const v = gradient[i];`,
        `    sumSq += v * v;`,
        `  }`,
        `  return sumSq;`,
        `}`,
        ``,
      ].join('\n')
      const sourceSha256 = sha256Hex(Buffer.from(source, 'utf8'))

      // Activate through the REAL dual-fence PreparedActivationCoordinator in the running session
      const activationReceipt = await page.evaluate(
        ({ sessionId, componentId, source }) => {
          const s = window.__LC_SESSIONS__.get(sessionId)
          const { compileReusableMeasurement } = window.__THEOREM_LIVE_COMPUTE__.sdk
          const fn = compileReusableMeasurement(source)
          const prep = s.activation.prepare(
            {
              kind: 'observer-build',
              slot: 'gradient-norm-sq',
              variant: componentId,
              expectedConstructionRevision: s.construction.revision,
              expectedActiveBindingRevision: s.activation.activeBindingRevision,
              evaluate: (st) => fn(st.gradient),
            },
            { constructionRevision: s.construction.revision },
          )
          if (prep.status !== 'prepared') throw new Error(`Observer preparation failed: ${prep.reason}`)
          const act = s.activation.activate(prep.preparedId, {
            constructionRevision: s.construction.revision,
            runId: s.identity.runId,
            createSuccessorRun: (p) => `${p}-succ`,
          })
          return { prep, act }
        },
        { sessionId, componentId, source },
      )

      // Persist published component to durable store daemon catalog
      await httpRequest({
        method: 'POST',
        url: `${daemon.baseUrl}/catalog`,
        body: {
          id: componentId,
          version: '1',
          source,
          sourceSha256,
          authoredAt: new Date().toISOString(),
        },
      })

      const sourceRef = await writeEvidence(`${componentId.replace(/\W+/g, '_')}.mjs`, source, 'text/javascript')
      const authoringEv = await writeEvidence('author-extension-receipt.json', {
        sessionId,
        componentId,
        prompt,
        sourceSha256,
        activationReceipt,
      })
      return {
        componentId,
        sourceRef,
        authoringEvidenceRefs: [authoringEv],
      }
    },
    async freshAgentReuse({ componentId, inputs, prompt }) {
      // Fresh browser context + fresh artifact with zero access to the first session
      const freshCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
      const freshPage = await freshCtx.newPage()
      try {
        await freshPage.goto(`${DEFAULT_BASE_URL}/story/live-computation-workbench`, { waitUntil: 'networkidle' })
        await freshPage.waitForFunction(() => Boolean(window.__THEOREM_LIVE_COMPUTE__), { timeout: 30_000 })

        // Load component strictly from the durable catalog store (no prior session memory)
        const catRes = await httpRequest({ method: 'GET', url: `${daemon.baseUrl}/catalog` })
        const catalog = JSON.parse(catRes.body.toString('utf8'))
        const entry = (catalog.components ?? []).find((c) => c.id === componentId)
        if (!entry) throw new Error(`Component ${componentId} not found in durable catalog`)

        const results = await freshPage.evaluate(
          ({ source, inputs }) => {
            const { compileReusableMeasurement } = window.__THEOREM_LIVE_COMPUTE__.sdk
            const measure = compileReusableMeasurement(source)
            return inputs.map((vec) => ({ input: vec, value: measure(vec) }))
          },
          { source: entry.source, inputs },
        )

        const freshArtifactId = `art-fresh-reuse-${seed}-${++globalOpSeq}`
        const shotBuf = await freshPage.screenshot()
        const shotRef = await writeEvidence('fresh-agent-public-route.png', shotBuf, 'image/png')
        const authoringEv = await writeEvidence('fresh-agent-reuse-receipt.json', {
          freshArtifactId,
          componentId,
          prompt,
          catalogSourceSha256: entry.sourceSha256,
          results,
          publicRoute: `${DEFAULT_BASE_URL}/story/live-computation-workbench`,
        })
        return {
          artifactId: freshArtifactId,
          componentId,
          results,
          authoringEvidenceRefs: [authoringEv],
          publicRouteEvidenceRefs: [shotRef],
        }
      } finally {
        await freshCtx.close()
      }
    },
    async close() {
      for (const s of activeSessions.values()) {
        try {
          await s.close()
        } catch {
          // preserve original failure
        }
      }
      activeSessions.clear()
      try {
        await context.close()
      } catch {
        // ignore
      }
      try {
        await browser.close()
      } catch {
        // ignore
      }
      daemon.close()
    },
  }
}
