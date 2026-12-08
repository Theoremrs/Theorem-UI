import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import { MIXED_ARTIFACT_PART, readMixedArtifactPart } from './artifact-model'
import { representationOf } from './artifact-registry'
import './artifact-renderers'
import { LiveMixedArtifact } from './live-mixed-artifact'
import type { MixedArtifactWire } from '@/lib/tracker/api'

afterEach(() => cleanup())

function setInputValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const initialServerWire: MixedArtifactWire = {
  artifactId: 'sunset-poster',
  tenantId: 't1',
  title: 'Sunset Dock Poster',
  proceduralSource: '(scene (columns 2) (slot "hero"))',
  parameters: { columns: 2, palette: 'sunset-dock' },
  mediaSlots: {
    hero: {
      slotId: 'hero',
      assetId: 'asset:sha256:v1',
      generationId: 'gen-1',
      prompt: 'Harbor pier at dusk',
    },
  },
  revision: 2,
  feedback: [],
  revisionHistory: [],
}

describe('MixedArtifact real chat -> panel -> canvas integration', () => {
  test('readMixedArtifactPart parses server CHAT.MESSAGE.PART mixed_artifact and resolves renderer', () => {
    const serverEvent = {
      type: 'mixed_artifact',
      partId: 'part-mixed-1',
      artifactId: 'sunset-poster',
      revision: 2,
      title: 'Sunset Dock Poster',
      artifact: initialServerWire,
    }
    const artifact = readMixedArtifactPart(serverEvent)
    expect(artifact).toBeDefined()
    expect(artifact?.artifactId).toBe('sunset-poster')
    expect(artifact?.kind).toBe('mixed_artifact')
    expect(artifact?.revision).toBe('2')
    expect(MIXED_ARTIFACT_PART).toBe('theorem-mixed_artifact')

    const rep = representationOf(artifact!, 'interactive')
    expect(rep.contribution).toBe('theorem.mixed_artifact')
    expect(rep.renderer).toBe('theorem-mixed-artifact')
  })

  test('chat and canvas mounts share one canonical server record and revision cache', async () => {
    let serverRecord: MixedArtifactWire = structuredClone(initialServerWire)
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.endsWith('/api/artifacts/v1/mixed/sunset-poster') && method === 'GET') {
        return new Response(JSON.stringify({ artifact: serverRecord }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (
        url.endsWith('/api/artifacts/v1/mixed/sunset-poster/feedback') &&
        method === 'POST'
      ) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          summary: string
          slotId?: string
        }
        const entry = {
          feedbackId: 'fb:1',
          artifactRevision: serverRecord.revision,
          slotId: body.slotId ?? null,
          source: 'human_review' as const,
          status: 'open' as const,
          summary: body.summary,
          issues: [],
          authorPrincipal: 'user:travis',
          createdAtMs: Date.now(),
        }
        serverRecord = {
          ...serverRecord,
          feedback: [...(serverRecord.feedback ?? []), entry],
        }
        return new Response(
          JSON.stringify({ artifact: serverRecord, feedback: entry }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
    }) as typeof fetch

    try {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      const { container } = await render(
        <QueryClientProvider client={queryClient}>
          <div data-testid="chat-surface">
            <LiveMixedArtifact
              artifactId="sunset-poster"
              initialWire={initialServerWire}
            />
          </div>
          <div data-testid="canvas-surface">
            <LiveMixedArtifact artifactId="sunset-poster" />
          </div>
        </QueryClientProvider>,
      )

      // Flush initial GET query for canvas surface.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25))
      })

      const mounts = container.querySelectorAll('[data-mixed-artifact-id="sunset-poster"]')
      expect(mounts.length).toBe(2)

      // Submitting feedback on the chat surface updates the shared server record
      // and propagates immediately to the canvas surface without duplicate stores.
      const chatInput = container.querySelector<HTMLInputElement>(
        '[data-testid="chat-surface"] input[aria-label="Artifact feedback note"]',
      )
      expect(chatInput).not.toBeNull()
      await act(async () => {
        setInputValue(chatInput!, 'Add glowing amber lantern on pier')
      })
      const form = chatInput!.closest('form')
      expect(form).not.toBeNull()
      await act(async () => {
        form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        await new Promise((r) => setTimeout(r, 25))
      })

      const chatText =
        container.querySelector('[data-testid="chat-surface"]')?.textContent ?? ''
      const canvasText =
        container.querySelector('[data-testid="canvas-surface"]')?.textContent ?? ''
      expect(chatText).toContain('Add glowing amber lantern on pier')
      expect(canvasText).toContain('Add glowing amber lantern on pier')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('uploading an image via MixedArtifactSurface calls POST /api/media/v1/assets/upload and updates the slot cache', async () => {
    let serverRecord: MixedArtifactWire = structuredClone(initialServerWire)
    let uploadUrlSeen = ''
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.endsWith('/api/artifacts/v1/mixed/sunset-poster') && method === 'GET') {
        return new Response(JSON.stringify({ artifact: serverRecord }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/api/media/v1/assets/upload') && method === 'POST') {
        uploadUrlSeen = url
        serverRecord = {
          ...serverRecord,
          revision: serverRecord.revision + 1,
          mediaSlots: {
            ...serverRecord.mediaSlots,
            hero: {
              slotId: 'hero',
              assetId: 'asset:sha256:uploaded-photo-1',
              generationId: 'upload:local-1',
              prompt: 'Uploaded image: photo.png',
            },
          },
        }
        return new Response(
          JSON.stringify({
            asset: {
              assetId: 'asset:sha256:uploaded-photo-1',
              digest: 'uploaded-photo-1',
              mediaType: 'image/png',
              byteLength: 4,
              generationId: 'upload:local-1',
              modelId: 'user:upload',
              prompt: 'Uploaded image: photo.png',
              contentUrl: '/api/media/v1/assets/asset%3Asha256%3Auploaded-photo-1',
            },
            contentUrl: '/api/media/v1/assets/asset%3Asha256%3Auploaded-photo-1',
            artifact: serverRecord,
            slotId: 'hero',
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
    }) as typeof fetch

    try {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      const { container } = await render(
        <QueryClientProvider client={queryClient}>
          <LiveMixedArtifact
            artifactId="sunset-poster"
            initialWire={initialServerWire}
          />
        </QueryClientProvider>,
      )

      const fileInput = container.querySelector<HTMLInputElement>(
        'input[aria-label="Upload image into media slot"]',
      )
      expect(fileInput).not.toBeNull()
      const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'photo.png', {
        type: 'image/png',
      })
      Object.defineProperty(fileInput!, 'files', {
        configurable: true,
        value: [file],
      })
      await act(async () => {
        fileInput!.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 25))
      })

      expect(uploadUrlSeen).toContain('artifactId=sunset-poster')
      expect(uploadUrlSeen).toContain('slotId=hero')
      expect(
        container.querySelector('[data-asset-id="asset:sha256:uploaded-photo-1"]'),
      ).not.toBeNull()
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
