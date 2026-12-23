import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import type { ReactNode } from 'react'
import { cleanup, render } from '../../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { noteFilesPath } from './export-actions'
import { ImportDialog } from './import-dialog'
import { downloadMarkdownExport } from '@/lib/theorem/notes-index/io'
import {
  DeleteForeverButton,
  EmptyTrashButton,
} from '../history/confirm-removal'
import { noteLibraryKey } from '@/lib/theorem/notes'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(cleanup)

const calls: string[] = []
const base: FakeRoutes = {
  'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
}
const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
)
const buttons = (text: string) =>
  [...document.querySelectorAll('button')].filter((b) => b.textContent === text)
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy()
  await act(async () => (el as HTMLElement).click())
}
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)))

test('an import shows its plan, applies, and undoes by its import id', async () => {
  calls.length = 0
  const restore = installFakeTheorem({
    ...base,
    'POST /api/files/v1/imports/foreign/plans': async (_p, request) => {
      const form = await request.formData()
      calls.push(`plan ${form.get('preset')}`)
      return {
        plan_id: 'plan-1',
        summary: {
          notes: 50,
          folders: 4,
          attachments: 3,
          canvases: 1,
          bases: 1,
          properties: 7,
          unresolved_links: 2,
        },
        warnings: ['Plugin data skipped'],
      }
    },
    'POST /api/files/v1/imports/foreign/:id/applications': (p) => {
      calls.push(`apply ${p.id}`)
      return { importId: 'imp-1', tag: 'import/2026-11-29-a' }
    },
    'POST /api/files/v1/imports/foreign/:id/undo': (p) => {
      calls.push(`undo ${p.id}`)
      return {}
    },
  })
  try {
    await render(wrap(<ImportDialog open onOpenChange={() => {}} />))
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    const archive = new File(['zip'], 'vault.zip', { type: 'application/zip' })
    Object.defineProperty(input, 'files', { value: [archive] })
    await act(async () =>
      input.dispatchEvent(new Event('change', { bubbles: true })),
    )
    await settle()
    const plan = document.querySelector('[aria-label="Import plan"]')!
    expect(plan.textContent).toContain('Notes50')
    expect(plan.textContent).toContain('Unresolved links2')
    expect(document.body.textContent).toContain('Plugin data skipped')
    await click(buttons('Import')[0])
    await settle()
    expect(document.body.textContent).toContain('import/2026-11-29-a')
    await click(buttons('Undo')[0])
    await settle()
    expect(calls).toEqual(['plan obsidian', 'apply plan-1', 'undo imp-1'])
    expect(document.body.textContent).toContain('Import undone.')
  } finally {
    restore()
  }
})

test('the Capacities source sends its own preset to the plan route', async () => {
  calls.length = 0
  const restore = installFakeTheorem({
    ...base,
    'POST /api/files/v1/imports/foreign/plans': async (_p, request) => {
      const form = await request.formData()
      calls.push(`plan ${form.get('preset')}`)
      return {
        plan_id: 'plan-2',
        summary: {
          notes: 12,
          folders: 0,
          attachments: 1,
          canvases: 0,
          bases: 0,
          properties: 3,
          unresolved_links: 0,
        },
        warnings: [],
      }
    },
  })
  try {
    await render(wrap(<ImportDialog open onOpenChange={() => {}} />))
    const capacities = [...document.querySelectorAll('[role=radio]')].find(
      (el) => el.textContent === 'Capacities export',
    )
    await click(capacities)
    expect(capacities?.getAttribute('aria-checked')).toBe('true')
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    const archive = new File(['zip'], 'capacities.zip', {
      type: 'application/zip',
    })
    Object.defineProperty(input, 'files', { value: [archive] })
    await act(async () =>
      input.dispatchEvent(new Event('change', { bubbles: true })),
    )
    await settle()
    expect(calls).toEqual(['plan capacities'])
    const plan = document.querySelector('[aria-label="Import plan"]')!
    expect(plan.textContent).toContain('Notes12')
  } finally {
    restore()
  }
})

test('export as Markdown downloads the zip from the exports route', async () => {
  let query = ''
  const restore = installFakeTheorem({
    ...base,
    'GET /api/files/v1/exports/markdown': (_p, request) => {
      query = new URL(request.url).search
      return new Response('zipbytes', {
        headers: { 'content-type': 'application/zip' },
      })
    },
  })
  const created = spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  const revoked = spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
  const clicked: string[] = []
  const anchor = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
    function (this: HTMLAnchorElement) {
      clicked.push(this.download)
    },
  )
  try {
    await downloadMarkdownExport({ paths: ['a.md', 'b/c.md'] }, 'notes.zip')
    expect(new URLSearchParams(query).getAll('paths')).toEqual([
      'a.md',
      'b/c.md',
    ])
    expect(clicked).toEqual(['notes.zip'])
    await downloadMarkdownExport({ all: true })
    expect(new URLSearchParams(query).get('scope')).toBe('all')
  } finally {
    created.mockRestore()
    revoked.mockRestore()
    anchor.mockRestore()
    restore()
  }
})

