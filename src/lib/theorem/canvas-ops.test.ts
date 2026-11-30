// SOURCING: bun:test over stories/fake-theorem, with a small stand-in for the canvas authority (theorem-canvas): a ledger of placement revisions and actors, a person's stale move reconciled over an agent's newer one, and a person's stale move over a person's refused
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import type { CanvasMutation } from './canvas-wire'
import {
  connectOp,
  disconnectOp,
  editFrameOp,
  labelEdgeOp,
  moveCardOp,
  moveFrameOp,
  placeCardOp,
  removeCardsOp,
  resizeFrameOp,
  restyleEdgeOp,
} from './canvas-ops'
import { loadSpace, settleSpace, spaceKey } from './spaces'
import type { Placement } from './spaces'
import type { Theorem } from './client'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

type Who = 'user' | 'agent'
type Entry = {
  placement: Placement
  rev: number
  actor: Who
}
type Edge = Theorem.SpaceConnection & { revision: number }

const card = (
  id: string,
  x: number,
): Extract<Placement, { target: 'object' }> => ({
  target: 'object',
  id,
  rect: { x, y: 0, w: 100, h: 80 },
  object: { kind: 'document', id: `doc:${id}` },
  authorship: { placed_by: { actor: 'user' }, arranged: true },
})

/** What the authority keeps, and how it answers. */
function authority(who: { current: Who }, getSpace: () => string) {
  let revision = 1
  let minted = 0
  const objects = new Map<string, Entry>()
  const edges = new Map<string, Edge>()
  const posted: CanvasMutation[] = []
  const lastRefusal = { current: 0 }
  const record = (): Theorem.SpaceRecord => ({
    schema: 'theorem.space/1',
    revision,
    space: {
      role: 'custom',
      format: 1,
      id: getSpace(),
      title: 'T',
      placements: [...objects.values()].map((e) => e.placement),
      connections: [...edges.values()].map(({ revision: _r, ...c }) => c),
    },
  })
  const view = (id: string) => {
    const e = objects.get(id)!
    return {
      id,
      type: 'document',
      content: { kind: 'document', id: `doc:${id}`, revision: 0 },
      placement_revision: e.rev,
      placement_actor:
        e.actor === 'user' ? { actor: 'user' } : { actor: 'agent', id: 'a' },
      rect: e.placement.rect,
    }
  }
  const apply = (m: CanvasMutation, by: Who) => {
    revision += 1
    if (m.op === 'create' && m.content.content === 'reference') {
      const id = `pl:${++minted}`
      objects.set(id, {
        placement: {
          ...card(id, m.rect.x),
          object: { kind: 'document', id: m.content.id },
        },
        rev: revision,
        actor: by,
      })
      return { object: view(id) }
    }
    if (m.op === 'move_resize') {
      const e = objects.get(m.id)
      if (!e) return new Response(null, { status: 404 })
      let reconciled: unknown
      if (m.base_placement_revision < e.rev) {
        if (by === 'user' && e.actor === 'agent')
          reconciled = { reconciled: 'person_over_agent' }
        else {
          lastRefusal.current += 1
          revision -= 1
          return new Response(JSON.stringify({ code: 'stale_placement' }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
          })
        }
      }
      e.placement = { ...e.placement, rect: m.rect }
      e.rev = revision
      e.actor = by
      return { object: view(m.id), reconciled }
    }
    if (m.op === 'delete') {
      objects.delete(m.id)
      return { object: null }
    }
    if (m.op === 'connect') {
      const id = `ed:${++minted}`
      edges.set(id, {
        id,
        from: m.from,
        to: m.to,
        from_side: m.from_side,
        to_side: m.to_side,
        from_end: m.from_end,
        to_end: m.to_end,
        color: m.color,
        label: m.label,
        revision,
      })
      return { edge: edges.get(id) }
    }
    if (m.op === 'label_edge' || m.op === 'restyle_edge') {
      const e = edges.get(m.id)!
      if (m.base_revision !== e.revision)
        return new Response(null, { status: 409 })
      Object.assign(e, m.op === 'label_edge' ? { label: m.label } : m, {
        revision,
      })
      return { edge: e }
    }
    if (m.op === 'disconnect') {
      edges.delete(m.id)
      return {}
    }
    return new Response(null, { status: 422 })
  }
  const routes: FakeRoutes = {
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/spaces/v1/:id': () => record(),
    'GET /api/spaces/v1/:id/canvas': () => ({
      contract: 'theorem.canvas.v1',
      space_id: getSpace(),
      revision,
      objects: [...objects.keys()].map(view),
      edges: [...edges.values()].map((e) => ({
        ...e,
        actor: { actor: 'user' },
      })),
    }),
    'POST /api/spaces/v1/:id/canvas': async (_, request) => {
      const { mutation } = (await request.json()) as {
        mutation: CanvasMutation
      }
      posted.push(mutation)
      const result = apply(mutation, who.current)
      return result instanceof Response ? result : { revision, ...result }
    },
  }
  return {
    routes,
    posted,
    objects,
    edges,
    /** A write by someone else, between the UI's read and its own write. */
    as: (by: Who, m: CanvasMutation) => {
      apply(m, by)
    },
    seed: (...ids: [string, number][]) =>
      ids.forEach(([id, x]) =>
        objects.set(id, { placement: card(id, x), rev: 1, actor: 'user' }),
      ),
  }
}

