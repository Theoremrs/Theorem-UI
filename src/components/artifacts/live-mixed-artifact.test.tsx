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

  test('HC-13 & HC-16: mounted spatial conditioning inspector renders passes, switches tabs via keyboard, refuses unsupported structural mode, and preserves unrelated assets', async () => {
    const serverRecord: MixedArtifactWire = structuredClone(initialServerWire)
    let sceneRevision = 0
    let lastSavedYaw = 0
    const learningOptOutUpdates: boolean[] = []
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
      if (url.endsWith('/api/media/v1/conditioning/scenes') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          sceneId: string
          title?: string
          authoritativeKind: string
          editableParameters?: { rig?: { rootYawDeg?: number } }
        }
        sceneRevision += 1
        lastSavedYaw = body.editableParameters?.rig?.rootYawDeg ?? 0
        return new Response(
          JSON.stringify({
            scene: {
              sceneId: body.sceneId,
              tenantId: 't1',
              revision: sceneRevision,
              title: body.title ?? 'Fictional Clothed Articulated Rig',
              authoritativeKind: body.authoritativeKind,
              coordinateFrame: 'right_handed_y_up_meters',
              editableParameters: body.editableParameters ?? {},
              updatedAtMs: Date.now(),
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.includes('/api/media/v1/conditioning/scenes/') && url.endsWith('/render') && method === 'POST') {
        return new Response(
          JSON.stringify({
            scene: {
              sceneId: 'fictional-rig-studio',
              tenantId: 't1',
              revision: sceneRevision,
              title: 'Fictional Clothed Articulated Rig',
              authoritativeKind: 'fictional_articulated_rig',
              coordinateFrame: 'right_handed_y_up_meters',
              editableParameters: { rig: { rootYawDeg: lastSavedYaw } },
              updatedAtMs: Date.now(),
            },
            camera: {
              cameraId: 'cam:studio-main',
              revision: 1,
              position: [0.35, 1.15, 2.85],
              target: [0, 0.78, -0.15],
              up: [0, 1, 0],
              projection: { kind: 'perspective', fov_y_deg: 42 },
              extent: [128, 128],
              nearM: 0.1,
              farM: 25,
            },
            passes: [
              {
                passId: 'pass:shaded',
                kind: 'shaded_scene',
                assetId: 'asset:sha256:pass-shaded',
                contentUrl: '/api/media/v1/assets/asset%3Asha256%3Apass-shaded',
                sceneId: 'fictional-rig-studio',
                sceneRevision,
                cameraId: 'cam:studio-main',
                cameraRevision: 1,
                coordinateFrame: 'right_handed_y_up_meters',
                extent: [128, 128],
                semanticTag: 'shaded_scene',
              },
              {
                passId: 'pass:depth',
                kind: 'depth',
                assetId: 'asset:sha256:pass-depth',
                contentUrl: '/api/media/v1/assets/asset%3Asha256%3Apass-depth',
                sceneId: 'fictional-rig-studio',
                sceneRevision,
                cameraId: 'cam:studio-main',
                cameraRevision: 1,
                coordinateFrame: 'right_handed_y_up_meters',
                extent: [128, 128],
                semanticTag: 'depth',
              },
              {
                passId: 'pass:pose',
                kind: 'pose_landmarks',
                assetId: 'asset:sha256:pass-pose',
                contentUrl: '/api/media/v1/assets/asset%3Asha256%3Apass-pose',
                sceneId: 'fictional-rig-studio',
                sceneRevision,
                cameraId: 'cam:studio-main',
                cameraRevision: 1,
                coordinateFrame: 'right_handed_y_up_meters',
                extent: [128, 128],
                semanticTag: 'pose_landmarks',
              },
            ],
            contactPlausibility: {
              sceneId: 'fictional-rig-studio',
              sceneRevision,
              preset: 'standing_neutral',
              pelvisToSeatClearanceM: null,
              leftFootToFloorM: 0.0,
              rightFootToFloorM: 0.0,
              maxPenetrationDepthM: 0.0,
              seatContactSupported: false,
              floorContactSupported: true,
              unsupportedFloating: false,
              penetrationDetected: false,
              centerOfMassOverSupport: true,
              physicsSimulated: false,
              unsupportedPhysicsNotes: [],
              diagnostics: [],
            },
            paidInferenceInvoked: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/media/v1/conditioning/execute') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          requestedMode: { mode: string }
          modelId: string
        }
        if (body.requestedMode.mode === 'dedicated_structural') {
          return new Response(
            JSON.stringify({
              receipt: {
                receiptId: 'rcpt:refuse-1',
                requestId: 'req:1',
                tenantId: 't1',
                sceneId: 'fictional-rig-studio',
                sceneRevision,
                cameraId: 'cam:studio-main',
                cameraRevision: 1,
                requestedMode: body.requestedMode,
                effectiveMode: null,
                downgraded: false,
                provider: 'openrouter',
                modelId: body.modelId,
                adapterRevision: 'openrouter-images/v1',
                effectiveMaxReferences: 3,
                outputAssetId: null,
                estimatedCostUsd: 0,
                errorKind: 'unsupported_controls',
                errorDetail: 'generic reference images are not structural conditioning',
                adherenceAssessed: false,
                staleFenced: false,
                learningEligible: false,
                createdAtMs: Date.now(),
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            receipt: {
              receiptId: 'rcpt:det-1',
              requestId: 'req:2',
              tenantId: 't1',
              sceneId: 'fictional-rig-studio',
              sceneRevision,
              cameraId: 'cam:studio-main',
              cameraRevision: 1,
              requestedMode: body.requestedMode,
              effectiveMode: body.requestedMode,
              downgraded: false,
              provider: 'theorem:native',
              modelId: body.modelId,
              adapterRevision: 'theorem-deterministic/v1',
              effectiveMaxReferences: 0,
              outputAssetId: 'asset:sha256:pass-shaded',
              outputByteLength: 4096,
              estimatedCostUsd: 0,
              adherenceAssessed: true,
              staleFenced: false,
              learningEligible: !learningOptOutUpdates.at(-1),
              createdAtMs: Date.now(),
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/media/v1/conditioning/learning-policy') && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { experienceOptOut: boolean }
        learningOptOutUpdates.push(body.experienceOptOut)
        return new Response(
          JSON.stringify({
            policy: {
              tenantId: 't1',
              experienceOptOut: body.experienceOptOut,
              allowPrivatePortraitTraining: false,
              updatedAtMs: Date.now(),
            },
          }),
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
          <LiveMixedArtifact
            artifactId="sunset-poster"
            initialWire={initialServerWire}
          />
        </QueryClientProvider>,
      )

      // Open spatial conditioning inspector
      const toggleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Open spatial inspector'),
      )
      expect(toggleBtn).toBeDefined()
      await act(async () => {
        toggleBtn!.click()
      })

      // Edit native rig parameter and render deterministic passes
      const yawInput = container.querySelector<HTMLInputElement>(
        'input[aria-label="Native rig yaw degrees"]',
      )
      expect(yawInput).not.toBeNull()
      await act(async () => {
        setInputValue(yawInput!, '35')
      })

      const renderBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Render deterministic passes'),
      )
      await act(async () => {
        renderBtn!.click()
        await new Promise((r) => setTimeout(r, 25))
      })

      expect(lastSavedYaw).toBe(35)
      // Existing unrelated hero asset remains intact (`HC-05`, `HC-13`)
      expect(container.querySelector('[data-asset-id="asset:sha256:v1"]')).not.toBeNull()

      // Verify Modern Web Guidance tablist accessibility: no aria-controls, keyboard ArrowRight selects Depth
      const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      expect(tabs.length).toBe(3)
      expect(tabs[0]!.getAttribute('aria-selected')).toBe('true')
      expect(tabs[0]!.hasAttribute('aria-controls')).toBe(false)
      await act(async () => {
        tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      })
      expect(tabs[1]!.getAttribute('aria-selected')).toBe('true')
      const panels = Array.from(container.querySelectorAll<HTMLElement>('[role="tabpanel"]'))
      expect(panels[0]!.hidden).toBe(true)
      expect(panels[1]!.hidden).toBe(false)

      // Toggle learning opt-out (`HC-16`)
      const optOutBox = container.querySelector<HTMLInputElement>(
        'input[aria-label="Opt out of learning and training corpus"]',
      )
      await act(async () => {
        optOutBox!.click()
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(learningOptOutUpdates).toEqual([true])

      // Request unsupported dedicated_structural mode -> must surface explicit refusal
      const modeSelect = container.querySelector<HTMLSelectElement>(
        'select[aria-label="Conditioning mode"]',
      )
      await act(async () => {
        modeSelect!.value = 'dedicated_structural'
        modeSelect!.dispatchEvent(new Event('change', { bubbles: true }))
      })
      const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Run conditioning'),
      )
      await act(async () => {
        runBtn!.click()
        await new Promise((r) => setTimeout(r, 25))
      })
      const refusal = container.querySelector('[data-slot="conditioning-refusal"]')
      expect(refusal?.textContent).toContain('unsupported_controls')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('HC-15: ordinary clothed portrait participant review blocks biometric/anatomical terms with accessible error state and saves valid qualitative feedback', async () => {
    const serverRecord: MixedArtifactWire = structuredClone(initialServerWire)
    let postedReviews = 0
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
      if (url.endsWith('/api/media/v1/conditioning/reviews') && method === 'POST') {
        postedReviews += 1
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          referenceId: string
          candidateAssetIds: string[]
          preferredCandidateAssetId?: string
          feelsRepresentative: boolean
          qualitativeNotes: string
        }
        return new Response(
          JSON.stringify({
            review: {
              reviewId: 'review:clothed-1',
              tenantId: 't1',
              participantPrincipal: 'user:travis',
              ...body,
              createdAtMs: Date.now(),
            },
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

      const toggleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Open spatial inspector'),
      )
      await act(async () => {
        toggleBtn!.click()
      })

      const notesInput = container.querySelector<HTMLInputElement>(
        'input[aria-label="Qualitative participant review notes"]',
      )
      const form = container.querySelector<HTMLFormElement>(
        'form[data-slot="portrait-participant-review"]',
      )
      expect(notesInput?.getAttribute('aria-invalid')).toBe('false')
      expect(notesInput?.hasAttribute('aria-describedby')).toBe(false)

      // Forbidden biometric term must be rejected client-side before POST with accessible aria-invalid + aria-describedby
      await act(async () => {
        setInputValue(notesInput!, 'biometric_score 0.98 and inferred_bmi normal')
      })
      await act(async () => {
        form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(postedReviews).toBe(0)
      expect(notesInput?.getAttribute('aria-invalid')).toBe('true')
      expect(notesInput?.hasAttribute('aria-describedby')).toBe(true)

      // Valid qualitative clothed portrait review saves cleanly
      await act(async () => {
        setInputValue(notesInput!, 'Warm studio window light feels natural and representative.')
      })
      await act(async () => {
        form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(postedReviews).toBe(1)
      expect(notesInput?.getAttribute('aria-invalid')).toBe('false')
      expect(container.textContent).toContain('Saved review:clothed-1')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
