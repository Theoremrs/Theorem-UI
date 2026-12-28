// SOURCING: none — the routes a media graph uses, answered by the existing installFakeTheorem.
// Every answer here is a TYPED FIXTURE in the shape of the engine's contracts.md: the engine
// does not serve C1, C2 or C5 yet, so these tests show what the UI does with that shape, not
// that Theorem produces it.
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'

export type Call = { method: string; path: string; body: any; headers: Headers }

export const ASSET = `asset:sha256:${'ab'.repeat(32)}`

/** A 1x1 PNG: real bytes, so an <img> gets a real blob. */
export const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (char) => char.charCodeAt(0),
)

export const png = () =>
  new Response(PNG.slice(), { headers: { 'content-type': 'image/png' } })

/** A durable event log that has settled, as the follow stream sends it. */
export function settledStream(
  events: Array<Record<string, unknown>>,
  // The engine's own status words (contracts.md C8.1): a run that succeeds is `finished`.
  settlement: Record<string, unknown> = { status: 'finished' },
) {
  const frames = [...events, { settlement }]
    .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
    .join('')
  return new Response(frames, {
    headers: { 'content-type': 'text/event-stream' },
  })
}

export function problem(status: number, code: string, detail: string) {
  return new Response(JSON.stringify({ code, detail, title: detail }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  })
}

/** A tool's answer in the envelope callTool reads. */
export const toolAnswer = (result: unknown) => ({
  ok: true,
  result: { ok: true, result },
})

export type ToolHandlers = Record<
  string,
  (args: any) => unknown | Promise<unknown>
>

/**
 * Installs the fake and records every call. `tools` answers programmable_graph actions by
 * name; `routes` are any other routes. Anything unlisted is a 404.
 */
export function installMediaFake({
  tools = {},
  routes = {},
}: {
  tools?: ToolHandlers
  routes?: FakeRoutes
}) {
  const calls: Array<Call> = []
  const read = async (request: Request) => {
    const type = request.headers.get('content-type') ?? ''
    if (request.method === 'GET') return undefined
    return type.includes('json') ? request.json() : request.arrayBuffer()
  }
  const record = async (request: Request) => {
    const body = await read(request.clone())
    const url = new URL(request.url)
    calls.push({
      method: request.method,
      path: url.pathname,
      body,
      headers: request.headers,
    })
    return body
  }
  const logged: FakeRoutes = Object.fromEntries(
    Object.entries(routes).map(([key, answer]) => [
      key,
      async (params: Record<string, string>, request: Request) => {
        await record(request)
        return answer(params, request)
      },
    ]),
  )
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: 't',
      csrfToken: 'csrf-fixture',
      principalId: 'p',
      projects: { items: [] },
    }),
    'POST /api/environment/v1/tools/:name/call': async (params, request) => {
      const body = await record(request)
      // programmable_graph names its work by action; other tools by their own name.
      const asked = (body.action as string | undefined) ?? params.name!
      const handler = tools[asked]
      if (!handler)
        return problem(404, 'unknown_action', `no fixture for ${asked}`)
      // A handler may refuse as the server does, with a whole response.
      const answer = await handler(body)
      return answer instanceof Response ? answer : toolAnswer(answer)
    },
    ...logged,
  })
  return {
    calls,
    restore() {
      restore()
      // The client keeps the bootstrapped session until a page is left. One test
      // process runs every file, so the fixture's session must not reach the next.
      window.dispatchEvent(new Event('pagehide'))
    },
    /** The tool actions asked for, in order. */
    actions: () =>
      calls.flatMap((call) =>
        call.path.endsWith('/call') ? [call.body.action as string] : [],
      ),
    at: (method: string, path: string) =>
      calls.filter((call) => call.method === method && call.path === path),
  }
}
