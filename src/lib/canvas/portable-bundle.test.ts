import { describe, expect, test } from 'bun:test'
import {
  CANVAS_BUNDLE_SCHEMA,
  exportPortableCanvasBundle,
  importPortableCanvasBundle,
} from './portable-bundle'

describe('portable canvas/program JSON bundle (B-08, O-04, AC-19)', () => {
  test('strips credentials, preserves unknown extensions inert, diagnoses missing providers, and never auto-executes', () => {
    const { bundle, strippedCredentialPaths } = exportPortableCanvasBundle({
      canvases: [
        {
          canvasId: 'space:canvas:1',
          title: 'Architecture Canvas',
          layout: { zoom: 0.9 },
          placements: [{ id: 'p1', target: 'doc:1#blk_7', apiKey: 'sk-secret-do-not-export' }],
          edgeColors: { 'edge-1': '#d97706' },
        },
      ],
      programs: [
        {
          programId: 'prog:1',
          contentId: 'sha256:abc',
          definition: { name: 'Calc', ambientGrants: ['admin:all'] },
          pinnedDependencies: { 'cap.calc': 'rev-4' },
        },
      ],
      resources: [
        { id: 'doc:1', kind: 'document', linkage: 'linked_external', blockId: 'blk_7' },
      ],
      assets: [
        {
          assetId: 'media:img-1',
          mediaType: 'image/png',
          digest: 'sha256:img',
          byteLength: 420_000,
          packagedInline: false,
        },
      ],
      environmentRequirements: [
        { capabilityId: 'cap.calc', requiredRevision: 'rev-4' },
        { capabilityId: 'cap.image_edit' },
      ],
      unknownExtensions: [
        {
          namespace: 'vendor.cad',
          kind: 'parametric_sketch',
          payload: { points: [1, 2, 3] },
        },
      ],
    })

    expect(bundle.schema).toBe(CANVAS_BUNDLE_SCHEMA)
    expect(strippedCredentialPaths).toContain('canvases[0].placements[0].apiKey')
    expect(strippedCredentialPaths).toContain('programs[0].definition.ambientGrants')
    expect(JSON.stringify(bundle)).not.toContain('sk-secret-do-not-export')
    expect(JSON.stringify(bundle)).not.toContain('admin:all')

    const imported = importPortableCanvasBundle({
      rawJson: JSON.stringify(bundle),
      availableCapabilities: new Set(['cap.calc']),
    })

    expect(imported.valid).toBe(true)
    expect(imported.autoExecuted).toBe(false)
    expect(imported.missingCapabilities).toEqual(['cap.image_edit'])
    expect(imported.preservedUnknownExtensions).toBe(1)
    expect(imported.bundle.canvases[0]?.edgeColors['edge-1']).toBe('#d97706')
    expect(imported.bundle.unknownExtensions[0]?.payload).toEqual({ points: [1, 2, 3] })
    expect(imported.bundle.assets[0]?.packagedInline).toBe(false)
  })
})
