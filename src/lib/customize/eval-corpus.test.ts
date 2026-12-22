// The corpus is shared with Platinum (`platinum-core/tests/fixtures`): the web
// and desktop hosts must give one answer for one bundle.
import releaseSync from '@jitl/quickjs-wasmfile-release-sync'
import { expect, test } from 'bun:test'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import { buildArtifactBundle } from './authoring'
import { computeBundleArtifactDigest } from './contracts'
import type { CustomizeArtifactBundle } from './contracts'
import corpusJson from './fixtures/customize_eval_corpus.json'
import type { PureBundleEvalResult } from './quickjs-sandbox'
import { runQuickJsBundleExport } from './quickjs-sandbox'
import type { ScopedReviewProjection } from './review-bridge'

interface CorpusCase {
  readonly name: string
  readonly source: string
  readonly compiled: string
  readonly settings: Record<string, unknown>
  readonly expected?: unknown
  readonly failure?: string
}

const corpus = corpusJson as unknown as {
  readonly projection: ScopedReviewProjection
  readonly bundle: CustomizeArtifactBundle
  readonly cases: readonly CorpusCase[]
}

function failureClass(error: string): string {
  if (error.includes('timed out')) return 'timeout'
  if (error.includes('out of memory')) return 'memory'
  if (/stack overflow|call stack/i.test(error)) return 'stack'
  if (error.includes('returned a Promise')) return 'promise'
  if (error.includes('empty/null')) return 'null'
  if (error.includes('does not export')) return 'export'
  return 'thrown'
}

function outcome(result: PureBundleEvalResult): unknown {
  return result.ok
    ? { expected: result.value }
    : { failure: failureClass(result.error) }
}

const quickjs = await newQuickJSWASMModuleFromVariant(releaseSync)

test.each(corpus.cases.map((entry) => [entry.name, entry] as const))(
  'corpus: %s',
  async (_name, entry) => {
    const bundle = await buildArtifactBundle({
      moduleId: 'test.grouping',
      entryPoint: 'src/index.ts',
      files: { 'src/index.ts': entry.source },
    })
    expect(bundle.compiled?.['src/index.ts']).toBe(entry.compiled)
    const result = runQuickJsBundleExport(quickjs, {
      bundle,
      projection: corpus.projection,
      settings: entry.settings,
    })
    expect(outcome(result)).toEqual(
      entry.failure ? { failure: entry.failure } : { expected: entry.expected },
    )
  },
)

test('the shared bundle keeps the digest every host recomputes', async () => {
  expect(await computeBundleArtifactDigest(corpus.bundle)).toBe(
    corpus.bundle.artifactDigest as `sha256:${string}`,
  )
})
