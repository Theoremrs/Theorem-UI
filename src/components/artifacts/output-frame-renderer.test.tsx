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
