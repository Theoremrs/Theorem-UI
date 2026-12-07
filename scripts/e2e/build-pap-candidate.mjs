#!/usr/bin/env node
/**
 * Generates an evaluator-style candidate manifest bound to the current exact
 * frontend/backend Git commits, specification bytes, runtime closures, and
 * deterministic font atlas digests.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const FRONTEND_ROOT = resolve(__dirname, '../..')
const BACKEND_ROOT =
  process.env.THEOREM_BACKEND_ROOT ??
  '/Users/travisgilbert/Tech Dev Local/Creative/Theorem/.claude/worktrees/live-computation-1.0'
const SPEC_PATH =
  process.env.PAP_SPEC_PATH ??
  '/Users/travisgilbert/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/26ef8cd6-0344-4233-9db1-3f8a5f3ab840/scratch/spec-pack/playcanvas-artifact-pipeline-1.0/SPEC-PLAYCANVAS-ARTIFACT-PIPELINE-1.0.md'

const outPath = process.argv[2]
if (!outPath) {
  console.error('Usage: node build-pap-candidate.mjs <output-candidate.json>')
  process.exit(1)
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const head = (cwd) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim()

const frontendCommit = head(FRONTEND_ROOT)
const backendCommit = head(BACKEND_ROOT)
const specBytes = await readFile(SPEC_PATH)
const specSha256 = sha256(specBytes)

const hostPkg = JSON.parse(await readFile(resolve(FRONTEND_ROOT, 'package.json'), 'utf8'))
const pcManifest = JSON.parse(
  await readFile(resolve(FRONTEND_ROOT, 'packages/playcanvas-runtime/closure-manifest.json'), 'utf8'),
)
const tmManifest = JSON.parse(
  await readFile(resolve(FRONTEND_ROOT, 'packages/textmode-runtime/closure-manifest.json'), 'utf8'),
)
const lumaPkg = JSON.parse(
  await readFile(resolve(FRONTEND_ROOT, 'packages/luma-v10/package.json'), 'utf8'),
)
const atlasDir = resolve(FRONTEND_ROOT, 'packages/textmode-runtime/atlas')
const fontAtlasSha = sha256(await readFile(resolve(atlasDir, 'atlas.png')))
const metricsSha = sha256(await readFile(resolve(atlasDir, 'metrics.json')))
const calSha = sha256(await readFile(resolve(atlasDir, 'luminance-calibration.json')))

const buildFingerprint = sha256(
  Buffer.from(
    JSON.stringify({
      frontendCommit,
      backendCommit,
      playcanvasClosureSha256: pcManifest.sha256,
      textmodeClosureSha256: tmManifest.sha256,
      fontAtlasSha,
      metricsSha,
      calSha,
    }),
    'utf8',
  ),
)

const candidate = {
  schema: 'theorem.pap-candidate/1',
  specId: 'playcanvas-artifact-pipeline/1.0',
  specSha256,
  frontendCommit,
  backendCommit,
  buildSha256: buildFingerprint,
  packageSchema: 'theorem.procedural-package/2',
  dependencies: {
    playcanvas: pcManifest.version,
    'textmode.js': tmManifest.version,
    '@luma.gl/core': String(lumaPkg.dependencies?.['@luma.gl/core'] ?? '10.0.0').replace(/^[^\d]*/, ''),
    '@luma.gl/engine': String(lumaPkg.dependencies?.['@luma.gl/engine'] ?? '10.0.0').replace(/^[^\d]*/, ''),
    '@luma.gl/graph': String(lumaPkg.dependencies?.['@luma.gl/graph'] ?? '10.0.0').replace(/^[^\d]*/, ''),
    '@luma.gl/shaders': String(lumaPkg.dependencies?.['@luma.gl/shaders'] ?? '10.0.0').replace(/^[^\d]*/, ''),
  },
  hostLumaVersion: String(hostPkg.dependencies?.['@luma.gl/core'] ?? '9.3.6').replace(/^[^\d]*/, ''),
  fontAtlas: {
    sha256: fontAtlasSha,
    metricsSha256: metricsSha,
    luminanceCalibrationSha256: calSha,
  },
}

await writeFile(resolve(outPath), JSON.stringify(candidate, null, 2) + '\n', 'utf8')
console.log(`Wrote candidate manifest to ${resolve(outPath)} (frontend=${frontendCommit.slice(0, 10)}, backend=${backendCommit.slice(0, 10)})`)
