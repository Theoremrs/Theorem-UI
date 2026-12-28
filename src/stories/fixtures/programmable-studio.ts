// Fixture payloads matching the exact server wire contracts for the mounted
// real-component studio (`ProgramCanvas` + `NodeInspector` + `Palette`) and
// chat->canvas `MixedArtifact` stories.
import type { CapabilityGraphPaletteResponse } from '@/lib/program/capability-graph'
import type {
  JsonValue,
  ProgramDefinition,
  ProgramRunReceipt,
} from '@/lib/program/contracts'
import type { MixedArtifactWire } from '@/lib/tracker/api'

export const STUDIO_HARBOR_PIER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 200">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2c3554"/>
      <stop offset="52%" stop-color="#a85e57"/>
      <stop offset="82%" stop-color="#e59a64"/>
      <stop offset="100%" stop-color="#f7d09c"/>
    </linearGradient>
    <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#d68b67"/>
      <stop offset="55%" stop-color="#4e4b66"/>
      <stop offset="100%" stop-color="#222638"/>
    </linearGradient>
  </defs>
  <rect width="360" height="118" fill="url(#sky)"/>
  <circle cx="242" cy="108" r="24" fill="#ffe9b8" opacity="0.92"/>
  <rect y="118" width="360" height="82" fill="url(#water)"/>
  <ellipse cx="242" cy="142" rx="44" ry="6" fill="#ffdca0" opacity="0.35"/>
  <path d="M0 116 L76 92 L134 106 L192 98 L228 118 Z" fill="#312b40" opacity="0.72"/>
  <rect x="0" y="124" width="186" height="11" fill="#4f3932"/>
  <rect x="0" y="121" width="186" height="4" fill="#735144"/>
  <rect x="26" y="135" width="9" height="46" fill="#30221f"/>
  <rect x="78" y="135" width="9" height="46" fill="#30221f"/>
  <rect x="130" y="135" width="9" height="46" fill="#30221f"/>
  <rect x="170" y="135" width="9" height="46" fill="#30221f"/>
</svg>`

export const STUDIO_HARBOR_LANTERN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 200">
  <defs>
    <linearGradient id="sky2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#232b47"/>
      <stop offset="50%" stop-color="#944d4e"/>
      <stop offset="82%" stop-color="#e3925c"/>
      <stop offset="100%" stop-color="#f5c98f"/>
    </linearGradient>
    <linearGradient id="water2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#c97d5d"/>
      <stop offset="55%" stop-color="#3c3c57"/>
      <stop offset="100%" stop-color="#191d2e"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#fde68a" stop-opacity="0.95"/>
      <stop offset="45%" stop-color="#f59e0b" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="360" height="118" fill="url(#sky2)"/>
  <circle cx="242" cy="108" r="24" fill="#ffe6b0" opacity="0.88"/>
  <rect y="118" width="360" height="82" fill="url(#water2)"/>
  <path d="M0 116 L76 92 L134 106 L192 98 L228 118 Z" fill="#2a2438" opacity="0.78"/>
  <rect x="0" y="124" width="186" height="11" fill="#4a342e"/>
  <rect x="0" y="121" width="186" height="4" fill="#6e4d41"/>
  <rect x="26" y="135" width="9" height="46" fill="#291c1a"/>
  <rect x="78" y="135" width="9" height="46" fill="#291c1a"/>
  <rect x="130" y="135" width="9" height="46" fill="#291c1a"/>
  <rect x="170" y="135" width="9" height="46" fill="#291c1a"/>
  <circle cx="174" cy="105" r="32" fill="url(#glow)"/>
  <rect x="172" y="112" width="4" height="12" fill="#291c1a"/>
  <rect x="169" y="97" width="10" height="15" rx="2" fill="#fbbf24" stroke="#78350f" stroke-width="1.5"/>
  <ellipse cx="174" cy="152" rx="22" ry="6" fill="#fbbf24" opacity="0.55"/>
  <ellipse cx="174" cy="170" rx="14" ry="3.5" fill="#f59e0b" opacity="0.35"/>
</svg>`

