// SOURCING: bun:test with test/blocks/render (react-dom/client under act in
// happy-dom). The stage is rendered as a visitor's browser would: the source
// and its recorded digest come from the public projection.
import { afterEach, describe, expect, test } from 'bun:test'
import { SOURCE_MISMATCH } from '@/components/artifacts/hosted-page'
import { LIMITED_SANDBOX, openFrame } from '@/lib/blocks/executor'
import type { PublicProjection } from '@/lib/theorem/immersive-publication'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { PublicationStage } from './publication-stage'

const SOURCE = '<p>app</p>'
// sha256 of SOURCE, as Theorem records it in the public projection.
const SOURCE_DIGEST =
  'sha256:fa6746f825ab14d41abb4df2cbb6b8077199dae27059bf9d74d4b8181b320a84'

const projection = (source: string): PublicProjection => ({
  schema: 'theorem.immersive-publication/1',
  slug: 'reference',
  revision: `sha256:${'b'.repeat(64)}`,
  title: 'Reference',
  description: 'Two beats.',
  runtime: {
    artifactRuntime: 'theorem.artifact-runtime/1',
    surfaces: 'theorem.immersive-surfaces/1',
  },
  grants: { surfaces: ['artifact-inspect'] },
  fallback: { text: 'Text.' },
  entry: { guided: false },
  artifact: {
    contentDigest: `sha256:${'a'.repeat(64)}`,
    sourceDigest: SOURCE_DIGEST,
    source,
  },
})

afterEach(() => cleanup())

describe('the publication stage', () => {
  test('bytes that are not the ones published never run', async () => {
    const { container } = await render(
      <PublicationStage
        projection={projection(`${SOURCE}<script>tampered()</script>`)}
      />,
    )
    const alert = await waitFor(() => container.querySelector('[role="alert"]'))
    expect(alert.textContent).toContain(SOURCE_MISMATCH)
    expect(container.querySelector('iframe')).toBeNull()
  })

  test('the published bytes pass the check and go on to the page builder', async () => {
    // The builder bundles with esbuild-wasm, which runs only in a browser;
    // here it reports that, which shows the digest check let the bytes by.
    const { container } = await render(
      <PublicationStage projection={projection(SOURCE)} />,
    )
    const alert = await waitFor(() => container.querySelector('[role="alert"]'))
    expect(alert.textContent).not.toContain(SOURCE_MISMATCH)
  })
})

describe('the frame a publication runs in', () => {
  test('gets scripts and nothing else: no `allow` features, popups, forms or navigation', () => {
    const frame = document.createElement('iframe')
    openFrame(frame, true)
    expect(frame.getAttribute('sandbox')).toBe(LIMITED_SANDBOX)
    expect(LIMITED_SANDBOX).toBe('allow-scripts')
    expect(frame.getAttribute('allow')).toBeNull()
  })
})
