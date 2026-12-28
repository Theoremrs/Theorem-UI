import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { PublicShare } from './public-share'
import { ShareDialog } from './share-dialog'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(cleanup)

const click = (element: Element) => act(() => (element as HTMLElement).click())
const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === label || b.getAttribute('aria-label') === label,
  )

test('a share lists the note it references, and trimming it changes the same share without it', async () => {
  const posts: unknown[] = []
  const revoked: string[] = []
  const patches: Array<{ id: string; body: { include?: string[] } }> = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c' }),
    'POST /api/publish/v1/shares': async (_p, request) => {
      const body = (await request.json()) as { include: string[] }
      posts.push(body)
      const id = `share-${posts.length}`
      return { share_id: id, url: `/s/${id}/doc%3AA`, objects: [] }
    },
    'PATCH /api/publish/v1/shares/:id': async (p, request) => {
      patches.push({
        id: p.id!,
        body: (await request.json()) as { include?: string[] },
      })
      return { share_id: p.id, url: `/s/${p.id}/doc%3AA`, objects: [] }
    },
    'GET /api/publish/v1/shares/:id/references': () => ({
      references: [{ entry_id: 'doc:B', title: 'Note B' }],
    }),
    'DELETE /api/publish/v1/shares/:id': (p) => {
      revoked.push(p.id!)
      return undefined
    },
  })
  try {
    await render(
      <ShareDialog
        objects={[{ entryId: 'doc:A', title: 'Note A' }]}
        open
        onOpenChange={() => {}}
      />,
    )
    await click(button('Create link')!)
    const reference = await waitFor(() =>
      [...document.body.querySelectorAll('li')].find((li) =>
        li.textContent.includes('Note B'),
      ),
    )
    expect(reference).toBeTruthy()
    // Included by default, so the link covers B: the share is changed, not made again.
    await waitFor(() => patches.at(-1)?.body.include?.includes('doc:B'))
    const box = reference.querySelector('[role="checkbox"]')!
    await click(box)
    await waitFor(() => patches.at(-1)?.body.include?.length === 0)
    expect(posts).toHaveLength(1)
    expect(revoked).toEqual([])
    expect(new Set(patches.map((p) => p.id))).toEqual(new Set(['share-1']))
    const link = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Share link"]',
    )!
    expect(link.value).toContain('/s/share-1/')
    await click(button('Revoke')!)
    await waitFor(() => button('Create link'))
  } finally {
    restore()
  }
})

const wire = {
  title: 'Note A',
  html: '<p>See <a href="doc:B">Note B</a> and <a href="doc:C">Note C</a>.</p>',
  markdown: 'See [[B]] and [[C]]',
  links: [
    { href: 'doc:B', published: true },
    { href: 'doc:C', published: false },
  ],
  navigation: [],
}

test('the public share page links a shared note and shows an unshared one as plain text', async () => {
  const opened: string[] = []
  const restore = installFakeTheorem({
    'GET /api/publish/v1/public/shares/:share/:entry': () => wire,
  })
  try {
    const { container } = await render(
      <PublicShare
        shareId="s1"
        entryId="doc:A"
        onOpen={(a) => opened.push(a)}
      />,
    )
    // The page is shown in a sandboxed frame.
    const frame = await waitFor(() =>
      container.querySelector<HTMLIFrameElement>('article iframe'),
    )
    const body = await waitFor(
      () => frame.contentDocument?.querySelector('a') && frame.contentDocument,
    )
    const links = [...body.querySelectorAll('a')]
    expect(links.map((a) => a.textContent)).toEqual(['Note B'])
    expect(body.body.textContent).toContain('Note C')
    await click(links[0]!)
    expect(opened).toEqual(['/s/s1/doc%3AB'])
  } finally {
    restore()
  }
})

test('ShareDialog spells out and wraps hidden characters in title and reference titles', async () => {
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c' }),
    'POST /api/publish/v1/shares': () => ({
      share_id: 'share-tricky',
      url: '/s/share-tricky/doc%3AA',
      objects: [],
    }),
    'PATCH /api/publish/v1/shares/:id': (p) => ({
      share_id: p.id,
      url: `/s/${p.id}/doc%3AA`,
      objects: [],
    }),
    'GET /api/publish/v1/shares/:id/references': () => ({
      references: [{ entry_id: 'doc:B', title: 'Linked\u200BRef\u202E' }],
    }),
  })
  try {
    await render(
      <ShareDialog
        objects={[{ entryId: 'doc:A', title: 'Main\u202ENote' }]}
        open
        onOpenChange={() => {}}
      />,
    )
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(dialog.getAttribute('aria-label')).toBe('Share Main⟨U+202E⟩Note')
    const heading = dialog.querySelector('h2')!
    expect(heading.textContent).toBe('Main⟨U+202E⟩Note')
    expect(heading.className).not.toContain('truncate')
    expect(heading.className).toContain('break-words')

    await click(button('Create link')!)
    const refSpan = await waitFor(() =>
      [...dialog.querySelectorAll('li span')].find((s) =>
        s.textContent.includes('Linked⟨U+200B⟩Ref⟨U+202E⟩'),
      ),
    )
    expect(refSpan.className).not.toContain('truncate')
    expect(refSpan.className).toContain('break-words')
  } finally {
    restore()
  }
})
