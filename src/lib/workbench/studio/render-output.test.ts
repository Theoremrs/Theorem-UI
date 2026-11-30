// SOURCING: none: bun:test over render-output.ts. Local model-level evidence for SIM-020, SIM-021
// and SIM-022; there is no renderer, GPU or browser here.
import { describe, expect, test } from 'bun:test'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  canonicalJson,
} from '../../blocks/artifact-runtime'
import type { Digest, ResultRef } from '../../blocks/artifact-runtime'
import { FIXTURE_SOURCE, fixtureRunRef } from './fixture-provider'
import {
  EXPORT_SCHEMA,
  chooseRenderer,
  exportProblems,
  openInRenderers,
  viewProblems,
} from './render-output'
import type { RenderExport } from './render-output'

const digest = (n: number): Digest =>
  `sha256:${n.toString(16).padStart(64, '0')}`

const gltf: ResultRef = {
  schema: ARTIFACT_RUNTIME_SCHEMA,
  id: digest(1),
  content: digest(2),
  mediaType: 'model/gltf-binary',
  provenance: { kind: 'computed', source: FIXTURE_SOURCE },
  reproducibility: 'deterministic',
}

describe('SIM-020 renderer views of one canonical artifact', () => {
  test('every renderer refers to the same artifact and a wireframe derivative does not replace it', async () => {
    const before = canonicalJson(gltf)
    const set = await openInRenderers(
      gltf,
      [
        { renderer: 'sceneos', version: '1', derivative: false },
        { renderer: 'cell-braille', version: '2', derivative: false },
        { renderer: 'wireframe', version: '1', derivative: true },
      ],
      () => digest(77),
    )
    expect(set.views.map((v) => v.artifact)).toEqual([
      gltf.id,
      gltf.id,
      gltf.id,
    ])
    expect(
      set.views
        .filter((v) => v.role === 'canonical')
        .every((v) => v.content === gltf.content),
    ).toBe(true)
    const wire = set.views.find((v) => v.renderer === 'wireframe')
    expect(wire?.role).toBe('derivative')
    expect(wire?.derivedContent).toBe(digest(77))
    expect(wire?.content).toBeUndefined()
    expect(set.canonical).toBe(gltf)
    expect(canonicalJson(set.canonical)).toBe(before)
    expect(viewProblems(set)).toEqual([])
  })

  test('a derivative that claims the canonical content, or another artifact, is a problem', async () => {
    const set = await openInRenderers(gltf, [
      { renderer: 'wireframe', version: '1', derivative: true },
    ])
    const view = set.views[0]!
    expect(
      viewProblems({ ...set, views: [{ ...view, content: gltf.content }] }),
    ).toHaveLength(1)
    expect(
      viewProblems({
        ...set,
        views: [{ ...view, derivedContent: gltf.content }],
      }),
    ).toHaveLength(1)
    expect(
      viewProblems({ ...set, views: [{ ...view, artifact: digest(9) }] }),
    ).toHaveLength(1)
  })
})

describe('SIM-021 export metadata', () => {
  const video: RenderExport = {
    schema: EXPORT_SCHEMA,
    kind: 'video',
    mediaType: 'video/mp4',
    content: digest(5),
    bytes: '1024',
    renderer: { name: 'headless', version: '0.4.2' },
    settings: { codec: 'h264', crf: 23 },
    dimensions: { width: 640, height: 360, frames: 120, fps: 30 },
    source: { runId: 'fixture:1', results: [digest(1)] },
  }

  test('complete metadata has no problems', () => {
    expect(exportProblems(video)).toEqual([])
    expect(
      exportProblems({
        ...video,
        kind: 'image',
        dimensions: { width: 8, height: 8 },
      }),
    ).toEqual([])
  })

  test('each missing field is named', () => {
    expect(
      exportProblems({ ...video, renderer: { name: 'headless', version: '' } }),
    ).toContain('renderer name and version are missing')
    expect(exportProblems({ ...video, settings: undefined })).toContain(
      'settings are missing',
    )
    expect(
      exportProblems({ ...video, dimensions: { width: 640, height: 0 } }),
    ).toContain('dimensions are missing')
    expect(
      exportProblems({ ...video, dimensions: { width: 640, height: 360 } }),
    ).toContain('a video needs frames and fps')
    expect(
      exportProblems({ ...video, source: { runId: '', results: [] } }),
    ).toEqual(
      expect.arrayContaining([
        'the source run is missing',
        'the source results are missing',
      ]),
    )
  })
})

describe('SIM-022 capability fallback', () => {
  const deepFreeze = <T extends object>(v: T): T => {
    for (const value of Object.values(v))
      if (typeof value === 'object' && value !== null) deepFreeze(value)
    return Object.freeze(v)
  }

  test('without a graphics protocol the terminal view falls back to cells, with a reason', () => {
    const choice = chooseRenderer('terminal-graphics', {
      gpu: true,
      graphicsProtocol: false,
    })
    expect(choice).toMatchObject({
      status: 'fallback',
      requested: 'terminal-graphics',
      profile: 'cell-braille',
      missing: ['graphicsProtocol'],
    })
    expect('explanation' in choice && choice.explanation).toContain(
      'terminal graphics protocol',
    )
  })

  test('without a GPU a scene falls back to wireframe; a headless export has no substitute and says exactly why', () => {
    expect(
      chooseRenderer('sceneos', { gpu: false, graphicsProtocol: true }),
    ).toMatchObject({ status: 'fallback', profile: 'wireframe' })
    const headless = chooseRenderer('headless-image', {
      gpu: false,
      graphicsProtocol: false,
    })
    expect(headless.status).toBe('unavailable')
    expect('explanation' in headless && headless.explanation).toContain('a GPU')
    expect(
      chooseRenderer('cell-braille', { gpu: false, graphicsProtocol: false }),
    ).toEqual({ status: 'selected', profile: 'cell-braille' })
  })

  test('the run is untouched: the choice takes no run, and a frozen run is equal afterwards', async () => {
    const run = deepFreeze(await fixtureRunRef('fixture:1', 1n))
    const before = canonicalJson(run)
    chooseRenderer('headless-image', { gpu: false, graphicsProtocol: false })
    chooseRenderer('terminal-graphics', { gpu: false, graphicsProtocol: false })
    expect(canonicalJson(run)).toBe(before)
    expect(chooseRenderer.length).toBe(2)
  })
})
