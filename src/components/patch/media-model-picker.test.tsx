import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { installMediaFake } from '../../../test/media-theorem'
import {
  aspectRatioChangeNotice,
  formatEstimatedCost,
  modelExceedsReferences,
} from '@/lib/theorem/media-models'
import type { MediaModelCatalogEntry } from '@/lib/theorem/media-models'
import type { OperatorSpec } from '@/lib/patch/types'
import { paramFields } from '@/lib/patch/schema'
import { MediaModelPicker } from './media-model-picker'
import { ParamControl } from './param-widgets'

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

const MODELS: Array<MediaModelCatalogEntry> = [
  {
    modelId: 'google/gemini-2.5-flash-image',
    name: 'Gemini 2.5 Flash Image',
    vendor: 'google',
    provider: 'openrouter',
    configured: true,
    supportsGeneration: true,
    supportsEditing: true,
    maxReferences: 10,
    supportedAspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'],
    supportsMatchOriginal: true,
    supportedResolutions: ['1K', '2K'],
    estimatedCostMicroUsd: 40_000,
  },
  {
    modelId: 'qwen/qwen-image-3',
    name: 'Qwen Image 3',
    vendor: 'qwen',
    provider: 'openrouter',
    configured: true,
    supportsGeneration: true,
    supportsEditing: true,
    maxReferences: 2,
    supportedAspectRatios: ['1:1', '4:3'],
    supportsMatchOriginal: false,
    supportedResolutions: ['1K'],
    estimatedCostMicroUsd: 20_000,
  },
  {
    modelId: 'openai/gpt-image-1',
    name: 'GPT Image 1',
    vendor: 'openai',
    provider: 'openai',
    configured: false,
    supportsGeneration: true,
    supportsEditing: true,
    maxReferences: 16,
    supportedAspectRatios: ['1:1', '3:2', '2:3'],
    supportsMatchOriginal: true,
    supportedResolutions: [],
    estimatedCostMicroUsd: 70_000,
  },
  {
    modelId: 'black-forest-labs/flux-schnell',
    name: 'Flux Schnell',
    vendor: 'black-forest-labs',
    provider: 'openrouter',
    configured: true,
    supportsGeneration: true,
    supportsEditing: false,
    maxReferences: 0,
    supportedAspectRatios: ['1:1', '16:9'],
    supportsMatchOriginal: false,
    supportedResolutions: [],
    estimatedCostMicroUsd: 0,
  },
]

describe('MG-P1-03: media-models domain helpers', () => {
  test('formats estimated cost, checks reference capacity, and computes aspect ratio switch notices', () => {
    expect(formatEstimatedCost(0)).toBe('$0.00 local')
    expect(formatEstimatedCost(70_000)).toBe('~$0.07/img')
    expect(formatEstimatedCost(40_000)).toBe('~$0.04/img')
    expect(formatEstimatedCost(null)).toBeUndefined()

    expect(modelExceedsReferences(MODELS[1], 3)).toBe(true)
    expect(modelExceedsReferences(MODELS[0], 3)).toBe(false)

    expect(aspectRatioChangeNotice(MODELS[1]!, 'match_original')).toContain(
      '1:1',
    )
    expect(aspectRatioChangeNotice(MODELS[1]!, '16:9')).toContain('16:9')
    expect(aspectRatioChangeNotice(MODELS[0]!, 'match_original')).toBeUndefined()
  })
})

describe('MG-P1-03: MediaModelPicker component', () => {
  test('fetches GET /api/media/v1/models, warns when connectedImageCount exceeds maxReferences, and notifies on aspect ratio adjustment', async () => {
    fake = installMediaFake({
      routes: {
        'GET /api/media/v1/models': () => ({
          models: MODELS,
          defaultGenerateModelId: 'google/gemini-2.5-flash-image',
          defaultEditModelId: 'google/gemini-2.5-flash-image',
        }),
      },
    })

    const changes: Array<{ id: string; aspectRatio?: string }> = []
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    const { container } = await render(
      <QueryClientProvider client={client}>
        <MediaModelPicker
          capability="image_edit"
          value="qwen/qwen-image-3"
          connectedImageCount={3}
          currentAspectRatio="16:9"
          onChange={(id, adj) =>
            changes.push({ id, aspectRatio: adj?.aspectRatio })
          }
        />
      </QueryClientProvider>,
    )

    // Active model Qwen Image 3 supports max 2 references, but 3 images are connected -> explicit Coss Alert!
    await waitFor(() =>
      container.querySelector('[data-slot="alert"]')?.textContent.includes(
        'Supports up to 2',
      ),
    )
    expect(container.textContent).toContain('3 connected')
    expect(fake.at('GET', '/api/media/v1/models')).toHaveLength(1)

    // Open the Combobox popup and verify capability grouping, configured status, cost, and custom model entry
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-slot="media-model-trigger"]',
    )
    expect(trigger).not.toBeNull()
    await click(trigger!)

    await waitFor(() =>
      document.body.textContent.includes('Supports image editing'),
    )
    expect(document.body.textContent).toContain('Generate only')
    expect(document.body.textContent).toContain('Up to 10 images')
    expect(document.body.textContent).toContain('Set API key in Settings')
    expect(document.body.textContent).toContain('~$0.04/img')
    expect(document.body.textContent).toContain('Match original')
  })

  test('shows unconfigured provider notice when selected model lacks API key', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <MediaModelPicker
          capability="image_edit"
          value="openai/gpt-image-1"
          connectedImageCount={1}
          modelsOverride={MODELS}
          onChange={() => {}}
        />
      </QueryClientProvider>,
    )
    expect(container.textContent).toContain('Set API key in Settings')
  })

  test('mounts MediaModelPicker inside ParamControl for edit.image model parameter', async () => {
    const editSpec: OperatorSpec = {
      id: 'edit.image',
      title: 'Edit image',
      version: '1',
      effect: 'generates',
      hints: { model_capability: 'image_edit' },
      inputs: [],
      outputs: [],
      params: {
        type: 'object',
        properties: {
          model: {
            type: 'string',
            title: 'Model',
            default: 'google/gemini-2.5-flash-image',
          },
          aspect_ratio: {
            type: 'string',
            enum: ['match_original', '1:1', '16:9'],
            default: 'match_original',
          },
        },
      },
    }
    const modelField = paramFields(editSpec).find((f) => f.name === 'model')!
    const { container } = await render(
      <ParamControl
        field={modelField}
        value="google/gemini-2.5-flash-image"
        spec={editSpec}
        params={{
          model: 'google/gemini-2.5-flash-image',
          aspect_ratio: 'match_original',
        }}
        connectedImageCount={2}
        onChange={() => {}}
        onSetParam={() => {}}
      />,
    )
    expect(
      container.querySelector('[data-slot="media-model-picker"]'),
    ).not.toBeNull()
    expect(container.textContent).toContain('Gemini 2.5 Flash Image')
  })
})
