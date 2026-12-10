import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import { MediaAssetsControl, ParameterWidgets } from './parameter-widgets'
import { nodeFromEntry, useProgramDoc } from '@/lib/program/store'
import { capabilityNodeToCatalogEntry } from '@/lib/program/capability-graph'
import { declaredParameters } from '@/lib/program/parameters'
import { portClass, showsSchema } from '@/lib/program/flow'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'

afterEach(() => {
  cleanup()
  useProgramDoc.getState().close()
})

const SPATIAL_PROGRAM: ProgramDefinition = {
  tenant_id: 't1',
  name: 'Spatial human portrait',
  intent:
    'Upload subject photos, recover 3D MHR rig via SAM 3D Body + Sapiens2, adjust camera & ControlNet parameters, and generate with Qwen-Image-2.1.',
  authority: 'advisory',
  environment: { bindings: [] },
  trigger: { kind: 'graph_change', labels: ['TheoremMediaAsset'], properties: [] },
  budget: { max_invocations: 24, window_seconds: 3600, max_cost_microunits: 1_000_000 },
  approval: { mode: 'require_each_run', grant_ids: [] },
  metadata: { template_kind: 'spatial_conditioning' },
  nodes: [
    {
      id: 'photos',
      kind: 'source',
      block_id: 'theorem.media.photo_references',
      selector: { plane: 'tenant_graph', label: 'TheoremMediaAsset', predicates: {} },
      bypassed: false,
      muted: false,
      inputs: [],
      outputs: [{ id: 'photos', shape_id: 'theorem.spatial.photos.v1' }],
      parameters: {
        photoAssetIds: [],
        appearanceAssetIds: [],
        poseSourceIndex: 0,
      },
      contract: {
        id: 'contract:theorem.media.photo_references',
        name: 'Photo References',
        version: '1.0.0',
        description: 'Upload or select durable photo assets for 3D observation and appearance conditioning.',
        capabilities: [
          {
            name: 'photo_references',
            description: 'Provide durable uploaded photo asset IDs.',
            has_side_effects: false,
            input_schema: {
              type: 'object',
              properties: {
                photoAssetIds: {
                  type: 'array',
                  title: 'Subject photos (3D)',
                  items: { type: 'string' },
                  default: [],
                  'x-control': 'media_assets',
                },
                appearanceAssetIds: {
                  type: 'array',
                  title: 'Appearance refs (optional)',
                  items: { type: 'string' },
                  default: [],
                  'x-control': 'media_assets',
                },
                poseSourceIndex: {
                  type: 'integer',
                  title: 'Pose photo #',
                  minimum: 0,
                  maximum: 9,
                  step: 1,
                  default: 0,
                },
              },
            },
          },
        ],
      },
    },
    {
      id: 'fuse-rig',
      kind: 'rule',
      block_id: 'theorem.spatial.fuse_rig',
      expression_root: 'expr:sha256:spatial-fuse-rig-v1',
      bypassed: false,
      muted: false,
      inputs: [{ id: 'observations', shape_id: 'theorem.spatial.observations.v1' }],
      outputs: [
        { id: 'passes', shape_id: 'theorem.spatial.passes.v1' },
        { id: 'gltf', shape_id: 'theorem.media.asset.v1' },
      ],
      parameters: {
        targetSituation: 'body_only_studio_portrait',
        cameraOrbitDeg: 0,
        focalLengthMm: 85,
        width: 896,
        height: 1152,
      },
      contract: {
        id: 'contract:theorem.spatial.fuse_rig',
        name: 'Fuse 3D Rig & Target Camera (MHR)',
        version: '1.0.0',
        description: 'Fuse multi-view MHR parameters and render clean target-camera passes.',
        capabilities: [
          {
            name: 'spatial_fuse_rig',
            description: 'Fuse multi-view MHR rig.',
            has_side_effects: false,
            input_schema: {
              type: 'object',
              properties: {
                targetSituation: {
                  type: 'string',
                  title: 'Situation',
                  enum: ['body_only_studio_portrait', 'sunlit_architectural_cafe_window'],
                  default: 'body_only_studio_portrait',
                },
                cameraOrbitDeg: {
                  type: 'number',
                  title: 'Orbit (deg)',
                  minimum: -180,
                  maximum: 180,
                  step: 5,
                  default: 0,
                },
                focalLengthMm: {
                  type: 'number',
                  title: 'Focal (mm)',
                  minimum: 24,
                  maximum: 200,
                  step: 5,
                  default: 85,
                },
              },
            },
          },
        ],
      },
    },
    {
      id: 'generate',
      kind: 'sink',
      block_id: 'theorem.spatial.condition_image',
      sink_id: 'theorem.spatial.condition_image',
      asserts: false,
      effect: 'advisory',
      bypassed: false,
      muted: false,
      inputs: [
        { id: 'passes', shape_id: 'theorem.spatial.passes.v1' },
        { id: 'photos', shape_id: 'theorem.spatial.photos.v1' },
      ],
      outputs: [
        { id: 'asset', shape_id: 'theorem.media.asset.v1' },
        { id: 'receipt', shape_id: 'theorem.conditioning.receipt.v1' },
      ],
      parameters: {
        prompt: 'Solo studio portrait continuing the photo shoot of the same subject in warm window light.',
        modelId: 'Qwen/Qwen-Image-2.1',
        conditioningMode: 'combined',
        controlChannel: 'depth',
        controlContextScale: 1.0,
        numInferenceSteps: 40,
        trueCfgScale: 1.0,
        seed: 42,
      },
      contract: {
        id: 'contract:theorem.spatial.condition_image',
        name: 'Spatial Condition Image (Qwen-Image-2.1)',
        version: '1.0.0',
        description: 'Generate an image conditioned on 3D structural passes and reference photos.',
        capabilities: [
          {
            name: 'spatial_condition_image',
            description: 'Execute spatial conditioning.',
            has_side_effects: false,
            input_schema: {
              type: 'object',
              properties: {
                prompt: { type: 'string', title: 'Prompt', default: '' },
                modelId: {
                  type: 'string',
                  title: 'Model',
                  enum: ['Qwen/Qwen-Image-2.1', 'qwen/qwen-image-3'],
                  default: 'Qwen/Qwen-Image-2.1',
                },
                conditioningMode: {
                  type: 'string',
                  title: 'Mode',
                  enum: ['combined', 'dedicated_structural', 'reference_only', 'deterministic'],
                  default: 'combined',
                },
                controlChannel: {
                  type: 'string',
                  title: 'Control pass',
                  enum: ['depth', 'edges', 'pose_landmarks'],
                  default: 'depth',
                },
                controlContextScale: {
                  type: 'number',
                  title: 'Control scale',
                  minimum: 0,
                  maximum: 2,
                  step: 0.05,
                  default: 1.0,
                },
                seed: {
                  type: 'integer',
                  title: 'Seed',
                  minimum: 0,
                  maximum: 2147483647,
                  step: 1,
                  default: 42,
                },
              },
            },
          },
        ],
      },
    },
  ],
  edges: [],
}

