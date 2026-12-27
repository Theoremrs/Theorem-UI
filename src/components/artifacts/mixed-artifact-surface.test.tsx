import { afterEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import { MixedArtifactSurface } from './mixed-artifact-surface'
import type {
  AppInstallationState,
  MixedEditableArtifactModel,
} from './mixed-artifact-surface'

afterEach(() => cleanup())

function setTextAreaValue(el: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function setInputValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function Harness() {
  const [artifact, setArtifact] = useState<MixedEditableArtifactModel>({
    artifactId: 'art-poster-1',
    title: 'Launch Poster',
    proceduralSource: '(scene (title "Theorem") (columns 2))',
    parameters: { columns: 2, accent: 'sunset' },
    mediaSlots: [
      {
        slotId: 'hero-backdrop',
        label: 'Hero Backdrop',
        assetId: 'asset:sha256:v1',
        contentUrl: 'data:image/png;base64,iVBORw0KGgo=',
        mediaType: 'image/png',
        prompt: 'warm harbor at dusk',
        modelId: 'openai/gpt-image-1',
        generationId: 'gen-1',
      },
    ],
  })

  const [installations, setInstallations] = useState<AppInstallationState[]>([
    {
      installationId: 'inst-alpha',
      appCompositionId: 'app-tracker-v1',
      label: 'Alpha Project',
      boundProgramIds: [],
      grants: ['tracker:read'],
      isolatedState: { filter: 'open' },
    },
    {
      installationId: 'inst-beta',
      appCompositionId: 'app-tracker-v1',
      label: 'Beta Project',
      boundProgramIds: ['prog:sha256:recalc'],
      grants: ['tracker:read', 'program:run'],
      isolatedState: { filter: 'all' },
    },
  ])

  return (
    <MixedArtifactSurface
      artifact={artifact}
      installations={installations}
      onUpdateProceduralSource={(next) =>
        setArtifact((prev) => ({ ...prev, proceduralSource: next }))
      }
      onUpdateParameter={(key, value) =>
        setArtifact((prev) => ({
          ...prev,
          parameters: { ...prev.parameters, [key]: value },
        }))
      }
      onRegenerateSlot={(slotId, prompt) => {
        setArtifact((prev) => ({
          ...prev,
          mediaSlots: prev.mediaSlots.map((slot) =>
            slot.slotId === slotId
              ? {
                  ...slot,
                  assetId: 'asset:sha256:v2',
                  generationId: 'gen-2',
                  prompt,
                }
              : slot,
          ),
        }))
      }}
      onEditSlot={(slotId, prompt) => {
        setArtifact((prev) => ({
          ...prev,
          revision: (prev.revision ?? 1) + 1,
          mediaSlots: prev.mediaSlots.map((slot) =>
            slot.slotId === slotId
              ? {
                  ...slot,
                  originAssetId: slot.assetId,
                  assetId: 'asset:sha256:v3-edited',
                  generationId: 'gen-3',
                  prompt,
                }
              : slot,
          ),
        }))
      }}
      onSubmitFeedback={({ summary, slotId }) => {
        setArtifact((prev) => ({
          ...prev,
          feedback: [
            ...(prev.feedback ?? []),
            {
              feedbackId: `fb-${(prev.feedback?.length ?? 0) + 1}`,
              artifactRevision: prev.revision ?? 1,
              slotId,
              source: 'human_review',
              status: 'open',
              summary,
              authorPrincipal: 'user:Travis-Gilbert',
            },
          ],
        }))
      }}
      onUpdateInstallationState={(installationId, key, value) => {
        setInstallations((prev) =>
          prev.map((inst) =>
            inst.installationId === installationId
              ? {
                  ...inst,
                  isolatedState: { ...inst.isolatedState, [key]: value },
                }
              : inst,
          ),
        )
      }}
    />
  )
}

describe('MixedArtifactSurface (W-06..W-08, I-08, AC-14, AC-18)', () => {
  test('regenerates durable image slot without flattening procedural source and isolates app installations', async () => {
    const { container } = await render(<Harness />)

    const sourceBox = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Procedural source"]',
    )!
    await act(async () => {
      setTextAreaValue(sourceBox, '(scene (title "Theorem v2") (columns 3))')
    })

    await click(buttonNamed(container, 'Regenerate slot')!)

    expect(container.textContent).toContain('asset:sha256:v2')
    expect(sourceBox.value).toBe('(scene (title "Theorem v2") (columns 3))')

    // Mounted ImageActions toolbar is present on the generated image slot.
    expect(container.querySelector('[aria-label*="Download"]')).toBeTruthy()

    // Two installations stay isolated: mutating Alpha does not mutate Beta.
    expect(container.textContent).toContain('0 programs (passive)')
    expect(container.textContent).toContain('1 program(s)')
    const alphaFilter = container.querySelector<HTMLInputElement>(
      'input[aria-label="Alpha Project filter"]',
    )!
    const betaFilter = container.querySelector<HTMLInputElement>(
      'input[aria-label="Beta Project filter"]',
    )!
    await act(async () => {
      setInputValue(alphaFilter, 'blocked')
    })
    expect(alphaFilter.value).toBe('blocked')
    expect(betaFilter.value).toBe('all')

    // Human feedback submission and slot editing preserve procedural source cleanly.
    const feedbackInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Artifact feedback note"]',
    )!
    await act(async () => {
      setInputValue(feedbackInput, 'Add warm amber lantern')
    })
    await act(async () => {
      feedbackInput
        .closest('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(container.textContent).toContain('Add warm amber lantern')

    await click(buttonNamed(container, 'Edit slot')!)
    expect(container.textContent).toContain('asset:sha256:v3-edited')
    expect(container.textContent).toContain('edited from asset:sha256:v2')
    expect(sourceBox.value).toBe('(scene (title "Theorem v2") (columns 3))')
  })

  test('plays video slots without image-only controls, shows sources, and refuses unknown media types', async () => {
    const VIDEO =
      'asset:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const POSTER =
      'asset:sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    const model: MixedEditableArtifactModel = {
      artifactId: 'art-video-1',
      title: 'Turntable Study',
      proceduralSource: '(scene (turntable true))',
      parameters: { fps: 24 },
      mediaSlots: [
        {
          slotId: 'turntable',
          label: 'Turntable',
          assetId: VIDEO,
          contentUrl: `/api/media/v1/assets/${encodeURIComponent(VIDEO)}`,
          mediaType: 'video/mp4',
          posterAssetId: POSTER,
          prompt: 'orbit shot',
          modelId: 'blender',
          generationId: 'gen-v1',
        },
        {
          slotId: 'unknown-slot',
          label: 'Unknown Slot',
          assetId: 'asset:sha256:unknown1',
          contentUrl: '/api/media/v1/assets/asset%3Asha256%3Aunknown1',
          mediaType: 'application/x-unknown',
          prompt: '',
          modelId: 'unknown',
          generationId: 'gen-u1',
        },
      ],
      sources: [
        {
          label: 'Blender scene',
          assetId: 'asset:sha256:blend-src',
          mediaType: 'application/x-blender',
          byteLength: 5120,
        },
        {
          label: 'Metadata file',
          assetId: 'asset:sha256:meta-src',
        },
      ],
    }

    const { container } = await render(
      <MixedArtifactSurface
        artifact={model}
        onUpdateProceduralSource={() => {}}
        onUpdateParameter={() => {}}
        onRegenerateSlot={() => {}}
        onEditSlot={() => {}}
      />,
    )

    const video = container.querySelector('video')
    expect(video).toBeTruthy()
    expect(video?.getAttribute('src')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(VIDEO)}`,
    )
    expect(video?.getAttribute('poster')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(POSTER)}`,
    )
    expect(video?.hasAttribute('controls')).toBe(true)
    expect(container.querySelector('img')).toBeNull()
    expect(buttonNamed(container, 'Regenerate slot')).toBeUndefined()
    expect(buttonNamed(container, 'Edit slot')).toBeUndefined()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'application/x-unknown',
    )
    expect(container.querySelector('a[download="Blender-scene.blend"]')).toBeTruthy()
    expect(container.querySelector('a[download="Metadata-file"]')).toBeTruthy()
  })
})
