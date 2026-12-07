/**
 * Launcher for the unmodified THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK 1.1
 * acceptance suite (`acceptance/run.mjs`) against the live Theorem UI
 * SceneryStack 1.1 workbench.
 *
 * 1. Allocates a unique `runId` and non-destructive per-run output directory
 *    `docs/plans/evidence/immersive-1.1/runs/<runId>/` (never deletes prior runs).
 * 2. Writes per-run `environment-manifest.json` and `expected-binding.json`
 *    enumerating & hashing the adapter, store daemon, launcher, Playwright,
 *    lockfile, runtimes, live Vite dev server, scenerystack@3.0.0, and sealed spec.
 * 3. Invokes unmodified `<specRoot>/acceptance/run.mjs` with `THEOREM_ACCEPTANCE_OUT`
 *    pointing at the fresh run directory, then updates `latest-run.json`.
 */
import { execFileSync, spawn } from 'node:child_process'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ADAPTER_ENTRY_PATH,
  BACKEND_ROOT,
  DEFAULT_BASE_URL,
  STORE_DAEMON_PATH,
  WORKTREE_ROOT,
  observeConnectedCandidate,
  sha256Hex,
} from './immersive-1.1-adapter.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const LAUNCHER_PATH = fileURLToPath(import.meta.url)

const SPEC_ROOT = resolve(
  process.env.THEOREM_SPEC_PACKAGE_ROOT ??
    '/Users/travisgilbert/.gemini/antigravity/brain/f2cab43f-8e19-4c07-9e2c-c0c7c9bcc38a/scratch/spec-zip/THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK-1.1',
)
const BASE_URL = process.env.SCENERY_BASE_URL ?? DEFAULT_BASE_URL
const EVIDENCE_ROOT = resolve(WORKTREE_ROOT, 'docs/plans/evidence/immersive-1.1')
const RUNS_ROOT = resolve(EVIDENCE_ROOT, 'runs')
const MANIFESTS_ROOT = resolve(EVIDENCE_ROOT, 'manifests')
const LATEST_POINTER_PATH = resolve(EVIDENCE_ROOT, 'latest-run.json')

await mkdir(EVIDENCE_ROOT, { recursive: true })
await mkdir(RUNS_ROOT, { recursive: true })
await mkdir(MANIFESTS_ROOT, { recursive: true })

async function pathExists(p) {
  try {
    await stat(p)
    return true
  } catch (err) {
    if (err?.code === 'ENOENT') return false
    throw err
  }
}

async function isNonEmptyDir(p) {
  try {
    const entries = await readdir(p)
    return entries.length > 0
  } catch (err) {
    if (err?.code === 'ENOENT') return false
    throw err
  }
}

// 1. Allocate a unique runId BEFORE computing OUT_DIR (never overwrite prior runs)
const baseStamp = new Date().toISOString().replace(/[:.]/g, '-')
let runId = `run-immersive-1.1-${baseStamp}`
let suffix = 1
while (
  (await pathExists(resolve(RUNS_ROOT, runId))) ||
  (await pathExists(resolve(MANIFESTS_ROOT, runId)))
) {
  runId = `run-immersive-1.1-${baseStamp}-${process.pid}-${++suffix}`
}

let OUT_DIR
if (process.env.THEOREM_ACCEPTANCE_OUT) {
  OUT_DIR = resolve(process.env.THEOREM_ACCEPTANCE_OUT)
  if (await isNonEmptyDir(OUT_DIR)) {
    console.error(
      `Refusing to overwrite existing non-empty acceptance output directory: ${OUT_DIR}. Prior evidence must be retained; provide a fresh THEOREM_ACCEPTANCE_OUT path or unset it to allocate runs/${runId}.`,
    )
    process.exit(1)
  }
} else {
  OUT_DIR = resolve(RUNS_ROOT, runId)
}

// Store pre-run manifests in a per-run metadata directory so OUT_DIR remains empty
// before acceptance/run.mjs validates that --out is fresh, and prior manifests are never clobbered.
const RUN_META_DIR = resolve(MANIFESTS_ROOT, runId)
await mkdir(RUN_META_DIR, { recursive: true })
const ENV_MANIFEST_PATH = resolve(RUN_META_DIR, 'environment-manifest.json')
const BINDING_PATH = resolve(RUN_META_DIR, 'expected-binding.json')

// 2. Build retained per-run environment-manifest.json covering full helper/runtime closure
const pythonVersion = execFileSync('python3', ['--version'], { encoding: 'utf8' }).trim()
const playwrightPkgBytes = await readFile(
  resolve(WORKTREE_ROOT, 'node_modules/playwright-core/package.json'),
)
const playwrightPkg = JSON.parse(playwrightPkgBytes.toString('utf8'))
const adapterBytes = await readFile(ADAPTER_ENTRY_PATH)
const daemonBytes = await readFile(STORE_DAEMON_PATH)
const launcherBytes = await readFile(LAUNCHER_PATH)
const lockBytes = await readFile(resolve(WORKTREE_ROOT, 'bun.lock'))