let restore = () => {}
const who: { current: Who } = { current: 'user' }
// A Space's sync is kept per id for the life of the page, so each test has its own.
let SP = ''
let seed: { kind: 'custom'; spaceId: string; title: string }
let queryClient: QueryClient
beforeEach(() => {
  SP = `space:t${crypto.randomUUID()}`
  seed = { kind: 'custom', spaceId: SP, title: 'T' }
  who.current = 'user'
  queryClient = new QueryClient()
})
afterEach(() => restore())

const rectOf = (a: ReturnType<typeof authority>, id: string) =>
  a.objects.get(id)!.placement.rect

test('a person moves one card while the agent moves another: both moves survive', async () => {
  const a = authority(who, () => SP)
  a.seed(['pl:a', 0], ['pl:b', 200])
  restore = installFakeTheorem(a.routes)
  const { editSpace } = await import('./spaces')
  await loadSpace(queryClient, seed)
  // The agent moves B after the page has read the board.
  a.as('agent', {
    op: 'move_resize',
    id: 'pl:b',
    base_placement_revision: 1,
    rect: { x: 500, y: 500, w: 100, h: 80 },
  })
  editSpace(
    queryClient,
    SP,
    moveCardOp('pl:a', { x: 40, y: 40, w: 100, h: 80 }),
  )
  await settleSpace(queryClient, SP)
  expect(rectOf(a, 'pl:a')).toMatchObject({ x: 40, y: 40 })
  expect(rectOf(a, 'pl:b')).toMatchObject({ x: 500, y: 500 })
  // The page shows both once settled.
  const shown = queryClient.getQueryData<Theorem.SpaceRecord>(spaceKey(SP))!
  expect(shown.space.placements?.map((p) => p.rect.x).sort()).toEqual([40, 500])
})

test("both move the same card: the person's move wins over the agent's newer one", async () => {
  const a = authority(who, () => SP)
  a.seed(['pl:a', 0])
  restore = installFakeTheorem(a.routes)
  const { editSpace } = await import('./spaces')
  await loadSpace(queryClient, seed)
  // The page reads the board for its first write, then the agent moves the card again.
  editSpace(
    queryClient,
    SP,
    moveCardOp('pl:a', { x: 10, y: 10, w: 100, h: 80 }),
  )
  await settleSpace(queryClient, SP)
  a.as('agent', {
    op: 'move_resize',
    id: 'pl:a',
    base_placement_revision: 2,
    rect: { x: 900, y: 900, w: 100, h: 80 },
  })
  // The page has not seen the agent's move: its base is the older revision.
  editSpace(
    queryClient,
    SP,
    moveCardOp('pl:a', { x: 20, y: 20, w: 100, h: 80 }),
  )
  await settleSpace(queryClient, SP)
  expect(rectOf(a, 'pl:a')).toMatchObject({ x: 20, y: 20 })
  expect(a.objects.get('pl:a')!.actor).toBe('user')
})

test("a stale move over another person's reads the board again and goes through", async () => {
  const a = authority(who, () => SP)
  a.seed(['pl:a', 0])
  restore = installFakeTheorem(a.routes)
  const { editSpace } = await import('./spaces')
  await loadSpace(queryClient, seed)
  editSpace(queryClient, SP, moveCardOp('pl:a', { x: 1, y: 1, w: 100, h: 80 }))
  await settleSpace(queryClient, SP)
  a.as('user', {
    op: 'move_resize',
    id: 'pl:a',
    base_placement_revision: 2,
    rect: { x: 7, y: 7, w: 100, h: 80 },
  })
  editSpace(
    queryClient,
    SP,
    moveCardOp('pl:a', { x: 30, y: 30, w: 100, h: 80 }),
  )
  await settleSpace(queryClient, SP)
  expect(rectOf(a, 'pl:a')).toMatchObject({ x: 30 })
  expect(a.posted.filter((m) => m.op === 'move_resize')).toHaveLength(3)
})

