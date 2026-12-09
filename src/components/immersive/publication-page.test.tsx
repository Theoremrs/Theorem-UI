// SOURCING: bun:test; react-dom/server for what the server render sends before
// any script, and test/blocks/render (react-dom/client under act) for what the
// page does once it runs. Theorem is faked at the global fetch the server's
// credential-free forwarder (src/server/publish-proxy) calls.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from 'bun:test'
import { renderToString } from 'react-dom/server'
import { loadPublication } from '@/lib/immersive/public-load'
import type { PublicationLoad } from '@/lib/immersive/public-load'
import { HOST_NAME_META, HOST_SLUG_META } from '@/lib/immersive/host-route'
import { PUBLIC_HOSTS_ENV } from '@/server/public-hosts'
import type { PublicProjection } from '@/lib/theorem/immersive-publication'
import { publicationHead } from '@/routes/p.$slug'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { PublicationPage } from './publication-page'

const REVISION = `sha256:${'b'.repeat(64)}`
const NEWER = `sha256:${'c'.repeat(64)}`

const FALLBACK = [
  '# What this is',
  '',
  'A paragraph with <script>alert(1)</script> & an <img src=x onerror=alert(2)> in it.',
  '',
  '- one',
  '- two',
].join('\n')

const projection = (revision = REVISION): PublicProjection => ({
  schema: 'theorem.immersive-publication/1',
  slug: 'reference',
  revision,
  title: 'A neutral <reference>',
  description: 'Two beats, one "graph".',
  runtime: {
    artifactRuntime: 'theorem.artifact-runtime/1',
    surfaces: 'theorem.immersive-surfaces/1',
  },
  grants: { surfaces: ['thread', 'artifact-inspect'] },
  initialScene: null,
  fallback: { text: FALLBACK },
  entry: { guided: false },
  artifact: {
    contentDigest: `sha256:${'a'.repeat(64)}`,
    // sha256 of the source below, as Theorem records it.
    sourceDigest:
      'sha256:fa6746f825ab14d41abb4df2cbb6b8077199dae27059bf9d74d4b8181b320a84',
    source: '<p>app</p>',
  },
})

const realFetch = globalThis.fetch
const savedUrl = process.env.THEOREM_API_URL
afterAll(() => {
  globalThis.fetch = realFetch
  if (savedUrl === undefined) delete process.env.THEOREM_API_URL
  else process.env.THEOREM_API_URL = savedUrl
})