test('a note in a folder exports under its Files path, not its title at the top (NP-IO-03)', async () => {
  const restore = installFakeTheorem({
    ...base,
    'GET /api/files/v1/vault': () => ({
      schema: 'theorem-files/1',
      vaultId: 'v1',
      name: 'Theorem',
      trusted: true,
    }),
    'GET /api/files/v1/entries': () => ({
      schema: 'theorem-files/1',
      entries: [
        {
          entryId: 'doc:d1',
          path: 'Projects/Plan.md',
          kind: 'file',
          size: '3',
          mtimeMs: '0',
          backing: 'document',
          readOnly: false,
          placed: true,
          document: {
            documentId: 'd1',
            documentKind: 'authored',
            origin: { kind: 'user_authored' },
          },
        },
      ],
    }),
  })
  try {
    expect(await noteFilesPath('d1', 'Plan')).toBe('Projects/Plan.md')
    // A note the tree does not list yet exports under its title.
    expect(await noteFilesPath('d2', 'Fresh')).toBe('Fresh.md')
  } finally {
    restore()
  }
})

test('Delete forever asks first, then removes the note for good', async () => {
  calls.length = 0
  const restore = installFakeTheorem({
    ...base,
    'DELETE /api/documents/v2/documents/:id': (p, request) => {
      calls.push(
        `delete ${decodeURIComponent(p.id ?? '')} ${new URL(request.url).searchParams.get('permanent')}`,
      )
      return {}
    },
  })
  try {
    await render(
      wrap(<DeleteForeverButton documentId="doc:1" title="Groceries" />),
    )
    await click(buttons('Delete forever')[0])
    expect(document.body.textContent).toContain(
      '"Groceries" will be removed for good',
    )
    expect(calls).toEqual([])
    await click(buttons('Delete forever').at(-1))
    await settle()
    expect(calls).toEqual(['delete doc:1 true'])
    expect(document.body.textContent).not.toContain('will be removed for good')
  } finally {
    restore()
  }
})

test('Empty Trash names the count and posts only after confirming', async () => {
  calls.length = 0
  const restore = installFakeTheorem({
    ...base,
    'POST /api/documents/v2/trash/emptying': () => {
      calls.push('empty')
      return {}
    },
  })
  try {
    await render(wrap(<EmptyTrashButton count={3} />))
    await click(buttons('Empty Trash')[0])
    expect(document.body.textContent).toContain('3 notes in the Trash')
    expect(calls).toEqual([])
    await click(buttons('Empty Trash').at(-1))
    await settle()
    expect(calls).toEqual(['empty'])
  } finally {
    restore()
  }
})

const listed = (documentId: string) => ({
  actors: [],
  collectionIds: [],
  createdPosition: 1,
  documentId,
  documentKind: 'authored',
  origin: { kind: 'user_authored' },
  projectionDigest: 'sha256:p',
  readOnly: false,
  retired: true,
  revision: { position: 1, contentDigest: 'sha256:r' },
  schema: 'theorem-document/2',
  title: 'Groceries',
  updatedPosition: 1,
})
const stillThere = () => ({
  summary: listed('doc:1'),
  canonical: { placement: 'inline', bytesBase64: '', size: 0, digest: '' },
  markdownProjection: '# Groceries',
})
const full = (detail: string, status: number) => () =>
  Response.json({ code: 'projection_mismatch', detail }, { status })

const removals = [
  {
    name: 'Empty Trash',
    route: 'POST /api/documents/v2/trash/emptying',
    button: <EmptyTrashButton count={3} />,
    press: 'Empty Trash',
    partial: 'Some notes may already be gone.',
  },
  {
    name: 'Delete forever',
    route: 'DELETE /api/documents/v2/documents/:id',
    button: <DeleteForeverButton documentId="doc:1" title="Groceries" />,
    press: 'Delete forever',
    partial: 'The note may already be gone.',
  },
]

for (const { name, route, button, press, partial } of removals)
  test.each([429, 500])(
    `a ${name} refused for want of room (%i) refreshes the library and says why`,
    async (status) => {
      const client = new QueryClient()
      const invalidate = spyOn(client, 'invalidateQueries')
      const restore = installFakeTheorem({
        ...base,
        // The note a refused Delete forever left where it was.
        'GET /api/documents/v2/documents/:id': stillThere,
        [route]: full(
          'tenant memory quota exceeded: projected 10 > quota 9',
          status,
        ),
      })
      try {
        await render(
          <QueryClientProvider client={client}>{button}</QueryClientProvider>,
        )
        await click(buttons(press)[0])
        await click(buttons(press).at(-1))
        await settle()
        expect(document.querySelector('[role=alert]')?.textContent).toStartWith(
          `${partial} Theorem has reached its storage limit`,
        )
        expect(invalidate).toHaveBeenCalledWith({ queryKey: noteLibraryKey })
      } finally {
        restore()
      }
    },
  )

const unreadable = full('cannot rehydrate doc:1: resident 10 >= quota 9', 500)