const envManifest = {
  schema: 'theorem.immersive.environment-manifest/1',
  id: 'local-macos-vite-chromium-1.1',
  runId,
  baseUrl: BASE_URL,
  platform: `${process.platform}-${process.arch}`,
  nodeVersion: process.version,
  pythonVersion,
  playwrightCoreVersion: playwrightPkg.version,
  files: [
    { path: 'scripts/e2e/immersive-1.1-adapter.mjs', sha256: sha256Hex(adapterBytes), bytes: adapterBytes.length },
    { path: 'scripts/e2e/immersive-1.1-store-daemon.mjs', sha256: sha256Hex(daemonBytes), bytes: daemonBytes.length },
    { path: 'scripts/e2e/run-immersive-1.1-acceptance.mjs', sha256: sha256Hex(launcherBytes), bytes: launcherBytes.length },
    { path: 'node_modules/playwright-core/package.json', sha256: sha256Hex(playwrightPkgBytes), bytes: playwrightPkgBytes.length },
    { path: 'bun.lock', sha256: sha256Hex(lockBytes), bytes: lockBytes.length },
  ],
}
await writeFile(ENV_MANIFEST_PATH, JSON.stringify(envManifest, null, 2) + '\n', 'utf8')

// 3. Measure real live candidate, dependency, and environment identities
const observed = await observeConnectedCandidate({
  worktreeRoot: WORKTREE_ROOT,
  backendRoot: BACKEND_ROOT,
  baseUrl: BASE_URL,
  envManifestPath: ENV_MANIFEST_PATH,
})

// 4. Hash unmodified sealed specification package inputs
const specBytes = await readFile(resolve(SPEC_ROOT, 'SPECIFICATION.md'))
const criteriaBytes = await readFile(resolve(SPEC_ROOT, 'acceptance/criteria.json'))
const criteriaDoc = JSON.parse(criteriaBytes.toString('utf8'))
const pkgManifest = JSON.parse(
  await readFile(resolve(SPEC_ROOT, 'PACKAGE-MANIFEST.json'), 'utf8'),
)

const expectedEnvelope = {
  schema: 'theorem.immersive.evidence-expected/1',
  binding: {
    spec: {
      id: 'THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK',
      version: '1.1',
      sha256: sha256Hex(specBytes),
    },
    criteria: {
      sha256: sha256Hex(criteriaBytes),
      ids: criteriaDoc.criteria.map((c) => c.id),
      denominator: criteriaDoc.denominator,
    },
    candidate: observed.observedBinding.candidate,
    suite: {
      sha256: pkgManifest.evaluatorInputSha256,
    },
    adapter: {
      sha256: sha256Hex(adapterBytes),
    },
    dependencies: observed.observedBinding.dependencies,
    environment: observed.observedBinding.environment,
    run: {
      id: runId,
    },
  },
}
await writeFile(BINDING_PATH, JSON.stringify(expectedEnvelope, null, 2) + '\n', 'utf8')

// 5. Invoke the unmodified acceptance/run.mjs runner (never wiping any prior run directory)
const runScript = resolve(SPEC_ROOT, 'acceptance/run.mjs')
const extraArgs = process.argv.slice(2)
const runnerArgs = [
  runScript,
  '--adapter',
  ADAPTER_ENTRY_PATH,
  '--binding',
  BINDING_PATH,
  '--out',
  OUT_DIR,
  ...extraArgs,
]

console.log(`Run ID: ${runId}`)
console.log(`Output: ${OUT_DIR}`)
console.log(`Launching unmodified acceptance runner: node ${runnerArgs.join(' ')}`)
const exitCode = await new Promise((done, reject) => {
  const child = spawn(process.execPath, runnerArgs, {
    cwd: WORKTREE_ROOT,
    env: {
      ...process.env,
      SCENERY_BASE_URL: BASE_URL,
      THEOREM_BACKEND_ROOT: BACKEND_ROOT,
      THEOREM_IMMERSIVE_ENV_MANIFEST: ENV_MANIFEST_PATH,
      THEOREM_ACCEPTANCE_OUT: OUT_DIR,
    },
    stdio: 'inherit',
  })
  child.on('error', reject)
  child.on('close', (code, signal) => done(signal ? 1 : (code ?? 1)))
})

const reportPath = resolve(OUT_DIR, 'report.json')
const tapPath = resolve(OUT_DIR, 'product-tests.tap')

// Copy per-run binding/manifest into OUT_DIR after run.mjs finishes so the run folder is self-contained
if (await pathExists(OUT_DIR)) {
  try {
    await copyFile(ENV_MANIFEST_PATH, resolve(OUT_DIR, 'environment-manifest.json'))
    await copyFile(BINDING_PATH, resolve(OUT_DIR, 'expected-binding.json'))
  } catch {
    // Non-fatal: canonical copies remain in RUN_META_DIR
  }
}

let report = null
try {
  report = JSON.parse(await readFile(reportPath, 'utf8'))
  console.log('\n=== Acceptance Suite Summary ===')
  for (const c of report.cases) {
    const suffix = c.reason ? ` — ${c.reason}` : ''
    console.log(`${c.id}  ${c.status.toUpperCase().padEnd(8)}  ${c.title}${suffix}`)
  }
  console.log(`Overall: ${report.status.toUpperCase()} (exit ${exitCode})`)
  console.log(`Counts:  ${JSON.stringify(report.counts)}`)
  console.log(`Output:  ${OUT_DIR}`)
} catch {
  // report.json may not exist if aborted early
}

const latestPointer = {
  runId,
  outDir: OUT_DIR,
  reportPath,
  tapPath,
  environmentManifestPath: ENV_MANIFEST_PATH,
  expectedBindingPath: BINDING_PATH,
  status: report?.status ?? (exitCode === 0 ? 'passed' : exitCode === 2 ? 'blocked' : 'failed'),
  exitCode,
  counts: report?.counts ?? null,
  updatedAt: new Date().toISOString(),
}
await writeFile(LATEST_POINTER_PATH, JSON.stringify(latestPointer, null, 2) + '\n', 'utf8')

process.exit(exitCode)
