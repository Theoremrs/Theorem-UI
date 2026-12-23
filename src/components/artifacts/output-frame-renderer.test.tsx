import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { digestBytes } from '@/lib/blocks/artifact-runtime/digest'
import type { mountLiveCommOutput } from '@/lib/output-frame/live-comm-host'
import { PAGES_ANYWIDGET_MEDIA_TYPE } from '@/lib/output-frame/spec'
import { cleanup, render, waitFor } from '../../../test/blocks/render'

const mountModuleOutput = mock(
  (
    _container: HTMLElement,
    _output: unknown,
    options: { onState?: (state: string, error?: string) => void },
  ) => {
    options.onState?.('ready')
    return {
      destroy() {},
      setData() {},
      setHostContext() {},
    }
  },
)

// Keep the renderer test on its source/authorization boundary. The real frame
// runtime is exercised elsewhere; a synchronous ready handle makes cache hits
// and owner re-reads observable without an iframe.
mock.module('@nteract/output-frame', () => ({
  mountModuleOutput,
  readHostContext: () => ({ theme: 'light', styles: { variables: {} } }),
}))
mock.module('@/lib/output-frame/frame-runtime.gen', () => ({
  FRAME_RUNTIME: 'export {}',
}))

afterEach(cleanup)

test('renderer without explicit owners re-reads a pinned protected blob after revocation instead of serving cached bytes', async () => {
  const { OutputFrameView } = await import('./output-frame-renderer')
  const enc = new TextEncoder()
  const payload = enc.encode('{"secret":"protected"}')
  const digest = await digestBytes(payload)
  const esm =
    'export default { render({ el }) { el.textContent = "protected" } }'
  const esmDigest = await digestBytes(enc.encode(esm))
  const spec = {
    mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
    title: 'Protected pinned output',
    module: {
      kind: 'inline',
      text: esm,
      mediaType: 'text/javascript',
      digest: esmDigest,
    },
    state: { secret: null },
    buffers: [
      {
        source: {
          kind: 'blob',
          digest,
          mode: 'pin',
          mediaType: 'application/json',
        },
        path: ['secret'],
      },
    ],
  }

  let authorized = true
  let blobReads = 0
  const readBlob = async (input: RequestInfo | URL) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname !== '/api/apps/v1/artifacts/blobs/raw') {
      return Response.json({ code: 'not_found' }, { status: 404 })
    }
    blobReads += 1
    if (!authorized) {
      return Response.json(
        {
          code: 'forbidden',
          message: 'Access to the pinned blob was revoked.',
        },
        { status: 403 },
      )
    }
    return new Response(payload, {
      status: 200,
      headers: { 'X-Theorem-Blob-Sha256': digest },
    })
  }
  const fetchSpy = spyOn(window, 'fetch').mockImplementation(
    Object.assign(readBlob, { preconnect: window.fetch.preconnect }),
  )

  try {
    const first = await render(
      <OutputFrameView
        viewId="protected-pinned"
        spec={spec}
        frameUrl="https://frames.example.test/__output-frame/v2/"
      />,
    )
    await waitFor(() =>
      first.container.querySelector('[data-output-state="ready"]')
        ? true
        : null,
    )
    expect(blobReads).toBe(1)

    // A refresh of the same mounted view must re-authorize through the owner.
    authorized = false
    await first.rerender(
      <OutputFrameView
        viewId="protected-pinned"
        spec={{ ...spec, title: 'Protected pinned output (refreshed)' }}
        frameUrl="https://frames.example.test/__output-frame/v2/"
      />,
    )
    const refreshed = await waitFor(() =>
      first.container.querySelector('[data-error-code="unauthorized"]'),
    )
    expect(refreshed.textContent).toContain('revoked')
    expect(blobReads).toBe(2)
    await cleanup()

    // A later mount must not inherit the earlier grant's bytes either.
    const second = await render(
      <OutputFrameView
        viewId="protected-pinned"
        spec={spec}
        frameUrl="https://frames.example.test/__output-frame/v2/"
      />,
    )
    const unavailable = await waitFor(() =>
      second.container.querySelector('[data-error-code="unauthorized"]'),
    )
    expect(unavailable.textContent).toContain('revoked')
    expect(blobReads).toBe(3)
  } finally {
    fetchSpy.mockRestore()
  }
})