describe('the server render', () => {
  let seen: Array<Request> = []
  beforeAll(() => {
    process.env.THEOREM_API_URL = 'https://authority.test'
    globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
      const request = new Request(input, init)
      seen.push(request)
      const path = new URL(request.url).pathname
      if (path === '/api/publish/v1/public/immersive/reference')
        return Response.json(
          { ...projection(), documentId: 'doc_private' },
          { headers: { 'set-cookie': 'x=1' } },
        )
      if (
        path ===
        `/api/publish/v1/public/immersive/reference/revisions/${encodeURIComponent(REVISION)}`
      )
        return Response.json(projection())
      return Response.json(
        { code: 'publish_revision_not_found' },
        { status: 404 },
      )
    }) as typeof fetch
  })
  afterEach(() => {
    seen = []
  })

  test('the loader reads the public projection signed out, at Theorem itself', async () => {
    const load = await loadPublication({
      slug: 'reference',
      host: 'theorem.example.test',
    })
    expect(load.state).toBe('ready')
    expect(load.byHost).toBe(false)
    expect(load.requested).toBeUndefined()
    expect(seen).toHaveLength(1)
    expect(seen[0]!.url).toBe(
      'https://authority.test/api/publish/v1/public/immersive/reference',
    )
    expect(seen[0]!.headers.get('cookie')).toBeNull()
    expect(seen[0]!.headers.get('authorization')).toBeNull()
    if (load.state === 'ready')
      expect(JSON.stringify(load.projection)).not.toContain('doc_private')
  })

  test('?revision= reads that revision; an unknown one is missing, never the active one', async () => {
    const pinned = await loadPublication({
      slug: 'reference',
      revision: REVISION,
      host: 'theorem.example.test',
    })
    expect(pinned).toMatchObject({ state: 'ready', requested: REVISION })
    const gone = await loadPublication({
      slug: 'reference',
      revision: NEWER,
      host: 'theorem.example.test',
    })
    expect(gone).toEqual({
      state: 'missing',
      slug: 'reference',
      byHost: false,
      requested: NEWER,
    })
    expect(seen.map((request) => new URL(request.url).pathname)).toEqual([
      `/api/publish/v1/public/immersive/reference/revisions/${encodeURIComponent(REVISION)}`,
      `/api/publish/v1/public/immersive/reference/revisions/${encodeURIComponent(NEWER)}`,
    ])
  })

  test('a slug that could not be one is missing without asking Theorem', async () => {
    const load = await loadPublication({
      slug: 'Not_A_Slug',
      host: 'theorem.example.test',
    })
    expect(load.state).toBe('missing')
    expect(seen).toHaveLength(0)
  })

  test('the HTML holds the title, description and escaped fallback text, with no script and no frame', async () => {
    const load = await loadPublication({
      slug: 'reference',
      host: 'theorem.example.test',
    })
    const html = renderToString(
      <PublicationPage
        load={load}
        onPin={() => {}}
        onOpenRevision={() => {}}
        currentHref="/p/reference"
      />,
    )
    expect(html).toContain('A neutral &lt;reference&gt;')
    expect(html).toContain('Two beats, one &quot;graph&quot;.')
    expect(html).toContain('What this is</h2>')
    expect(html).toContain(
      '&lt;script&gt;alert(1)&lt;/script&gt; &amp; an &lt;img src=x onerror=alert(2)&gt;',
    )
    expect(html).toContain('<li>one</li><li>two</li>')
    expect(html).toContain('href="#publication-text"')
    expect(html).toContain(`Version <!-- -->${REVISION}`)
    expect(html).not.toMatch(/<script|<iframe|<img/i)
  })

  test('the head names the publication; host routing adds only its slug', async () => {
    const load = await loadPublication({
      slug: 'reference',
      host: 'theorem.example.test',
    })
    const head = publicationHead(load)
    expect(head.meta).toEqual([
      { title: 'A neutral <reference>' },
      { name: 'description', content: 'Two beats, one "graph".' },
      { property: 'og:title', content: 'A neutral <reference>' },
      { property: 'og:description', content: 'Two beats, one "graph".' },
    ])
    const savedHosts = process.env[PUBLIC_HOSTS_ENV]
    process.env[PUBLIC_HOSTS_ENV] = '{"read.example.test":"reference"}'
    try {
      const byHost = await loadPublication({
        slug: 'reference',
        host: 'read.example.test',
      })
      expect(byHost.byHost).toBe(true)
      expect(publicationHead(byHost).meta).toContainEqual({
        name: HOST_SLUG_META,
        content: 'reference',
      })
      expect(publicationHead(byHost).meta).toContainEqual({
        name: HOST_NAME_META,
        content: 'read.example.test',
      })
      // Theorem's own host reaching the route (by any spelling of the path)
      // never renders a host decision, so its root is never the publication.
      const elsewhere = await loadPublication({
        slug: 'reference',
        host: 'theorem.example.test',
      })
      expect(elsewhere.byHost).toBe(false)
      expect(JSON.stringify(publicationHead(elsewhere).meta)).not.toContain(
        'theorem:immersive-host',
      )
    } finally {
      if (savedHosts === undefined) delete process.env[PUBLIC_HOSTS_ENV]
      else process.env[PUBLIC_HOSTS_ENV] = savedHosts
    }
    expect(
      publicationHead({ state: 'missing', slug: 'x', byHost: false }).meta,
    ).toContainEqual({
      name: 'robots',
      content: 'noindex',
    })
  })

  test('missing and failed reads say so honestly', () => {
    const missing = renderToString(
      <PublicationPage
        load={{ state: 'missing', slug: 'reference', byHost: false }}
        onPin={() => {}}
        onOpenRevision={() => {}}
        currentHref="/p/reference"
      />,
    )
    expect(missing).toContain('Nothing is published here')
    const gone = renderToString(
      <PublicationPage
        load={{
          state: 'missing',
          slug: 'reference',
          byHost: false,
          requested: NEWER,
        }}
        onPin={() => {}}
        onOpenRevision={() => {}}
        currentHref="/p/reference"
      />,
    )
    expect(gone).toContain('This version is not available')
    expect(gone).toContain('href="/p/reference"')
    const failed = renderToString(
      <PublicationPage
        load={{
          state: 'failed',
          slug: 'reference',
          byHost: false,
          reason: 'Theorem answered 503.',
        }}
        onPin={() => {}}
        onOpenRevision={() => {}}
        currentHref="/p/reference"
      />,
    )
    expect(failed).toContain('This publication could not be loaded')
    expect(failed).toContain('Theorem answered 503.')
  })
})

