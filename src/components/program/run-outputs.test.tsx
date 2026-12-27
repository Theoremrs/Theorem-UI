// SOURCING: none — bun:test over RunOutputs for video outputs, downloadable sources,
// image regression, and unknown media type refusal.
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ASSET, installMediaFake, png } from '../../../test/media-theorem'
import { buttonNamed, cleanup, render, waitFor } from '../../../test/blocks/render'
import { RunOutputs } from './run-outputs'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
afterEach(async () => {
  await cleanup()
  fake?.restore()
  fake = undefined
})

const view = (node: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {node}
    </QueryClientProvider>,
  )

const VIDEO_ASSET =
  'asset:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const POSTER_ASSET =
  'asset:sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

describe('RunOutputs video, sources, image, and unknown media handling', () => {
  test('renders a video output with poster, controls, duration, provenance, download link, and sources without any <img>', async () => {
    fake = installMediaFake({ tools: { catalog: () => ({ catalog: { entries: [] }, published_blocks: [] }) } })
    const { container } = await view(
      <RunOutputs
        origin={{ runId: 'run-video-1', programId: 'prog-1' }}
        outputs={[
          {
            name: 'render',
            nodeId: 'render',
            port: 'video',
            kind: 'media',
            value: {
              assetId: VIDEO_ASSET,
              mediaType: 'video/mp4',
              width: 1920,
              height: 1080,
              durationS: 28.5,
              fps: 24,
              frameCount: 684,
              codec: 'h264',
              byteLength: 123456,
              posterAssetId: POSTER_ASSET,
              sources: [
                {
                  label: 'Blender scene',
                  assetId: 'asset:sha256:blend1',
                  mediaType: 'application/x-blender',
                  byteLength: 4096,
                },
                {
                  label: 'Camera rig',
                  assetId: 'asset:sha256:json1',
                  mediaType: 'application/json',
                  byteLength: 512,
                },
                {
                  label: 'Hero mesh',
                  assetId: 'asset:sha256:glb1',
                  mediaType: 'model/gltf-binary',
                  byteLength: 8192,
                },
                {
                  label: 'Poster frame',
                  assetId: POSTER_ASSET,
                  mediaType: 'image/png',
                },
                {
                  label: 'Raw export',
                  assetId: 'asset:sha256:notype1',
                },
              ],
            },
          },
        ]}
      />,
    )

    const video = container.querySelector('video')
    expect(video).toBeTruthy()
    expect(video?.getAttribute('src')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(VIDEO_ASSET)}`,
    )
    expect(video?.getAttribute('poster')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(POSTER_ASSET)}`,
    )
    expect(video?.hasAttribute('controls')).toBe(true)
    // A video is never handed to <img>.
    expect(container.querySelector('img')).toBeNull()
    expect(buttonNamed(container, 'Use as input')).toBeUndefined()

    // Duration and provenance are shown.
    expect(container.textContent).toContain('0:28')
    expect(container.textContent).toContain('Provenance')
    expect(container.textContent).toContain('run-video-1')
    expect(container.textContent).toContain('h264')

    // Download link carries matching .mp4 extension.
    expect(container.querySelector('a[download="render.mp4"]')).toBeTruthy()

    // Sources list downloads every linked file with sensible names and extensions,
    // including a source with no mediaType.
    const sourcesSection = container.querySelector('[data-slot="source-assets"]')
    expect(sourcesSection?.textContent).toContain('Sources')
    expect(sourcesSection?.querySelector('a[download="Blender-scene.blend"]')).toBeTruthy()
    expect(sourcesSection?.querySelector('a[download="Camera-rig.json"]')).toBeTruthy()
    expect(sourcesSection?.querySelector('a[download="Hero-mesh.glb"]')).toBeTruthy()
    expect(sourcesSection?.querySelector('a[download="Poster-frame.png"]')).toBeTruthy()
    const noTypeLink = sourcesSection?.querySelector('a[download="Raw-export"]')
    expect(noTypeLink).toBeTruthy()
    expect(noTypeLink?.getAttribute('href')).toBe(
      `/api/media/v1/assets/${encodeURIComponent('asset:sha256:notype1')}`,
    )
  })

  test('image output still renders as an image with Use as input', async () => {
    fake = installMediaFake({
      tools: { catalog: () => ({ catalog: { entries: [] }, published_blocks: [] }) },
      routes: { 'GET /api/media/v1/assets/:asset': png },
    })
    const { container } = await view(
      <RunOutputs
        origin={{}}
        outputs={[
          {
            name: 'image',
            nodeId: 'generate',
            port: 'asset',
            kind: 'media',
            value: { assetId: ASSET, mediaType: 'image/png' },
          },
        ]}
      />,
    )

    await waitFor(() => container.querySelector('img'))
    expect(container.querySelector('video')).toBeNull()
    expect(buttonNamed(container, 'Use as input')).toBeTruthy()
  })

  test('refuses an unknown media type by name without rendering <img> or <video>', async () => {
    fake = installMediaFake({ tools: { catalog: () => ({ catalog: { entries: [] }, published_blocks: [] }) } })
    const { container } = await view(
      <RunOutputs
        origin={{}}
        outputs={[
          {
            name: 'weird',
            nodeId: 'mystery',
            port: 'out',
            kind: 'media',
            value: {
              assetId: ASSET,
              mediaType: 'application/x-unknown-codec',
            },
          },
        ]}
      />,
    )

    const alert = container.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('application/x-unknown-codec')
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('video')).toBeNull()
  })
})

describe('RunOutputs while a run goes on and after', () => {
  const outputs = [
    {
      name: 'motion',
      nodeId: 'motion',
      port: 'recording',
      kind: 'recording',
      value: {
        recordingId: 'film:abc',
        samples: 994,
        parts: 16,
        contentDigest: 'sha256:motion',
      },
    },
    {
      name: 'film',
      nodeId: 'film',
      port: 'asset',
      kind: 'media',
      value: null,
    },
  ]
  const shown = async (live: boolean) => {
    fake = installMediaFake({
      tools: {
        catalog: () => ({ catalog: { entries: [] }, published_blocks: [] }),
      },
    })
    return view(
      <RunOutputs
        origin={{ runId: 'run-1' }}
        outputs={outputs}
        live={live}
      />,
    )
  }

  test('a result still to come is not an error, and a recording says what it holds', async () => {
    const { container } = await shown(true)
    expect(container.querySelector('[role=alert]')).toBeNull()
    expect(container.textContent).toContain('film: not made yet')
    expect(container.textContent).toContain('994 samples of 16 parts')
    expect(container.textContent).toContain('film:abc')
  })

  test('a run that ended without a result says so', async () => {
    const { container } = await shown(false)
    expect(container.textContent).toContain('film: not made in this run')
  })
})