// What a read of the note and a listing of the Trash answer after the refusal.
test.each([
  {
    name: 'is missing when read',
    read: () => Response.json({ title: 'Not found' }, { status: 404 }),
    trash: [listed('doc:1')],
    gone: true,
  },
  {
    name: 'cannot be read and is not in the Trash',
    read: unreadable,
    trash: [listed('doc:2')],
    gone: true,
  },
  {
    name: 'cannot be read and is still in the Trash',
    read: unreadable,
    trash: [listed('doc:1')],
    gone: false,
  },
  {
    name: 'fails to read for another reason and is not listed',
    read: () => Response.json({ title: 'Unavailable' }, { status: 503 }),
    trash: [listed('doc:2')],
    gone: false,
  },
])(
  'after a refused Delete forever, a note that $name is treated accordingly',
  async ({ read, trash, gone }) => {
    let deleted = 0
    const restore = installFakeTheorem({
      ...base,
      'DELETE /api/documents/v2/documents/:id': full(
        'tenant memory quota exceeded: projected 10 > quota 9',
        429,
      ),
      'GET /api/documents/v2/documents/:id': read,
      'GET /api/documents/v2/documents': () => ({ documents: trash }),
    })
    try {
      await render(
        wrap(
          <DeleteForeverButton
            documentId="doc:1"
            title="Groceries"
            onDeleted={() => deleted++}
          />,
        ),
      )
      await click(buttons('Delete forever')[0])
      await click(buttons('Delete forever').at(-1))
      await settle()
      expect(deleted).toBe(gone ? 1 : 0)
      expect(Boolean(document.querySelector('[role=alertdialog]'))).toBe(!gone)
      expect(Boolean(document.querySelector('[role=alert]'))).toBe(!gone)
    } finally {
      restore()
    }
  },
)

test.each([
  { left: 0, offered: false },
  { left: 2, offered: true },
  { left: undefined, offered: true },
])(
  'a refused Empty Trash with $left notes listed offers it again: $offered',
  async ({ left, offered }) => {
    let refused = false
    const restore = installFakeTheorem({
      ...base,
      'POST /api/documents/v2/trash/emptying': () => {
        refused = true
        return full(
          'tenant memory quota exceeded: projected 10 > quota 9',
          429,
        )()
      },
    })
    const client = new QueryClient()
    const trash = (count: number | undefined) => (
      <QueryClientProvider client={client}>
        <EmptyTrashButton count={count} />
      </QueryClientProvider>
    )
    try {
      const view = await render(trash(3))
      await click(buttons('Empty Trash')[0])
      await click(buttons('Empty Trash').at(-1))
      await settle()
      expect(refused).toBe(true)
      await view.rerender(trash(left))
      const dialog = document.querySelector('[role=alertdialog]')!
      const inside = [...dialog.querySelectorAll('button')].map(
        (button) => button.textContent,
      )
      expect(inside).toEqual(offered ? ['Cancel', 'Empty Trash'] : ['Close'])
      expect(dialog.textContent).toContain(
        offered ? 'Notes still in the Trash' : 'Nothing is left in the Trash.',
      )
      // No "try again" beside a dialog that says there is nothing left.
      const alert = dialog.querySelector('[role=alert]')!.textContent
      expect(alert.includes('try again')).toBe(offered)
      expect(dialog.querySelector('[aria-live=polite]')?.textContent).toContain(
        offered ? 'Notes still in the Trash' : 'Nothing is left in the Trash.',
      )
    } finally {
      restore()
    }
  },
)

test('applying an import refreshes the library and the notes index, so imported notes appear without a reload (NP-IO-01, NP-IO-02)', async () => {
  const client = new QueryClient()
  const invalidated: string[] = []
  const invalidate = spyOn(client, 'invalidateQueries').mockImplementation(
    (filters?: { queryKey?: readonly unknown[] }) => {
      invalidated.push(String(filters?.queryKey?.join('/')))
      return Promise.resolve()
    },
  )
  const restore = installFakeTheorem({
    ...base,
    'POST /api/files/v1/imports/foreign/plans': () => ({
      plan_id: 'plan-1',
      summary: {
        notes: 1,
        folders: 0,
        attachments: 0,
        canvases: 0,
        bases: 0,
        properties: 0,
        unresolved_links: 0,
      },
    }),
    'POST /api/files/v1/imports/foreign/:id/applications': () => ({
      importId: 'imp-1',
      tag: 'import-1',
    }),
  })
  try {
    await render(
      <QueryClientProvider client={client}>
        <ImportDialog open onOpenChange={() => {}} />
      </QueryClientProvider>,
    )
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    Object.defineProperty(input, 'files', {
      value: [new File(['zip'], 'v.zip', { type: 'application/zip' })],
    })
    await act(async () =>
      input.dispatchEvent(new Event('change', { bubbles: true })),
    )
    await settle()
    await click(buttons('Import')[0])
    await settle()
    expect(invalidated).toContain('theorem/notes/library')
    expect(invalidated).toContain('theorem/notes-index')
  } finally {
    invalidate.mockRestore()
    restore()
  }
})