describe('a visitor stays on the revision they loaded', () => {
  const realWindowFetch = window.fetch
  const page = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM
  beforeAll(() => page.setURL('http://localhost:3000/p/reference'))
  afterEach(async () => {
    await cleanup()
    window.fetch = realWindowFetch
  })
  afterAll(() => page.setURL('about:blank'))

  /** A runtime this page lacks keeps the sandboxed stage out of happy-dom; the rest is the same page. */
  const textOnly = (revision = REVISION): PublicProjection => ({
    ...projection(revision),
    runtime: {
      ...projection(revision).runtime,
      surfaces: 'theorem.immersive-surfaces/9',
    },
  })

  const activeIs = (revision: string) => {
    const asked: Array<{ url: string; credentials?: RequestCredentials }> = []
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.push({ url: String(input), credentials: init?.credentials })
      return Response.json(textOnly(revision))
    }) as typeof window.fetch
    return asked
  }

  test('the address is pinned to the loaded revision, in place', async () => {
    activeIs(REVISION)
    const pins: Array<string> = []
    const load: PublicationLoad = {
      state: 'ready',
      projection: textOnly(),
      slug: 'reference',
      byHost: false,
    }
    const { rerender } = await render(
      <PublicationPage
        load={load}
        onPin={(revision) => pins.push(revision)}
        onOpenRevision={() => {}}
        currentHref="/p/reference"
      />,
    )
    expect(pins).toEqual([REVISION])
    await rerender(
      <PublicationPage
        load={{ ...load, requested: REVISION }}
        onPin={(revision) => pins.push(revision)}
        onOpenRevision={() => {}}
        currentHref="/p/reference"
      />,
    )
    expect(pins).toEqual([REVISION])
  })

  test('a newer active revision is offered, never swapped in', async () => {
    const asked = activeIs(NEWER)
    const opened: Array<string> = []
    const { container } = await render(
      <PublicationPage
        load={{
          state: 'ready',
          projection: textOnly(),
          slug: 'reference',
          byHost: false,
          requested: REVISION,
        }}
        onPin={() => {}}
        onOpenRevision={(revision) => opened.push(revision)}
        currentHref="/p/reference"
      />,
    )
    const offer = await waitFor(() =>
      container.querySelector('[role="status"]'),
    )
    expect(offer.textContent).toContain('A new version is available.')
    expect(container.textContent).toContain(`Version ${REVISION}`)
    expect(container.textContent).not.toContain(`Version ${NEWER}`)
    expect(opened).toEqual([])
    expect(asked[0]!.url).toBe(
      'http://localhost:3000/api/publish/v1/public/immersive/reference',
    )
    expect(asked[0]!.credentials).toBe('omit')

    await click(buttonNamed(container, 'Open the new version')!)
    expect(opened).toEqual([NEWER])
  })

  test('staying is a choice the page keeps', async () => {
    activeIs(NEWER)
    const { container } = await render(
      <PublicationPage
        load={{
          state: 'ready',
          projection: textOnly(),
          slug: 'reference',
          byHost: false,
          requested: REVISION,
        }}
        onPin={() => {}}
        onOpenRevision={() => {}}
        currentHref="/p/reference"
      />,
    )
    await waitFor(() => buttonNamed(container, 'Stay on this version'))
    await click(buttonNamed(container, 'Stay on this version')!)
    expect(container.querySelector('[role="status"]')).toBeNull()
    expect(container.textContent).toContain('only its text is shown')
  })
})
