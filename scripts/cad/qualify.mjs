#!/usr/bin/env node
// SOURCING: the packages' own wasm-bindgen glue, loaded the way the app loads
// it (src/lib/patch/studio.ts for Studio, part.worker.ts's init for spatial).
//
// Loads a built package and calls into it: the qualification lane's smoke that
// the bytes instantiate and answer, before anything is published.
//
//   node scripts/cad/qualify.mjs <spatial|studio> <package-dir>
//
// It runs the candidate's code, so it belongs in the untrusted build job, never
// in the publisher. Studio's gzip is decompressed exactly once, as the loader
// does: once must yield WebAssembly, so a doubly compressed file fails here.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d]
const GZIP_MAGIC = [0x1f, 0x8b]
const startsWith = (bytes, magic) =>
  magic.every((byte, at) => bytes[at] === byte)

export async function qualify(unit, dir) {
  if (unit === 'studio') {
    const gz = await readFile(join(dir, 'theorem_studio_bg.wasm.gz'))
    assert.ok(
      startsWith(gz, GZIP_MAGIC),
      'theorem_studio_bg.wasm.gz is not gzip',
    )
    const once = new Uint8Array(
      await new Response(
        new Response(gz).body.pipeThrough(new DecompressionStream('gzip')),
      ).arrayBuffer(),
    )
    assert.ok(
      startsWith(once, WASM_MAGIC),
      'one decompression does not yield WebAssembly',
    )
    const studio = await import(
      pathToFileURL(join(dir, 'theorem_studio.js')).href
    )
    await studio.default({
      module_or_path: new Response(once, {
        headers: { 'content-type': 'application/wasm' },
      }),
    })
    const addable = JSON.parse(studio.addable())
    assert.ok(
      Array.isArray(addable) && addable.length > 0,
      'Studio offers no features',
    )
    const blank = studio.blank_document('Part')
    const run = JSON.parse(studio.rebuild(blank.document, blank.blobs))
    assert.deepEqual(run.bodies, [], 'a blank document has parts')
    return { features: addable.length }
  }
  if (unit === 'spatial') {
    const wasm = await readFile(join(dir, 'theorem_spatial_cadrs_bg.wasm'))
    assert.ok(
      startsWith(wasm, WASM_MAGIC),
      'theorem_spatial_cadrs_bg.wasm is not WebAssembly',
    )
    const spatial = await import(
      pathToFileURL(join(dir, 'theorem_spatial_cadrs.js')).href
    )
    await spatial.default({ module_or_path: wasm })
    const view = JSON.parse(spatial.cadrs_standard_view_json('front'))
    assert.equal(typeof view, 'object', 'no standard view')
    const step = spatial.cadrs_grid_step_for(1, 8)
    assert.ok(Number.isFinite(step) && step > 0, 'no grid step')
    return { gridStep: step }
  }
  throw new Error(`unknown unit ${unit}`)
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [unit, dir] = process.argv.slice(2)
  qualify(unit, resolve(dir)).then(
    (result) => console.log(`${unit} qualifies ${JSON.stringify(result)}`),
    (error) => {
      console.error(`${unit} does not qualify: ${error.message}`)
      process.exit(1)
    },
  )
}
