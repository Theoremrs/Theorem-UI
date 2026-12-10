import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import { MultiCanvasBar } from './multi-canvas-bar'

afterEach(() => cleanup())

describe('MultiCanvasBar (C-10 / AC-22)', () => {
  test('lists multiple canvases, switches between them, and duplicates with explicit reference mode', async () => {
    const selected: string[] = []
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = []
    const spaces = [
      { revision: 1, space: { id: 'canvas-a', title: 'Canvas Alpha', archived: false } },
      { revision: 2, space: { id: 'canvas-b', title: 'Canvas Beta', archived: false } },
    ]

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
      requests.push({ url, method, body })

      if (url.startsWith('/api/spaces/v1') && method === 'GET') {
        return new Response(JSON.stringify({ spaces }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/duplicate') && method === 'POST') {
        return new Response(
          JSON.stringify({
            revision: 1,
            space: {
              id: 'canvas-dup',
              title: String(body?.title ?? 'Copy'),
              archived: false,
              duplicated_from: {
                source_space_id: 'canvas-a',
                mode: body?.mode ?? 'shared_references',
              },
            },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 200 })
    }) as typeof fetch

    const { container } = await render(
      <MultiCanvasBar
        currentSpaceId="canvas-a"
        currentTitle="Canvas Alpha"
        currentRevision={1}
        onSelectCanvas={(id) => selected.push(id)}
        fetchImpl={fetchImpl}
      />,
    )

    // Allow effect microtasks to settle.
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Switch canvas"]')!
    expect(select.textContent).toContain('Canvas Beta')

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
        select,
        'canvas-b',
      )
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(selected).toContain('canvas-b')

    // Open Duplicate dialog, pick remapped_references, submit form.
    await click(buttonNamed(container, 'Duplicate')!)
    const copiedRadio = container.querySelector<HTMLInputElement>(
      'input[type="radio"][value="remapped_references"]',
    )!
    await click(copiedRadio)
    const dupForm = copiedRadio.closest('form')!
    await act(async () => {
      dupForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(selected).toContain('canvas-dup')
    const dupReq = requests.find((r) => r.url.includes('/duplicate'))
    expect(dupReq?.body?.mode).toBe('remapped_references')
  })
})