export const STUDIO_HARBOR_PIER_DATA_URI =
  'data:image/svg+xml;utf8,' + encodeURIComponent(STUDIO_HARBOR_PIER_SVG)

export const STUDIO_HARBOR_LANTERN_DATA_URI =
  'data:image/svg+xml;utf8,' + encodeURIComponent(STUDIO_HARBOR_LANTERN_SVG)

export const STUDIO_MEDIA_ASSETS: Record<string, string> = {
  'asset:sha256:eea9110b7ffe8443': STUDIO_HARBOR_PIER_SVG,
  'asset:sha256:4881712b06e60345': STUDIO_HARBOR_LANTERN_SVG,
}

export const STUDIO_MIXED_ARTIFACT: MixedArtifactWire = {
  artifactId: 'sunset-poster',
  tenantId: 'story',
  title: 'Sunset Dock Architectural Poster',
  proceduralSource: `(scene
  (title "Sunset Dock — Heterogeneous Artifact Studio")
  (grid :columns 2 :gutter 24)
  (slot :id "hero-generated" :fit "cover")
  (slot :id "hero-edited" :fit "cover"))`,
  parameters: {
    columns: 2,
    gutterPx: 24,
    palette: 'sunset-dock',
  },
  mediaSlots: {
    'hero-generated': {
      slotId: 'hero-generated',
      assetId: 'asset:sha256:eea9110b7ffe8443',
      generationId: 'gen-harbor-pier-v1',
      prompt: 'Warm Sunset Dock architectural illustration of a coastal harbor pier at golden dusk',
      ...({ contentUrl: STUDIO_HARBOR_PIER_DATA_URI } as Record<string, unknown>),
    },
    'hero-edited': {
      slotId: 'hero-edited',
      assetId: 'asset:sha256:4881712b06e60345',
      generationId: 'gen-harbor-lantern-v2',
      prompt: 'Add a warm glowing amber lantern at the end of the pier reflecting gently on the water',
      ...({ contentUrl: STUDIO_HARBOR_LANTERN_DATA_URI } as Record<string, unknown>),
    },
  },
  revision: 4,
  feedback: [
    {
      feedbackId: 'fb:sunset-1',
      artifactRevision: 3,
      slotId: 'hero-edited',
      source: 'visual_inspection',
      status: 'addressed',
      summary: 'Warm amber lantern reflection added cleanly at pier tip',
      issues: [],
      authorPrincipal: 'agent:artifact-builder',
      createdAtMs: 1796620200000,
      addressedByRevision: 4,
    },
  ],
  revisionHistory: [
    {
      revision: 3,
      changeKind: 'media_slot_edited',
      summary: 'Edited hero-edited slot with amber lantern',
      slotId: 'hero-edited',
      assetId: 'asset:sha256:4881712b06e60345',
      originAssetId: 'asset:sha256:eea9110b7ffe8443',
      actor: 'agent:artifact-builder',
      recordedAtMs: 1796620196000,
    },
  ],
}

