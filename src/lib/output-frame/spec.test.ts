import { describe, expect, test } from 'bun:test'
import { digestBytes } from '@/lib/blocks/artifact-runtime/digest'
import {
  AFM_MEDIA_TYPE,
  compileOutputViewSpec,
  diffOutputPlan,
  PAGES_ANYWIDGET_MEDIA_TYPE,
  PAGES_MODULE_VIEW_MEDIA_TYPE,
  planOutputView,
} from './spec'

const utf8 = (s: string) => new TextEncoder().encode(s)

describe('output-frame spec parser and planner', () => {
  test('distinguishes standard AFM format from Pages anywidget v2 and module views', async () => {
    const esm = 'export default { render({ el }) { el.textContent = "ok"; } }'
    const css = '.w { color: var(--foreground); }'
    const esmDigest = await digestBytes(utf8(esm))
    const cssDigest = await digestBytes(utf8(css))

    const afm = compileOutputViewSpec({
      mediaType: AFM_MEDIA_TYPE,
      title: 'Standalone counter',
      _esm: esm,
      _esmDigest: esmDigest,
      _css: css,
      _cssDigest: cssDigest,
      state: { count: 1 },
    })
    expect(afm.ok).toBe(true)
    if (!afm.ok) return
    expect(afm.compiled.format).toBe('afm')
    expect(afm.compiled.executionModel).toBe('local-afm')
    expect(afm.compiled.mediaType).toBe(AFM_MEDIA_TYPE)
    expect(afm.compiled.dependencies).toHaveLength(2)
    expect(afm.compiled.dependencies.every((d) => d.channel === 'code')).toBe(
      true,
    )

    const pagesWidget = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Bound widget',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { values: null },
      buffers: [
        {
          source: {
            kind: 'workspace-file',
            workspaceId: 'ws_demo',
            path: 'data/metrics.json',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['values'],
        },
      ],
    })
    expect(pagesWidget.ok).toBe(true)
    if (!pagesWidget.ok) return
    expect(pagesWidget.compiled.format).toBe('pages-anywidget')
    expect(pagesWidget.compiled.dependencies).toHaveLength(2)
    expect(pagesWidget.compiled.dependencies[0]?.channel).toBe('code')
    expect(pagesWidget.compiled.dependencies[1]?.channel).toBe('data')

    const moduleView = compileOutputViewSpec({
      mediaType: PAGES_MODULE_VIEW_MEDIA_TYPE,
      title: 'Module explorer',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      files: {
        metrics: {
          kind: 'workspace-file',
          workspaceId: 'ws_demo',
          path: 'data/metrics.json',
          mode: 'pin',
          hash: 'a'.repeat(64),
          mediaType: 'application/json',
        },
      },
    })
    expect(moduleView.ok).toBe(true)
    if (!moduleView.ok) return
    expect(moduleView.compiled.format).toBe('pages-module')
    expect(moduleView.compiled.dependencies.map((d) => d.name)).toEqual([
      'entry',
      'data/metrics',
    ])
  })

  test('refuses follow bindings on code assets unless explicitly allowed, and rejects follow on pin-only artifact results/blobs', async () => {
    const unpinnedCode = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      module: {
        kind: 'workspace-file',
        workspaceId: 'ws_demo',
        path: 'widgets/live.js',
        mode: 'follow',
        mediaType: 'text/javascript',
      },
    })
    expect(unpinnedCode.ok).toBe(false)
    if (!unpinnedCode.ok) {
      expect(unpinnedCode.error).toMatch(/pinned/i)
    }

    const followResult = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      module: {
        kind: 'inline',
        text: 'export default {}',
        mediaType: 'text/javascript',
        digest: await digestBytes(utf8('export default {}')),
      },
      state: { payload: null },
      buffers: [
        {
          source: {
            kind: 'result',
            resultId: `sha256:${'1'.repeat(64)}`,
            mode: 'follow' as 'pin',
          },
          path: ['payload'],
        },
      ],
    })
    expect(followResult.ok).toBe(false)
    if (!followResult.ok) {
      expect(followResult.error).toMatch(/pin/i)
    }
  })

  test('rejects prototype keys, oversized specs, and invalid media types', async () => {
    const esm = 'export default {}'
    const esmDigest = await digestBytes(utf8(esm))

    const protoSpec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      models: JSON.parse('{"__proto__":{"module":{"kind":"inline"}}}'),
    })
    expect(protoSpec.ok).toBe(false)

    const wrongMime = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/plain',
        digest: esmDigest,
      },
    })
    expect(wrongMime.ok).toBe(false)

    const huge = compileOutputViewSpec({
      mediaType: AFM_MEDIA_TYPE,
      _esm: esm,
      _esmDigest: esmDigest,
      state: { pad: 'x'.repeat(70 * 1024) },
    })
    expect(huge.ok).toBe(false)
    if (!huge.ok) expect(huge.error).toMatch(/64 KiB/i)
  })

  test('separates code updates from data-only updates in plan diffing', async () => {
    const esm = 'export default {}'
    const esmDigest = await digestBytes(utf8(esm))
    const compiledRes = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Live view',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { data: null },
      buffers: [
        {
          source: {
            kind: 'workspace-file',
            workspaceId: 'ws_demo',
            path: 'data.json',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['data'],
        },
      ],
    })
    expect(compiledRes.ok).toBe(true)
    if (!compiledRes.ok) return
    const { compiled } = compiledRes
    const codeName = compiled.dependencies[0]!.name
    const dataName = compiled.dependencies[1]!.name

    const p1 = planOutputView(compiled, {
      [codeName]: {
        digest: esmDigest,
        mediaType: 'text/javascript',
        revision: '1',
      },
      [dataName]: {
        digest: `sha256:${'a'.repeat(64)}`,
        mediaType: 'application/json',
        revision: 'rev-1',
      },
    })
    const p2DataOnly = planOutputView(compiled, {
      [codeName]: {
        digest: esmDigest,
        mediaType: 'text/javascript',
        revision: '1',
      },
      [dataName]: {
        digest: `sha256:${'b'.repeat(64)}`,
        mediaType: 'application/json',
        revision: 'rev-2',
      },
    })
    const p3CodeDrift = planOutputView(compiled, {
      [codeName]: {
        digest: `sha256:${'c'.repeat(64)}`,
        mediaType: 'text/javascript',
        revision: '2',
      },
      [dataName]: {
        digest: `sha256:${'b'.repeat(64)}`,
        mediaType: 'application/json',
        revision: 'rev-2',
      },
    })

    expect(diffOutputPlan(p1, p1)).toEqual({
      kind: 'none',
      changedData: [],
      titleChanged: false,
    })
    expect(diffOutputPlan(p1, p2DataOnly)).toEqual({
      kind: 'data',
      changedData: [dataName],
      titleChanged: false,
    })
    expect(diffOutputPlan(p2DataOnly, p3CodeDrift)).toEqual({
      kind: 'code-changed',
      changedData: [],
      titleChanged: false,
    })
  })

  test('supports scoped mutable source-head bindings in follow and pin modes while keeping code assets pinned', async () => {
    const esm = 'export default {}'
    const esmDigest = await digestBytes(utf8(esm))

    const followData = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Live Head View',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { rows: null },
      buffers: [
        {
          source: {
            kind: 'source-head',
            headId: 'analysis/telemetry:latest',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['rows'],
        },
      ],
    })
    expect(followData.ok).toBe(true)

    const pinnedMissingRef = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { rows: null },
      buffers: [
        {
          source: {
            kind: 'source-head',
            headId: 'analysis/telemetry:latest',
            mode: 'pin',
          },
          path: ['rows'],
        },
      ],
    })
    expect(pinnedMissingRef.ok).toBe(false)

    const unpinnedCodeHead = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      module: {
        kind: 'source-head',
        headId: 'widgets/live',
        mode: 'follow',
        mediaType: 'text/javascript',
      },
    })
    expect(unpinnedCodeHead.ok).toBe(false)
  })

  test('compiles live kernelComm bindings on AFM and Pages Anywidget specs and rejects invalid lease/module bindings', async () => {
    const esm = 'export default { render({ el }) { el.textContent = "live" } }'
    const esmDigest = await digestBytes(utf8(esm))

    const liveAfm = compileOutputViewSpec({
      mediaType: 'application/vnd.anywidget.afm+json',
      title: 'Live Comm Widget',
      _esm: esm,
      _esmDigest: esmDigest,
      state: { count: 0 },
      kernelComm: {
        notebookId: 'nb:demo-1',
        sessionId: 'sess_01',
        commId: 'comm-abc',
        leaseEpoch: 2,
      },
    })
    expect(liveAfm.ok).toBe(true)
    if (liveAfm.ok) {
      expect(liveAfm.compiled.executionModel).toBe('live-kernel-comm')
      expect(liveAfm.compiled.kernelComm).toEqual({
        notebookId: 'nb:demo-1',
        sessionId: 'sess_01',
        commId: 'comm-abc',
        leaseEpoch: 2,
      })
    }

    // Module views refuse kernelComm (module views use FileObject streams, not Jupyter widget comms)
    const moduleWithComm = compileOutputViewSpec({
      mediaType: 'application/vnd.nteract.module-view.v1+json',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      kernelComm: {
        notebookId: 'nb-1',
        sessionId: 'sess-1',
        commId: 'comm-1',
        leaseEpoch: 1,
      },
    })
    expect(moduleWithComm.ok).toBe(false)

    // Invalid leaseEpoch (0) or path-traversal ID is rejected
    const badEpoch = compileOutputViewSpec({
      mediaType: 'application/vnd.anywidget.afm+json',
      _esm: esm,
      _esmDigest: esmDigest,
      kernelComm: {
        notebookId: 'nb-1',
        sessionId: 'sess-1',
        commId: 'comm-1',
        leaseEpoch: 0,
      },
    })
    expect(badEpoch.ok).toBe(false)

    const traversalId = compileOutputViewSpec({
      mediaType: 'application/vnd.anywidget.afm+json',
      _esm: esm,
      _esmDigest: esmDigest,
      kernelComm: {
        notebookId: '../escape',
        sessionId: 'sess-1',
        commId: 'comm-1',
        leaseEpoch: 1,
      },
    })
    expect(traversalId.ok).toBe(false)
  })
})
