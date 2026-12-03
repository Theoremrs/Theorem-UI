/**
 * Launcher for the unmodified THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK 1.1
 * acceptance suite (`acceptance/run.mjs`) against the live Theorem UI
 * SceneryStack 1.1 workbench.
 *
 * 1. Writes retained `environment-manifest.json` enumerating & hashing the
 *    adapter, store daemon, launcher, Playwright, lockfile, and runtimes.
 * 2. Computes the exact candidate binding JSON from the live Vite dev server,
 *    local UI/backend checkouts, bun.lock, installed scenerystack@3.0.0, and
 *    sealed specification package digests.
 * 3. Invokes unmodified `<specRoot>/acceptance/run.mjs` outputting to
 *    `docs/plans/evidence/immersive-1.1/acceptance-run/`.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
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
const OUT_DIR = resolve(
  process.env.THEOREM_ACCEPTANCE_OUT ?? resolve(EVIDENCE_ROOT, 'acceptance-run'),
)
const ENV_MANIFEST_PATH = resolve(EVIDENCE_ROOT, 'environment-manifest.json')
const BINDING_PATH = resolve(EVIDENCE_ROOT, 'expected-binding.json')

await mkdir(EVIDENCE_ROOT, { recursive: true })

// 1. Build retained environment-manifest.json covering full helper/runtime closure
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

// 2. Measure real live candidate, dependency, and environment identities
const observed = await observeConnectedCandidate({
  worktreeRoot: WORKTREE_ROOT,
  backendRoot: BACKEND_ROOT,
  baseUrl: BASE_URL,
  envManifestPath: ENV_MANIFEST_PATH,
})

// 3. Hash unmodified sealed specification package inputs
const specBytes = await readFile(resolve(SPEC_ROOT, 'SPECIFICATION.md'))
const criteriaBytes = await readFile(resolve(SPEC_ROOT, 'acceptance/criteria.json'))
const criteriaDoc = JSON.parse(criteriaBytes.toString('utf8'))
const pkgManifest = JSON.parse(
  await readFile(resolve(SPEC_ROOT, 'PACKAGE-MANIFEST.json'), 'utf8'),
)

const runId = `run-immersive-1.1-${new Date().toISOString().replace(/[:.]/g, '-')}`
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

// 4. Ensure fresh empty output directory (run.mjs refuses reusing a non-empty dir)
await rm(OUT_DIR, { recursive: true, force: true })

// 5. Invoke the unmodified acceptance/run.mjs runner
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

console.log(`Launching unmodified acceptance runner: node ${runnerArgs.join(' ')}`)
const exitCode = await new Promise((done, reject) => {
  const child = spawn(process.execPath, runnerArgs, {
    cwd: WORKTREE_ROOT,
    env: {
      ...process.env,
      SCENERY_BASE_URL: BASE_URL,
      THEOREM_BACKEND_ROOT: BACKEND_ROOT,
      THEOREM_IMMERSIVE_ENV_MANIFEST: ENV_MANIFEST_PATH,
    },
    stdio: 'inherit',
  })
  child.on('error', reject)
  child.on('close', (code, signal) => done(signal ? 1 : (code ?? 1)))
})

try {
  const report = JSON.parse(await readFile(resolve(OUT_DIR, 'report.json'), 'utf8'))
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

process.exit(exitCode)