export const STUDIO_CAPABILITY_GRAPH: CapabilityGraphPaletteResponse = {
  total: 10,
  executableCount: 8,
  nonExecutingCount: 2,
  authorableOnlyCount: 0,
  nodes: [
    {
      id: 'theorem.compute.metrics',
      title: 'Compute Metrics',
      role: 'executable_operation',
      family: 'compute',
      summary: 'Deterministic series summary & metrics aggregation',
      owner: 'api::programmable_graph_artifacts',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:read'],
      effectClass: 'read',
      nodeKind: 'rule',
      inputs: [],
      outputs: [{ id: 'out', shapeId: 'theorem.metrics.v1', required: true }],
    },
    {
      id: 'theorem.artifact.publish_observable',
      title: 'Publish Observable',
      role: 'executable_operation',
      family: 'artifact',
      summary: 'Publish reactive Observable notebook artifact',
      owner: 'api::programmable_graph_artifacts',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'reversible',
      nodeKind: 'rule',
      inputs: [{ id: 'in', shapeId: 'theorem.metrics.v1', required: true }],
      outputs: [{ id: 'artifact', shapeId: 'theorem.artifact.observable.v1', required: true }],
    },
    {
      id: 'theorem.artifact.publish_openui',
      title: 'Publish OpenUI',
      role: 'executable_operation',
      family: 'artifact',
      summary: 'Publish typed OpenUI interactive surface',
      owner: 'api::programmable_graph_artifacts',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'reversible',
      nodeKind: 'rule',
      inputs: [{ id: 'in', shapeId: 'theorem.metrics.v1', required: true }],
      outputs: [{ id: 'artifact', shapeId: 'theorem.artifact.openui.v1', required: true }],
    },
    {
      id: 'theorem.artifact.publish_html_app',
      title: 'Publish HTML App',
      role: 'executable_operation',
      family: 'artifact',
      summary: 'Publish interactive HTML/JS App artifact',
      owner: 'api::programmable_graph_artifacts',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'reversible',
      nodeKind: 'rule',
      inputs: [
        { id: 'notebook', shapeId: 'theorem.artifact.observable.v1' },
        { id: 'hero', shapeId: 'theorem.media.image.v1' },
      ],
      outputs: [{ id: 'artifact', shapeId: 'theorem.artifact.html.v1', required: true }],
    },
    {
      id: 'theorem.media.image_generate',
      title: 'Generate Image',
      role: 'executable_operation',
      family: 'media',
      summary: 'Generate durable media asset via configured image model',
      owner: 'api::media_generation',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'external',
      nodeKind: 'rule',
      inputs: [],
      outputs: [{ id: 'asset', shapeId: 'theorem.media.image.v1', required: true }],
    },
    {
      id: 'theorem.media.image_edit',
      title: 'Edit Image',
      role: 'executable_operation',
      family: 'media',
      summary: 'Create a lineage-linked edited revision of a durable image asset',
      owner: 'api::media_generation',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'external',
      nodeKind: 'rule',
      inputs: [{ id: 'source', shapeId: 'theorem.media.image.v1', required: true }],
      outputs: [{ id: 'asset', shapeId: 'theorem.media.image.v1', required: true }],
    },
    {
      id: 'theorem.artifact.compose_mixed',
      title: 'Compose Mixed Artifact',
      role: 'output',
      family: 'artifact',
      summary: 'Persist canonical MixedEditableArtifact binding durable media slots',
      owner: 'api::programmable_graph_artifacts',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'reversible',
      nodeKind: 'sink',
      inputs: [
        { id: 'metrics', shapeId: 'theorem.metrics.v1' },
        { id: 'hero_edited', shapeId: 'theorem.media.image.v1' },
        { id: 'app', shapeId: 'theorem.artifact.html.v1' },
      ],
      outputs: [{ id: 'artifact', shapeId: 'theorem.artifact.mixed.v1' }],
    },
    {
      id: 'composition:artifact_studio_pipeline',
      title: 'Artifact Studio Pipeline',
      role: 'published_composition',
      family: 'compositions',
      summary: 'Published 4-pathway composition (compute + Observable + OpenUI + Media + Mixed)',
      owner: 'api::programmable_graph',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'reversible',
      nodeKind: 'compound',
      inputs: [{ id: 'brief', shapeId: 'theorem.text.v1' }],
      outputs: [{ id: 'artifact', shapeId: 'theorem.artifact.mixed.v1' }],
      programId: 'program:studio-4-pathway',
      toolName: 'artifact_studio_pipeline',
    },
    {
      id: 'aid:openui-grammar',
      title: 'OpenUI Authoring Grammar',
      role: 'authoring_aid',
      family: 'authoring',
      summary: 'Reference vocabulary & grammar for OpenUI Lang (non-executing)',
      owner: 'artifact_capabilities',
      executable: false,
      availability: 'non_executing',
      authorized: true,
      requiredScopes: [],
      effectClass: 'none',
      inputs: [],
      outputs: [],
    },
    {
      id: 'renderer:theorem-mixed-artifact',
      title: 'Mixed Artifact Surface Renderer',
      role: 'runtime_renderer',
      family: 'renderer',
      summary: 'Browser renderer for theorem-mixed_artifact parts (non-executing)',
      owner: 'theorem-ui',
      executable: false,
      availability: 'non_executing',
      authorized: true,
      requiredScopes: [],
      effectClass: 'none',
      inputs: [],
      outputs: [],
    },
  ],
  edges: [],
}