test('mounted artifact views keep selection with their own placement on remount', async () => {
  const { OutputFrameArtifact } = await import('./output-frame-renderer')
  const { OutputFrameHostProvider } = await import('./output-frame-context')
  const { useOutputViewStore } = await import('@/lib/output-frame/view-state')
  const esm = 'export default { render() {} }'
  const artifact = {
    partId: 'part',
    artifactId: 'shared-output',
    revision: '1',
    kind: 'anywidget',
    rendererId: 'theorem-output',
    contractVersion: 'theorem-artifact-v1',
    lifecycle: 'ready',
    patchSequence: 1,
    title: 'Shared output',
    content: JSON.stringify({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: await digestBytes(new TextEncoder().encode(esm)),
      },
      state: {},
    }),
    language: 'anywidget',
    fallbackText: '',
    payloadRef: undefined,
    runId: undefined,
    sourceTool: undefined,
  }
  const session = await import('@/lib/theorem/client')
  const identity = {
    schema: 'theorem.chat.bootstrap.v1',
    projects: { items: [] },
    uploadLimits: { maxCount: 10, maxTotalBytes: 1024 },
    tenantId: 'private-tenant-marker',
    principalId: 'private-principal-marker',
    csrfToken: 'test',
  }
  const bootstrap = spyOn(session, 'bootstrap').mockResolvedValue(identity)
  const onAsk = mock((_reference: unknown) => {})
  const view = (spaceId?: string) => (
    <OutputFrameHostProvider
      key={spaceId ?? 'flow'}
      value={{
        onAsk,
        threadId: 'thread',
        messageId: 'message',
        canvasPlacement: spaceId
          ? { spaceId, placementId: 'same-placement-id' }
          : undefined,
        frameUrl: 'https://frames.example.test/__output-frame/v2/',
      }}
    >
      <OutputFrameArtifact artifact={artifact} latest={false} />
    </OutputFrameHostProvider>
  )
  try {
    const mounted = await render(
      <>
        {view('canvas-a')}
        {view('canvas-b')}
        {view()}
      </>,
    )
    const controls = () =>
      Array.from(
        mounted.container.querySelectorAll<HTMLButtonElement>(
          '[data-action="toggle-selection"]',
        ),
      )
    await waitFor(() => controls().length === 3)
    const { act } = await import('react')
    await act(() => controls()[0]!.click())
    expect(controls().map((button) => button.textContent)).toEqual([
      'Selected',
      'Select',
      'Select',
    ])

    const ask = mounted.container.querySelector<HTMLButtonElement>('[data-action="ask-output"]')
    await act(() => ask?.click())
    expect(onAsk).toHaveBeenCalledTimes(1)
    const visible = mounted.container.innerHTML + JSON.stringify(onAsk.mock.calls)
    expect(visible).not.toContain(identity.tenantId)
    expect(visible).not.toContain(identity.principalId)

    await mounted.rerender(
      <>
        {view('canvas-b')}
        {view()}
      </>,
    )
    await mounted.rerender(
      <>
        {view('canvas-a')}
        {view('canvas-b')}
        {view()}
      </>,
    )
    await waitFor(() => controls().length === 3)
    expect(controls().map((button) => button.textContent)).toEqual([
      'Selected',
      'Select',
      'Select',
    ])
    await mounted.rerender(null)
    bootstrap.mockResolvedValue({ ...identity, principalId: 'other-participant' })
    await mounted.rerender(view('canvas-a'))
    await waitFor(() => controls().length === 1)
    expect(controls()[0]?.textContent).toBe('Select')
    await mounted.rerender(null)
    bootstrap.mockImplementation(() => {
      throw new DOMException('sessionStorage unavailable', 'SecurityError')
    })
    await mounted.rerender(<>{view('canvas-a')}{view('canvas-b')}</>)
    await waitFor(() => controls().length === 2)
    await act(() => controls()[0]!.click())
    expect(controls().map((button) => button.textContent)).toEqual(['Selected', 'Select'])
  } finally {
    bootstrap.mockRestore()
    await (
      await import('react')
    ).act(() => useOutputViewStore.getState().clear())
  }
})

