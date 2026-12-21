import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { digestBytes } from '@/lib/blocks/artifact-runtime/digest'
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
