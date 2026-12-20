// What an insert of a Notes kind asks for before the page owner makes the block: an image's upload (in the
// active project), an embed's address, a table's first grid.
import { afterEach, describe, expect, test } from 'bun:test'
import type { QueryClient } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, settle, waitFor } from '../../../../test/workspace'
import { useKindPrepare } from './kind-prepare'
import type { Prepared } from './kind-prepare'
import { NEW_TABLE } from './kind-views'

type Hook = ReturnType<typeof useKindPrepare>

async function mount(options: {
  file: File | null
  upload?: (projectId: string, file: File) => Promise<string>
  project?: string
}) {
  const seen: { hook?: Hook; uploads: Array<[string, string]> } = { uploads: [] }
  function Probe() {
    seen.hook = useKindPrepare({
      pickFile: async () => options.file,
      upload:
        options.upload ??
        (async (projectId, file) => {
          seen.uploads.push([projectId, file.name])
          return 'upload-1'
        }),
    })
    return seen.hook.element
  }
  const { queryClient } = await render(<Probe />)
  if (options.project !== undefined) seed(queryClient, options.project)
  // React Query tells its observers on a timer.
  await settle()
  await waitFor(() => seen.hook)
  return seen
}

function seed(queryClient: QueryClient, projectId: string) {
  act(() => {
    queryClient.setQueryData(['theorem', 'projects'], [{ projectId, provenance: 'inbox', createdAtMs: 1 }])
  })
}

afterEach(() => cleanup())

describe('preparing an insert', () => {
  test("an image is uploaded to the active project and kept; the block holds the upload's id", async () => {
    const seen = await mount({ file: new File(['x'], 'cat.png', { type: 'image/png' }), project: 'proj-1' })
    let prepared: Prepared | undefined
    await act(async () => {
      prepared = await seen.hook!.prepare('image', undefined)
    })
    expect(prepared).toEqual({ status: 'ready', attrs: { upload_id: 'upload-1' } })
    expect(seen.uploads).toEqual([['proj-1', 'cat.png']])
  })

  test('a file keeps its name with its upload; its size and type are left to the server', async () => {
    const seen = await mount({ file: new File(['x'], 'paper.pdf', { type: 'application/pdf' }), project: 'proj-1' })
    let prepared: Prepared | undefined
    await act(async () => {
      prepared = await seen.hook!.prepare('attachment', undefined)
    })
    expect(prepared).toEqual({ status: 'ready', attrs: { upload_id: 'upload-1', name: 'paper.pdf' } })
    cleanup()
    const homeless = await mount({ file: new File(['x'], 'paper.pdf') })
    expect(await homeless.hook!.prepare('attachment', undefined)).toEqual({
      status: 'failed',
      message: 'Pick a project before adding files.',
    })
  })

  test('closing the picker adds nothing; no project, or a failed upload, says why', async () => {
    const cancelled = await mount({ file: null, project: 'proj-1' })
    expect(await cancelled.hook!.prepare('image', undefined)).toEqual({ status: 'cancelled' })
    cleanup()
    const homeless = await mount({ file: new File(['x'], 'cat.png') })
    expect(await homeless.hook!.prepare('image', undefined)).toEqual({
      status: 'failed',
      message: 'Pick a project before adding images.',
    })
    cleanup()
    const failing = await mount({
      file: new File(['x'], 'cat.png'),
      project: 'proj-1',
      upload: async () => {
        throw new Error('too large')
      },
    })
    let prepared: Prepared | undefined
    await act(async () => {
      prepared = await failing.hook!.prepare('image', undefined)
    })
    expect(prepared?.status).toBe('failed')
    expect(prepared?.status === 'failed' && prepared.message).toContain('cat.png')
  })

  test('an embed asks for its address; a table starts with a grid; other kinds take their data', async () => {
    const seen = await mount({ file: null })
    let embed: Promise<Prepared> | undefined
    act(() => {
      embed = seen.hook!.prepare('embed', undefined)
    })
    const field = await waitFor(() => document.querySelector<HTMLInputElement>('input[aria-label="Address"]'))
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      set.call(field, 'example.com/watch')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      field.form!.requestSubmit()
    })
    expect(await embed).toEqual({ status: 'ready', attrs: { url: 'https://example.com/watch' } })
    expect(await seen.hook!.prepare('table', undefined)).toEqual({ status: 'ready', attrs: { ...NEW_TABLE } })
    expect(await seen.hook!.prepare('heading', { level: 2 })).toEqual({ status: 'ready', attrs: { level: 2 } })
  })
})
