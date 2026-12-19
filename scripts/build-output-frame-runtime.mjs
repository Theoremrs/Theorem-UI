// SOURCING: builds the pinned @nteract/output-frame package outputs using local
// esbuild + tsc (zero remote install scripts, zero network access):
//   1. Verifies packages/output-frame/UPSTREAM_MANIFEST.json (all 23 verbatim files).
//   2. Builds packages/output-frame/dist/*.js + *.d.ts so Theorem-UI consumes
//      the pinned package with 0 edits to upstream sources and 0 root tsconfig conflicts.
//   3. Builds src/lib/output-frame/frame-runtime.gen.ts (minified ES2022 classic IIFE).
// Follows upstream apps/pages/scripts/build-output.mjs at commit
// 29fbe1dd35157de90f42d44e840a5c17353dc021 (BSD-3-Clause).
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BOOTSTRAP_SCRIPT } from '../packages/output-frame/src/bootstrap.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const pkgDir = path.join(root, 'packages/output-frame')
const distDir = path.join(pkgDir, 'dist')
const manifestPath = path.join(pkgDir, 'UPSTREAM_MANIFEST.json')
const outPath = path.join(root, 'src/lib/output-frame/frame-runtime.gen.ts')
const liveOutPath = path.join(
  root,
  'src/lib/output-frame/live-comm-runtime.gen.ts',
)

const DIST_ENTRIES = [
  'host',
  'bootstrap',
  'schema',
  'context',
  'lifecycle',
  'payload',
  'import-map',
]

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

export async function verifyUpstreamManifest() {
  const raw = await readFile(manifestPath, 'utf8')
  const manifest = JSON.parse(raw)
  const files = manifest.files
  if (!files || typeof files !== 'object') {
    throw new Error('UPSTREAM_MANIFEST.json is missing its files table.')
  }
  for (const [relPath, expected] of Object.entries(files)) {
    const abs = path.join(pkgDir, relPath)
    const bytes = await readFile(abs)
    const digest = sha256(bytes)
    if (bytes.byteLength !== expected.bytes || digest !== expected.sha256) {
      throw new Error(
        `Upstream integrity mismatch for packages/output-frame/${relPath}: ` +
          `expected ${expected.bytes} bytes / ${expected.sha256}, got ${bytes.byteLength} bytes / ${digest}`,
      )
    }
  }
  return manifest
}

export async function buildPackageDist() {
  await mkdir(distDir, { recursive: true })
  const built = new Map()
  for (const name of DIST_ENTRIES) {
    const result = await build({
      entryPoints: [path.join(pkgDir, 'src', `${name}.ts`)],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      external: ['rxjs'],
      write: false,
      legalComments: 'none',
    })
    const output = result.outputFiles[0]
    if (!output) throw new Error(`esbuild emitted no output for ${name}.ts`)
    built.set(`${name}.js`, output.text)
  }
  return built
}

export async function buildFrameRuntimeText() {
  const result = await build({
    stdin: {
      contents: [
        'import styles from "./packages/output-frame/src/styles.css";',
        'import { installRuntime } from "./packages/output-frame/src/runtime.ts";',
        'installRuntime(styles);',
      ].join('\n'),
      resolveDir: root,
      sourcefile: 'frame-runtime.mjs',
    },
    bundle: true,
    loader: { '.css': 'text' },
    // Classic IIFE with strict-mode banner: an import map appended at mount
    // applies only while no ES module has loaded in the frame yet.
    format: 'iife',
    banner: { js: '"use strict";' },
    write: false,
    minify: true,
    target: 'es2022',
    metafile: true,
    legalComments: 'none',
  })
  const imports = Object.values(result.metafile.outputs).flatMap(
    (output) => output.imports,
  )
  if (imports.length > 0) {
    throw new Error(
      `Frame runtime must be self-contained, found external imports: ${imports.map((item) => item.path).join(', ')}`,
    )
  }
  const output = result.outputFiles[0]
  if (!output) throw new Error('esbuild emitted no output for frame runtime.')
  return output.text
}

export async function buildLiveCommRuntimeText() {
  const result = await build({
    stdin: {
      contents: [
        'import styles from "./packages/output-frame/src/styles.css";',
        'import { installLiveCommRuntime } from "./src/lib/output-frame/live-comm-frame-entry.ts";',
        'installLiveCommRuntime(styles);',
      ].join('\n'),
      resolveDir: root,
      sourcefile: 'live-comm-frame-runtime.mjs',
    },
    bundle: true,
    loader: { '.css': 'text' },
    format: 'iife',
    banner: { js: '"use strict";' },
    write: false,
    minify: true,
    target: 'es2022',
    metafile: true,
    legalComments: 'none',
  })
  const imports = Object.values(result.metafile.outputs).flatMap(
    (output) => output.imports,
  )
  if (imports.length > 0) {
    throw new Error(
      `Live comm frame runtime must be self-contained, found external imports: ${imports.map((item) => item.path).join(', ')}`,
    )
  }
  const output = result.outputFiles[0]
  if (!output) {
    throw new Error('esbuild emitted no output for live comm frame runtime.')
  }
  return output.text
}