export const STUDIO_PROGRAM: ProgramDefinition = {
  tenant_id: 'story',
  name: 'Sunset Dock 4-Pathway Artifact Studio',
  intent:
    'Compute harbor telemetry, publish Observable & OpenUI & HTML App views, generate & refine durable media, and compose a canonical mixed artifact.',
  authority: 'advisory',
  environment: { bindings: [] },
  trigger: { kind: 'graph_change', labels: ['TheoremMixedArtifact'], properties: [] },
  budget: { max_invocations: 20, window_seconds: 3600, max_cost_microunits: 1_000_000 },
  approval: { mode: 'preapproved_within_grants', grant_ids: ['grant:studio'] },
  metadata: {},
  nodes: [
    {
      id: 'metrics',
      kind: 'rule',
      block_id: 'theorem.compute.metrics',
      expression_root: 'harbor_telemetry',
      parameters: { window: '24h', unit: 'knots' },
      contract: {
        id: 'contract:theorem.compute.metrics',
        name: 'Compute Metrics',
        version: '1.0.0',
        description: 'Deterministic harbor telemetry summary',
        capabilities: [
          {
            name: 'compute_metrics',
            description: 'Summarize series values',
            input_schema: {
              type: 'object',
              properties: {
                window: { type: 'string', title: 'Window', default: '24h' },
                unit: { type: 'string', title: 'Unit', default: 'knots' },
              },
            },
            has_side_effects: false,
          },
        ],
      },
      inputs: [],
      outputs: [{ id: 'out', shape_id: 'theorem.metrics.v1' }],
      bypassed: false,
      muted: false,
    },
    {
      id: 'img_gen',
      kind: 'rule',
      block_id: 'theorem.media.image_generate',
      expression_root: 'generate_harbor_pier',
      parameters: {
        model: 'gemini-2.5-flash-image',
        prompt: 'Coastal harbor pier at golden dusk',
      },
      contract: {
        id: 'contract:theorem.media.image_generate',
        name: 'Generate Image',
        version: '1.0.0',
        description: 'Persist durable media image asset',
        capabilities: [
          {
            name: 'generate_image',
            description: 'Generate image',
            input_schema: {
              type: 'object',
              properties: {
                model: { type: 'string', title: 'Model', default: 'gemini-2.5-flash-image' },
              },
            },
            has_side_effects: true,
          },
        ],
      },
      inputs: [],
      outputs: [{ id: 'asset', shape_id: 'theorem.media.image.v1' }],
      bypassed: false,
      muted: false,
    },
    {
      id: 'obs',
      kind: 'rule',
      block_id: 'theorem.artifact.publish_observable',
      expression_root: 'observable_tide_notebook',
      parameters: { title: 'Harbor Tide Notebook' },
      contract: {
        id: 'contract:theorem.artifact.publish_observable',
        name: 'Publish Observable',
        version: '1.0.0',
        description: 'Publish reactive Observable notebook',
        capabilities: [],
      },
      inputs: [{ id: 'in', shape_id: 'theorem.metrics.v1' }],
      outputs: [{ id: 'artifact', shape_id: 'theorem.artifact.observable.v1' }],
      bypassed: false,
      muted: false,
    },
    {
      id: 'img_edit',
      kind: 'rule',
      block_id: 'theorem.media.image_edit',
      expression_root: 'add_amber_lantern',
      parameters: { instruction: 'Add warm glowing amber lantern at pier tip' },
      contract: {
        id: 'contract:theorem.media.image_edit',
        name: 'Edit Image',
        version: '1.0.0',
        description: 'Lineage-preserving media refinement',
        capabilities: [
          {
            name: 'edit_image',
            description: 'Edit durable media image',
            input_schema: {
              type: 'object',
              properties: {
                instruction: { type: 'string', title: 'Edit instruction' },
              },
            },
            has_side_effects: true,
          },
        ],
      },
      inputs: [{ id: 'source', shape_id: 'theorem.media.image.v1' }],
      outputs: [{ id: 'asset', shape_id: 'theorem.media.image.v1' }],
      bypassed: false,
      muted: false,
    },
    {
      id: 'openui',
      kind: 'rule',
      block_id: 'theorem.artifact.publish_openui',
      expression_root: 'openui_brief_card',
      parameters: { title: 'Harbor Executive Brief' },
      contract: {
        id: 'contract:theorem.artifact.publish_openui',
        name: 'Publish OpenUI',
        version: '1.0.0',
        description: 'Publish typed OpenUI summary card',
        capabilities: [],
      },
      inputs: [{ id: 'in', shape_id: 'theorem.metrics.v1' }],
      outputs: [{ id: 'artifact', shape_id: 'theorem.artifact.openui.v1' }],
      bypassed: false,
      muted: false,
    },
    {
      id: 'html_app',
      kind: 'rule',
      block_id: 'theorem.artifact.publish_html_app',
      expression_root: 'interactive_harbor_app',
      parameters: { title: 'Sunset Dock Simulator' },
      contract: {
        id: 'contract:theorem.artifact.publish_html_app',
        name: 'Publish HTML App',
        version: '1.0.0',
        description: 'Publish interactive HTML/JS App artifact',
        capabilities: [],
      },
      inputs: [
        { id: 'notebook', shape_id: 'theorem.artifact.observable.v1' },
        { id: 'hero', shape_id: 'theorem.media.image.v1' },
      ],
      outputs: [{ id: 'artifact', shape_id: 'theorem.artifact.html.v1' }],
      bypassed: false,
      muted: false,
    },
    {
      id: 'mixed',
      kind: 'sink',
      block_id: 'theorem.artifact.compose_mixed',
      sink_id: 'sunset-poster',
      asserts: false,
      effect: 'advisory',
      parameters: { columns: 2, palette: 'sunset-dock' },
      contract: {
        id: 'contract:theorem.artifact.compose_mixed',
        name: 'Compose Mixed Artifact',
        version: '1.0.0',
        description: 'Persist canonical MixedEditableArtifact with durable slots & revision history',
        capabilities: [
          {
            name: 'compose_mixed_artifact',
            description: 'Compose mixed artifact',
            input_schema: {
              type: 'object',
              properties: {
                columns: { type: 'number', title: 'Columns', default: 2 },
                palette: { type: 'string', title: 'Palette', default: 'sunset-dock' },
              },
            },
            has_side_effects: true,
          },
        ],
      },
      inputs: [
        { id: 'brief', shape_id: 'theorem.artifact.openui.v1' },
        { id: 'app', shape_id: 'theorem.artifact.html.v1' },
        { id: 'hero_edited', shape_id: 'theorem.media.image.v1' },
      ],
      outputs: [{ id: 'artifact', shape_id: 'theorem.artifact.mixed.v1' }],
      bypassed: false,
      muted: false,
    },
  ],
  edges: [
    { id: 'e-metrics-obs', from_node: 'metrics', from_port: 'out', to_node: 'obs', to_port: 'in' },
    { id: 'e-metrics-openui', from_node: 'metrics', from_port: 'out', to_node: 'openui', to_port: 'in' },
    { id: 'e-img-edit', from_node: 'img_gen', from_port: 'asset', to_node: 'img_edit', to_port: 'source' },
    { id: 'e-obs-html', from_node: 'obs', from_port: 'artifact', to_node: 'html_app', to_port: 'notebook' },
    { id: 'e-edit-html', from_node: 'img_edit', from_port: 'asset', to_node: 'html_app', to_port: 'hero' },
    { id: 'e-openui-mixed', from_node: 'openui', from_port: 'artifact', to_node: 'mixed', to_port: 'brief' },
    { id: 'e-html-mixed', from_node: 'html_app', from_port: 'artifact', to_node: 'mixed', to_port: 'app' },
    { id: 'e-edit-mixed', from_node: 'img_edit', from_port: 'asset', to_node: 'mixed', to_port: 'hero_edited' },
  ],
}

