import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'

export const moduleDigest = 'f83b5715edf4a143931163ef853254f08cedd0b845293db25233b8c7d4009cb8'
export const bodyDigest = '92497366fe3fbc5625b4212039c0fd54c8a03d3b773b2af70ac8892b9d68890b'
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

export async function buildWorker() {
  const repo = join(import.meta.dirname, '../..')
  // Preserve the virtual source names of the reviewed deployment bundle.
  const staging = await mkdtemp(join(tmpdir(), 'theorem-output-frame-'))
  try {
    await mkdir(join(staging, 'source'))
    const sources = {
      'worker.ts': 'scripts/output-frame-worker/worker.ts',
      'source/bootstrap.ts': 'packages/output-frame/src/bootstrap.ts',
      'source/lifecycle.ts': 'packages/output-frame/src/lifecycle.ts',
      'listener-contract.ts': 'src/server/desktop/blocks/output-frame-contract.ts',
      'source/csp.ts': 'src/server/desktop/blocks/csp.ts',
      'source/document.ts': 'src/lib/blocks/document.ts',
    }
    await Promise.all(Object.entries(sources).map(([target, source]) =>
      copyFile(join(repo, source), join(staging, target)),
    ))
    const { metafile, outputFiles } = await build({
      absWorkingDir: staging,
      entryPoints: ['worker.ts'],
      outfile: 'worker.mjs',
      write: false,
      bundle: true,
      metafile: true,
      platform: 'neutral',
      format: 'esm',
      alias: {
        '@nteract/output-frame/bootstrap': './source/bootstrap.ts',
        '#/server/desktop/blocks/csp': './source/csp.ts',
        '#/server/desktop/blocks/output-frame-contract': './listener-contract.ts',
        '#/lib/blocks/document': './source/document.ts',
      },
    })
    assert.deepEqual(Object.keys(metafile.inputs).sort(),
      Object.keys(sources).sort())
    assert.deepEqual(metafile.outputs['worker.mjs'].imports, [])
    const bytes = outputFiles[0].contents
    assert.equal(digest(bytes), moduleDigest, 'Worker differs from the reviewed deployment module')
    return bytes
  } finally {
    await rm(staging, { recursive: true })
  }
}

if (import.meta.main) {
  const output = process.argv[2]
  assert.ok(output, 'Usage: bun scripts/output-frame-worker/build.mjs <output-file>')
  await writeFile(output, await buildWorker(), { flag: 'wx', mode: 0o600 })
  console.log(moduleDigest)
}