const liveMounts: Array<{
  options: Parameters<typeof mountLiveCommOutput>[2]
  markCommClosed: ReturnType<typeof mock<(reason?: string) => void>>
}> = []
mock.module('@/lib/output-frame/live-comm-host', () => ({
  mountLiveCommOutput: (
    _container: HTMLElement,
    _output: unknown,
    options: (typeof liveMounts)[number]['options'],
  ) => {
    const markCommClosed = mock((_reason?: string) => {})
    liveMounts.push({ options, markCommClosed })
    options.onState?.('ready')
    return {
      destroy() {},
      setData() {},
      setHostContext() {},
      applyRemoteUpdate() {},
      deliverCustomMessage() {},
      markCommClosed,
    }
  },
}))

test('shows live write refusal without closing and resets it when the owner changes', async () => {
  const { OutputFrameView } = await import('./output-frame-renderer')
  const { act } = await import('react')
  const session = await import('@/lib/theorem/client')
  const mutateSpy = spyOn(session, 'mutate').mockImplementation(
    (send) => send({ 'X-CSRF-Token': 'fixture', 'Idempotency-Key': 'fixture' }),
  )
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  const sources: Array<EventTarget> = []
  Object.defineProperty(globalThis, 'EventSource', {
    configurable: true,
    value: class extends EventTarget {
      constructor() {
        super()
        sources.push(this)
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() {}
    },
  })
  const binding = { notebookId: 'n', sessionId: 's', commId: 'c', leaseEpoch: 1 }
  const read = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return Response.json({
      code: 'notebook_comm_callback_failed', detail: 'private exception detail',
    }, { status: 422 })
    const sessionId = String(input).endsWith('/other') ? 'other' : 's'
    return Response.json({
      ...binding, sessionId, schema: 'theorem.notebook-runtime-session/1', status: 'running',
      comms: { c: { commId: 'c', closed: false, lastCallbackSeq: 0, state: {},
        buffers: [], bufferPaths: [] } },
    })
  }
  const fetchSpy = spyOn(window, 'fetch').mockImplementation(
    Object.assign(read, { preconnect: window.fetch.preconnect }),
  )
  const esm = 'export default { render() {} }'
  const spec = {
    mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
    module: { kind: 'inline', text: esm, mediaType: 'text/javascript',
      digest: await digestBytes(new TextEncoder().encode(esm)) },
    state: {},
  }
  const other = { ...binding, sessionId: 'other' }
  const view = (liveComm: typeof binding) => (
    <OutputFrameView viewId="write-refusal" spec={spec}
      frameUrl="https://frames.example.test/__output-frame/v2/" liveComm={liveComm} />
  )
  const firstMount = liveMounts.length
  try {
    const mounted = await render(view(binding))
    const refusal = () => mounted.container.querySelector('[data-slot="output-comm-write-refusal"]')
    await waitFor(() => !!mounted.container.querySelector('[data-comm-state="connected"]'))
    const mount = liveMounts[firstMount]!
    await act(() => mount.options.onCustomSend({}, []))
    await waitFor(() => !!refusal())
    expect(mount.markCommClosed).not.toHaveBeenCalled()
    expect(mounted.container.textContent).not.toContain('private exception detail')
    await act(() => sources[0]!.dispatchEvent(new MessageEvent('comm_close', {
      data: JSON.stringify({ ...binding, type: 'comm_close', lastCallbackSeq: 0 }),
    })))
    await waitFor(() => !!mounted.container.querySelector('[data-comm-state="closed"]'))
    expect(mount.markCommClosed).toHaveBeenCalledTimes(1)
    expect(refusal()).not.toBeNull()
    await mounted.rerender(view(other))
    await waitFor(() => !!mounted.container.querySelector('[data-comm-state="connected"]'))
    expect(refusal()).toBeNull()
    await act(() => liveMounts[firstMount + 1]!.options.onSaveChanges({
      patch: { count: 2 }, buffers: [], bufferPaths: [],
    }))
    await waitFor(() => !!refusal())
    await mounted.rerender(null)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'EventSource', previous)
    else Reflect.deleteProperty(globalThis, 'EventSource')
    mutateSpy.mockRestore()
    fetchSpy.mockRestore()
  }
})