describe('Spatial human conditioning ComfyUI graph controls', () => {
  test('classifies spatial ports and skips TablePicker schema mode on Photo References source', () => {
    expect(portClass('theorem.spatial.photos.v1')).toBe('media')
    expect(portClass('theorem.spatial.observations.v1')).toBe('artifact')
    expect(portClass('theorem.spatial.passes.v1')).toBe('artifact')

    const photosNode = SPATIAL_PROGRAM.nodes[0]!
    expect(showsSchema(photosNode)).toBe(false)

    const params = declaredParameters(photosNode)
    expect(params.map((p) => [p.name, p.control])).toEqual([
      ['photoAssetIds', 'media_assets'],
      ['appearanceAssetIds', 'media_assets'],
      ['poseSourceIndex', 'number'],
    ])

    const genParams = declaredParameters(SPATIAL_PROGRAM.nodes[2]!)
    const scaleParam = genParams.find((p) => p.name === 'controlContextScale')
    expect(scaleParam).toMatchObject({
      control: 'number',
      minimum: 0,
      maximum: 2,
      step: 0.05,
      defaultValue: 1.0,
    })
  })

  test('uploads arbitrary user photos via native /api/media/v1/assets/upload and updates node parameters', async () => {
    let uploadCalls = 0
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/media/v1/assets/upload') && init?.method === 'POST') {
        uploadCalls += 1
        const assetId = `asset:sha256:user-photo-${uploadCalls}`
        return new Response(
          JSON.stringify({
            asset: {
              assetId,
              digest: `sha256:user-photo-${uploadCalls}`,
              mediaType: 'image/png',
              byteLength: 128,
              generationId: `upload-${uploadCalls}`,
              modelId: 'upload',
              prompt: '',
              contentUrl: `/api/media/v1/assets/${assetId}`,
            },
            contentUrl: `/api/media/v1/assets/${assetId}`,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    try {
      useProgramDoc.getState().open(
        {
          node_id: 'prog:spatial-1',
          content_id: 'content:spatial-1',
          program: structuredClone(SPATIAL_PROGRAM),
          layout: {},
        },
        {},
      )
      const photosNode = useProgramDoc.getState().program!.nodes[0]! as ProgramNode
      const qc = new QueryClient()
      const { container } = await render(
        <QueryClientProvider client={qc}>
          <ParameterWidgets node={photosNode} compact={false} />
        </QueryClientProvider>,
      )

      const fileInput = container.querySelector(
        'input[type="file"][aria-label="Upload Subject photos (3D)"]',
      ) as HTMLInputElement | null
      expect(fileInput).not.toBeNull()

      const fakePhoto = new File([new Uint8Array([137, 80, 78, 71])], 'portrait.png', {
        type: 'image/png',
      })
      await act(async () => {
        Object.defineProperty(fileInput!, 'files', {
          value: [fakePhoto],
          configurable: true,
        })
        fileInput!.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(uploadCalls).toBe(1)
      const updatedNode = useProgramDoc
        .getState()
        .program!.nodes.find((n) => n.id === 'photos')
      expect(updatedNode?.parameters?.photoAssetIds).toEqual(['asset:sha256:user-photo-1'])
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('MediaAssetsControl removes photos cleanly and allows attaching existing durable asset IDs', async () => {
    let latest: string[] = ['asset:sha256:existing-a', 'asset:sha256:existing-b']
    const { container } = await render(
      <MediaAssetsControl
        label="Subject photos (3D)"
        assetIds={latest}
        compact={false}
        onChange={(next) => {
          latest = next
        }}
      />,
    )

    const thumbs = container.querySelectorAll('img')
    expect(thumbs.length).toBe(2)

    const removeBtn = container.querySelector(
      'button[aria-label="Remove photo #0"]',
    ) as HTMLButtonElement | null
    expect(removeBtn).not.toBeNull()
    await act(async () => {
      removeBtn!.click()
    })
    expect(latest).toEqual(['asset:sha256:existing-b'])
  })

  test('adjusting prompt and camera/ControlNet parameters mutates node.parameters cleanly', async () => {
    useProgramDoc.getState().open(
      {
        node_id: 'prog:spatial-2',
        content_id: 'content:spatial-2',
        program: structuredClone(SPATIAL_PROGRAM),
        layout: {},
      },
      {},
    )
    const genNode = useProgramDoc.getState().program!.nodes[2]! as ProgramNode
    const qc = new QueryClient()
    const { container } = await render(
      <QueryClientProvider client={qc}>
        <ParameterWidgets node={genNode} compact={false} />
      </QueryClientProvider>,
    )

    const promptInput = container.querySelector(
      'textarea[aria-label="Prompt"]',
    ) as HTMLTextAreaElement | null
    expect(promptInput).not.toBeNull()
    await act(async () => {
      promptInput!.focus()
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        promptInput!,
        'Continue the photo shoot in warm studio skylight.',
      )
      promptInput!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      promptInput!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      promptInput!.blur()
    })

    const updatedGen = useProgramDoc
      .getState()
      .program!.nodes.find((n) => n.id === 'generate')
    expect(updatedGen?.parameters?.prompt).toBe(
      'Continue the photo shoot in warm studio skylight.',
    )

    useProgramDoc.getState().setParameter('fuse-rig', 'cameraOrbitDeg', 25)
    useProgramDoc.getState().setParameter('generate', 'controlContextScale', 0.85)
    const updatedFuse = useProgramDoc
      .getState()
      .program!.nodes.find((n) => n.id === 'fuse-rig')
    const updatedGenAfter = useProgramDoc
      .getState()
      .program!.nodes.find((n) => n.id === 'generate')
    expect(updatedFuse?.parameters?.cameraOrbitDeg).toBe(25)
    expect(updatedGenAfter?.parameters?.controlContextScale).toBe(0.85)
  })

  test('palette-inserted spatial nodes populate valid defaults, expression_root, and advisory sink effect', () => {
    const program = SPATIAL_PROGRAM
    const fuseEntry = capabilityNodeToCatalogEntry({
      id: 'theorem.spatial.fuse_rig',
      title: 'Fuse 3D Rig & Render Passes',
      role: 'executable_operation',
      family: 'spatial',
      summary: 'Fuse observations.',
      owner: 'api::spatial_conditioning',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'reversible',
      nodeKind: 'rule',
      inputs: [{ id: 'observations', shapeId: 'theorem.spatial.observations.v1' }],
      outputs: [{ id: 'passes', shapeId: 'theorem.spatial.passes.v1' }],
      parameterSchema: {
        type: 'object',
        properties: {
          cameraOrbitDeg: { type: 'number', default: 0 },
          focalLengthMm: { type: 'number', default: 85 },
        },
      },
    })
    expect(fuseEntry).toBeDefined()
    const fuseNode = nodeFromEntry(program, fuseEntry!)
    expect(fuseNode.kind).toBe('rule')
    if (fuseNode.kind === 'rule') {
      expect(fuseNode.expression_root).toBe('expr:sha256:theorem.spatial.fuse_rig')
    }
    expect(fuseNode.parameters?.cameraOrbitDeg).toBe(0)
    expect(fuseNode.parameters?.focalLengthMm).toBe(85)

    const genEntry = capabilityNodeToCatalogEntry({
      id: 'theorem.spatial.condition_image',
      title: 'Spatial Condition Image',
      role: 'output',
      family: 'spatial',
      summary: 'Generate conditioned image.',
      owner: 'api::spatial_conditioning',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'reversible',
      nodeKind: 'sink',
      inputs: [{ id: 'passes', shapeId: 'theorem.spatial.passes.v1' }],
      outputs: [{ id: 'asset', shapeId: 'theorem.media.asset.v1' }],
      parameterSchema: {
        type: 'object',
        properties: {
          modelId: { type: 'string', default: 'Qwen/Qwen-Image-2.1' },
          controlContextScale: { type: 'number', default: 1.0 },
        },
      },
    })
    const genNode = nodeFromEntry(program, genEntry!)
    expect(genNode.kind).toBe('sink')
    if (genNode.kind === 'sink') {
      expect(genNode.effect).toBe('advisory')
    }
    expect(genNode.parameters?.modelId).toBe('Qwen/Qwen-Image-2.1')
    expect(genNode.parameters?.controlContextScale).toBe(1.0)
  })
})