export async function generateFrameRuntimeSource() {
  const manifest = await verifyUpstreamManifest()
  const runtimeText = await buildFrameRuntimeText()
  const liveRuntimeText = await buildLiveCommRuntimeText()
  const bootstrapDigest = sha256(BOOTSTRAP_SCRIPT)
  const runtimeDigest = sha256(runtimeText)
  const liveRuntimeDigest = sha256(liveRuntimeText)
  const source = [
    '// GENERATED by scripts/build-output-frame-runtime.mjs — do not edit by hand.',
    `// Source: ${manifest.repository} (${manifest.package}@${manifest.version}, ${manifest.license})`,
    `// Commit: ${manifest.commit}`,
    '',
    `export const UPSTREAM_COMMIT = ${JSON.stringify(manifest.commit)} as const`,
    `export const FRAME_BOOTSTRAP_SHA256 = ${JSON.stringify(bootstrapDigest)} as const`,
    `export const FRAME_RUNTIME_SHA256 = ${JSON.stringify(runtimeDigest)} as const`,
    `export const FRAME_RUNTIME = ${JSON.stringify(runtimeText)}`,
    '',
  ].join('\n')
  const liveSource = [
    '// GENERATED by scripts/build-output-frame-runtime.mjs — do not edit by hand.',
    `// Live kernel-backed AFM runtime (Slice 2b, TR-NC-012) over ${manifest.package}@${manifest.version} (${manifest.license})`,
    `// Upstream base commit: ${manifest.commit}`,
    '',
    `export const LIVE_COMM_RUNTIME_SHA256 = ${JSON.stringify(liveRuntimeDigest)} as const`,
    `export const LIVE_COMM_FRAME_RUNTIME = ${JSON.stringify(liveRuntimeText)}`,
    '',
  ].join('\n')
  return {
    source,
    liveSource,
    manifest,
    bootstrapDigest,
    runtimeDigest,
    liveRuntimeDigest,
    runtimeBytes: Buffer.byteLength(runtimeText, 'utf8'),
    liveRuntimeBytes: Buffer.byteLength(liveRuntimeText, 'utf8'),
  }
}

if (import.meta.main) {
  const verifyOnly = process.argv.includes('--verify')
  const distFiles = await buildPackageDist()
  if (!verifyOnly) {
    for (const [name, content] of distFiles.entries()) {
      await writeFile(path.join(distDir, name), content, 'utf8')
    }
    const tscBin = path.join(root, 'node_modules/.bin/tsc')
    execFileSync(tscBin, ['-p', path.join(pkgDir, 'tsconfig.json')], {
      stdio: 'inherit',
    })
  }
  const built = await generateFrameRuntimeSource()
  if (verifyOnly) {
    const existing = await readFile(outPath, 'utf8')
    if (existing !== built.source) {
      throw new Error(
        'src/lib/output-frame/frame-runtime.gen.ts is out of date. Run `bun run build:output-frame`.',
      )
    }
    const existingLive = await readFile(liveOutPath, 'utf8')
    if (existingLive !== built.liveSource) {
      throw new Error(
        'src/lib/output-frame/live-comm-runtime.gen.ts is out of date. Run `bun run build:output-frame`.',
      )
    }
    for (const [name, expected] of distFiles.entries()) {
      const actual = await readFile(path.join(distDir, name), 'utf8')
      if (actual !== expected) {
        throw new Error(
          `packages/output-frame/dist/${name} is out of date. Run \`bun run build:output-frame\`.`,
        )
      }
    }
    console.log(
      `[output-frame] verified manifest (${Object.keys(built.manifest.files).length} files), ${distFiles.size} dist modules, local runtime (${built.runtimeBytes} B), and live-comm runtime (${built.liveRuntimeBytes} B)`,
    )
  } else {
    await mkdir(path.dirname(outPath), { recursive: true })
    await writeFile(outPath, built.source, 'utf8')
    await writeFile(liveOutPath, built.liveSource, 'utf8')
    console.log(
      `[output-frame] built ${distFiles.size} dist modules + declarations, frame-runtime.gen.ts (${built.runtimeBytes} B), and live-comm-runtime.gen.ts (${built.liveRuntimeBytes} B)`,
    )
  }
}
