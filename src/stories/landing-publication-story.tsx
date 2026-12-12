// SOURCING: the publication stage as a visitor's page runs it
// (components/immersive/publication-stage), fed a projection built here from
// the landing App's own source (Vite `?raw`) and its digest
// (lib/blocks/artifact-runtime digestBytes, the one the stage checks). No
// Theorem backend is read: the stage's live workspace says what this page can
// and cannot reach. For reviewing the authored App's beats before publishing.
import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import LANDING from '../../publications/theorem-landing/index.html?raw'
import { PublicationStage } from '@/components/immersive/publication-stage'
import { digestBytes } from '@/lib/blocks/artifact-runtime'
import type { PublicProjection } from '@/lib/theorem/immersive-publication'

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})

export function LandingPublicationStory() {
  const [projection, setProjection] = useState<PublicProjection>()
  useEffect(() => {
    void digestBytes(new TextEncoder().encode(LANDING)).then((digest) =>
      setProjection({
        schema: 'theorem.immersive-publication/1',
        slug: 'landing-preview',
        revision: `sha256:${'0'.repeat(64)}`,
        title: 'Theorem. The user agent.',
        description: 'Preview of the landing publication.',
        runtime: {
          artifactRuntime: 'theorem.artifact-runtime/1',
          surfaces: 'theorem.immersive-surfaces/1',
        },
        grants: {
          surfaces: [
            'thread',
            'composer',
            'xanadu-branch',
            'artifact-inspect',
            'cad-part',
          ],
          operations: ['xanadu.expand'],
        },
        fallback: { text: 'Preview.' },
        entry: { guided: false },
        artifact: {
          contentDigest: digest,
          sourceDigest: digest,
          source: LANDING,
        },
      }),
    )
  }, [])
  if (!projection) return <p className="p-6 text-sm">Preparing the preview…</p>
  return (
    <QueryClientProvider client={client}>
      <PublicationStage projection={projection} />
    </QueryClientProvider>
  )
}