export const STUDIO_POSITIONS = {
  metrics: { x: 20, y: 20 },
  img_gen: { x: 20, y: 340 },
  openui: { x: 330, y: -40 },
  obs: { x: 330, y: 155 },
  img_edit: { x: 330, y: 340 },
  html_app: { x: 645, y: 140 },
  mixed: { x: 950, y: 120 },
}

export const STUDIO_RECEIPT: ProgramRunReceipt = {
  run_id: 'run:studio-4-pathway-01',
  program_id: 'program:studio-4-pathway',
  receipt_id: 'receipt:studio-01',
  validation: { program_id: 'program:studio-4-pathway', checks: [{ requirement: 'acyclic', passed: true }] },
  events: [],
  final_liveness: {
    metrics: 'dormant',
    img_gen: 'dormant',
    obs: 'dormant',
    openui: 'dormant',
    img_edit: 'dormant',
    html_app: 'dormant',
    mixed: 'dormant',
  },
  tweak_overlay: {},
  runtime_receipts: {},
  inspections: {
    metrics: {
      node_id: 'metrics',
      pinned: false,
      stale: false,
      outputs: {
        storage: 'inline',
        value: {
          count: 6,
          mean: 72.5,
          series: [
            { label: '00:00', value: 38 },
            { label: '04:00', value: 52 },
            { label: '08:00', value: 68 },
            { label: '12:00', value: 84 },
            { label: '16:00', value: 93 },
            { label: '20:00', value: 100 },
          ],
        },
      },
    },
    img_gen: {
      node_id: 'img_gen',
      pinned: false,
      stale: false,
      outputs: {
        storage: 'inline',
        value: {
          assetId: 'asset:sha256:eea9110b7ffe8443',
          contentUrl: STUDIO_HARBOR_PIER_DATA_URI,
          generationId: 'gen-harbor-pier-v1',
        },
      },
    },
    obs: {
      node_id: 'obs',
      pinned: false,
      stale: false,
      outputs: {
        storage: 'inline',
        value: {
          artifactId: 'art:observable-tide',
          form: 'observable',
          title: 'Harbor Tide Notebook',
          revision: 2,
        },
      },
    },
    openui: {
      node_id: 'openui',
      pinned: false,
      stale: false,
      outputs: {
        storage: 'inline',
        value: {
          artifactId: 'art:openui-brief',
          form: 'openui',
          title: 'Harbor Executive Brief',
          revision: 1,
        },
      },
    },
    img_edit: {
      node_id: 'img_edit',
      pinned: false,
      stale: false,
      outputs: {
        storage: 'inline',
        value: {
          assetId: 'asset:sha256:4881712b06e60345',
          originAssetId: 'asset:sha256:eea9110b7ffe8443',
          contentUrl: STUDIO_HARBOR_LANTERN_DATA_URI,
          generationId: 'gen-harbor-lantern-v2',
        },
      },
    },
    html_app: {
      node_id: 'html_app',
      pinned: false,
      stale: false,
      outputs: {
        storage: 'inline',
        value: {
          artifactId: 'art:html-harbor-sim',
          form: 'html_app',
          title: 'Sunset Dock Simulator',
          revision: 3,
        },
      },
    },
    mixed: {
      node_id: 'mixed',
      pinned: false,
      stale: false,
      outputs: {
        storage: 'inline',
        value: {
          artifact: STUDIO_MIXED_ARTIFACT as unknown as JsonValue,
        },
      },
    },
  },
}