test('a new card, a labelled red arrow to it, a restyle and a disconnect go as one mutation each', async () => {
  const a = authority(who, () => SP)
  a.seed(['pl:a', 0])
  restore = installFakeTheorem(a.routes)
  const { editSpace } = await import('./spaces')
  await loadSpace(queryClient, seed)
  editSpace(queryClient, SP, placeCardOp(card('p:new', 300)))
  const joined = {
    id: 'c:1',
    from: 'pl:a',
    to: 'p:new',
    from_side: 'right',
    to_side: 'left',
    to_end: 'arrow',
    color: '1',
    label: 'because',
  } satisfies Theorem.SpaceConnection
  editSpace(queryClient, SP, connectOp(joined))
  await settleSpace(queryClient, SP)
  // The edge reaches the authority under the id the card was minted.
  expect(a.posted.map((m) => m.op)).toEqual(['create', 'connect'])
  const [edge] = [...a.edges.values()]
  expect(edge).toMatchObject({
    from: 'pl:a',
    to: 'pl:1',
    color: '1',
    label: 'because',
    to_end: 'arrow',
  })
  // Reloaded, it is still there with its card.
  const fresh = new QueryClient()
  const reloaded = await fresh.fetchQuery({
    queryKey: ['reload'],
    queryFn: async () =>
      (
        await fetch(
          `${window.location.origin}/api/spaces/v1/${encodeURIComponent(SP)}`,
        )
      ).json() as Promise<Theorem.SpaceRecord>,
  })
  expect(reloaded.space.connections?.[0]).toMatchObject({
    color: '1',
    label: 'because',
  })
  const shown = queryClient.getQueryData<Theorem.SpaceRecord>(spaceKey(SP))!
  expect(shown.space.placements?.map((p) => p.id)).toContain('pl:1')
  expect(shown.space.connections?.[0]?.to).toBe('pl:1')

  const saved = shown.space.connections![0]!
  editSpace(queryClient, SP, labelEdgeOp(saved, 'so'))
  editSpace(
    queryClient,
    SP,
    restyleEdgeOp({ ...saved, label: 'so', color: '5' }),
  )
  await settleSpace(queryClient, SP)
  expect([...a.edges.values()][0]).toMatchObject({ label: 'so', color: '5' })
  editSpace(queryClient, SP, disconnectOp(new Set([saved.id])))
  editSpace(queryClient, SP, removeCardsOp(new Set(['pl:1'])))
  await settleSpace(queryClient, SP)
  expect(a.edges.size).toBe(0)
  expect([...a.objects.keys()]).toEqual(['pl:a'])
})

test('a frame move is one mutation on the frame', async () => {
  const a = authority(who, () => SP)
  a.seed(['g:1', 0])
  restore = installFakeTheorem(a.routes)
  const { editSpace } = await import('./spaces')
  await loadSpace(queryClient, seed)
  editSpace(queryClient, SP, moveFrameOp('g:1', { x: 50, y: 0, w: 100, h: 80 }))
  await settleSpace(queryClient, SP)
  expect(a.posted).toEqual([
    {
      op: 'move_resize',
      id: 'g:1',
      base_placement_revision: 1,
      rect: { x: 50, y: 0, w: 100, h: 80 },
    },
  ])
})

test('NP-CANVAS-04: dragging a frame carries its cards with it; resizing it leaves them where they are', () => {
  const inside = { ...card('in', 20), group: 'g:1' }
  const outside = card('out', 500)
  const space: Theorem.Space = {
    role: 'custom',
    format: 1,
    id: SP,
    title: 'T',
    groups: [{ id: 'g:1', rect: { x: 0, y: 0, w: 300, h: 200 } }],
    placements: [inside, outside],
  }
  const moved = moveFrameOp('g:1', { x: 100, y: 50, w: 300, h: 200 }).edit(
    space,
  )
  expect(moved.groups?.[0]?.rect).toEqual({ x: 100, y: 50, w: 300, h: 200 })
  expect(moved.placements?.map((p) => [p.id, p.rect.x, p.rect.y])).toEqual([
    ['in', 120, 50],
    ['out', 500, 0],
  ])
  const resized = resizeFrameOp('g:1', { x: 0, y: 0, w: 600, h: 400 }).edit(
    space,
  )
  expect(resized.placements).toEqual(space.placements)
})

test("NP-CANVAS-04: a frame's edit carries its whole look, since the authority clears what an edit leaves out", () => {
  const [send] = editFrameOp({
    id: 'g:1',
    rect: { x: 0, y: 0, w: 300, h: 200 },
    label: 'Sources',
    color: '4',
    background: 'Attachments/board.png',
    background_style: 'ratio',
  }).sends!
  const ledger = {
    id: (id: string) => id,
    placement: () => 1,
    content: () => 3,
    edge: () => 1,
  }
  expect(send!(ledger)).toEqual({
    op: 'edit_content',
    id: 'g:1',
    base_content_revision: 3,
    edit: {
      edit: 'group',
      label: 'Sources',
      color: '4',
      background: 'Attachments/board.png',
      background_style: 'ratio',
    },
  })
})
