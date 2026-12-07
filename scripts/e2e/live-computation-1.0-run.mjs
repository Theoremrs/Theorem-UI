/**
 * Orchestrates an unmodified run of the sealed THEOREM-LIVE-COMPUTATION 1.0
 * acceptance suite (`acceptance/run.mjs`) against the live Theorem-UI worktree.
 *
 * Writes:
 *  - docs/plans/evidence/live-computation-1.0/environment-manifest.json
 *  - docs/plans/evidence/live-computation-1.0/runs/<runId>-binding.json
 *  - docs/plans/evidence/live-computation-1.0/runs/<runId>/report.json (produced by sealed run.mjs)
 */
import os from 'node:os'
import { execFileSync, spawn } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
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
} from './live-computation-1.0-adapter.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DEFAULT_SPEC_DIR =
  process.env.THEOREM_LC_SPEC_DIR ??
  '/Users/travisgilbert/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/spec'

function tryCmd(bin, args) {
  try {
    return execFileSync(bin, args, { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

async function main() {
  const passThroughArgs = process.argv.slice(2)
  const evidenceRoot = resolve(WORKTREE_ROOT, 'docs/plans/evidence/live-computation-1.0')
  const runsRoot = resolve(evidenceRoot, 'runs')
  await mkdir(runsRoot, { recursive: true })

  const envManifestPath = resolve(evidenceRoot, 'environment-manifest.json')
  const storeDaemonSha256 = sha256Hex(await readFile(STORE_DAEMON_PATH))
  const adapterSha256 = sha256Hex(await readFile(ADAPTER_ENTRY_PATH))

  const envManifest = {
    schema: 'theorem.live-computation.environment-manifest/1',
    id: `macos-${os.arch()}-${os.release()}-chrome-webgpu-metal3`,
    recordedAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? 'unknown',
    nodeVersion: process.version,
    bunVersion: tryCmd('bun', ['--version']),
    python3Version: tryCmd('python3', ['--version']),
    chromeVersion: tryCmd('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--version']),
    baseUrl: DEFAULT_BASE_URL,
    helpers: {
      adapterEntry: { path: ADAPTER_ENTRY_PATH, sha256: adapterSha256 },
      storeDaemon: { path: STORE_DAEMON_PATH, sha256: storeDaemonSha256 },
    },
  }
  await writeFile(envManifestPath, JSON.stringify(envManifest, null, 2) + '\n')

  // Observe live connected candidate
  const observed = await observeConnectedCandidate({
    worktreeRoot: WORKTREE_ROOT,
    backendRoot: BACKEND_ROOT,
    baseUrl: DEFAULT_BASE_URL,
    envManifestPath,
  })

  // Read sealed spec metadata without modifying any sealed file
  const specBytes = await readFile(resolve(DEFAULT_SPEC_DIR, 'SPECIFICATION.md'))
  const criteriaBytes = await readFile(resolve(DEFAULT_SPEC_DIR, 'acceptance/criteria.json'))
  const criteria = JSON.parse(criteriaBytes.toString('utf8'))
  const pkgManifest = JSON.parse(
    await readFile(resolve(DEFAULT_SPEC_DIR, 'PACKAGE-MANIFEST.json'), 'utf8'),
  )

  const runId = `lc1-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const bindingEnvelope = {
    note: 'Observed connected candidate binding for diagnostic execution of the unmodified sealed acceptance suite. officialAcceptance remains false until independently run and accepted.',
    binding: {
      spec: {
        id: 'THEOREM-LIVE-COMPUTATION',
        version: '1.0',
        sha256: sha256Hex(specBytes),
      },
      criteria: {
        sha256: sha256Hex(criteriaBytes),
        ids: criteria.criteria.map((c) => c.id),
        denominator: criteria.denominator,
      },
      candidate: observed.observedBinding.candidate,
      suite: {
        sha256: pkgManifest.evaluatorInputSha256,
      },
      adapter: {
        sha256: adapterSha256,
      },
      dependencies: observed.observedBinding.dependencies,
      environment: observed.observedBinding.environment,
      run: {
        id: runId,
      },
    },
  }

  const bindingPath = resolve(runsRoot, `${runId}-binding.json`)
  const outDir = resolve(runsRoot, runId)
  await writeFile(bindingPath, JSON.stringify(bindingEnvelope, null, 2) + '\n')

  const sealedRunner = resolve(DEFAULT_SPEC_DIR, 'acceptance/run.mjs')
  const childArgs = [
    sealedRunner,
    '--adapter',
    ADAPTER_ENTRY_PATH,
    '--binding',
    bindingPath,
    '--out',
    outDir,
    ...passThroughArgs,
  ]

  console.log(`Running unmodified sealed suite: ${process.execPath} ${childArgs.join(' ')}`)
  const exitCode = await new Promise((done, reject) => {
    const child = spawn(process.execPath, childArgs, {
      stdio: 'inherit',
      env: {
        ...process.env,
        THEOREM_LC_ENV_MANIFEST: envManifestPath,
        THEOREM_BACKEND_ROOT: BACKEND_ROOT,
        LC_BASE_URL: DEFAULT_BASE_URL,
      },
    })
    child.on('error', reject)
    child.on('close', (code, signal) => done(signal ? 1 : (code ?? 1)))
  })

  console.log(`\nSealed runner exited with code ${exitCode}. Output directory: ${outDir}`)
  process.exit(exitCode)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
