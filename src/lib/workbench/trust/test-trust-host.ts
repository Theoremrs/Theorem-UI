// SOURCING: none — a test double for the folder-trust route, behind the real environment owner and ../environment/test-host's stub SDK client.
import {
  FakeLive,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import { createFolderTrust } from './folder-trust'
import type { FolderEntry } from './folder-trust'

export interface TrustWireEntry {
  path: string
  trust: FolderEntry['trust']
  reason?: string
  blocks_folder?: boolean
}

export interface TrustRecord {
  path: string
  trust: FolderEntry['trust']
  can_decide: boolean
  asked: TrustWireEntry[]
}

export interface TrustCall {
  method: string
  url: string
  headers: Headers
  body?: { path: string; trusted: boolean }
}

export type Reply = Response | Promise<Response> | undefined

export const problem = (status: number, code?: string, detail?: unknown) =>
  Response.json(
    { ...(code ? { code } : {}), ...(detail ? { detail } : {}) },
    { status },
  )

/** A response that waits until the test lets it go. */
export function held() {
  let release!: (response: Response) => void
  const response = new Promise<Response>((resolve) => (release = resolve))
  return { response, release }
}

/** The host's record of one opened folder, answered as the route answers. */
export function trustHost(
  initial: Partial<TrustRecord> = {},
  workspaceId = 'w1',
) {
  const record: TrustRecord = {
    path: '/home/ada/projects/demo',
    trust: 'unasked',
    can_decide: true,
    asked: [],
    ...initial,
  }
  const calls: TrustCall[] = []
  /** Return a response to answer in the record's place. */
  let override: (call: TrustCall) => Reply = () => undefined
  const body = () => ({ ...record, decided_at_ms: null })

  async function fetch(input: RequestInfo | URL, init?: RequestInit) {
    const call: TrustCall = {
      method: init?.method ?? 'GET',
      url: String(input),
      headers: new Headers(init?.headers),
      ...(typeof init?.body === 'string'
        ? { body: JSON.parse(init.body) as TrustCall['body'] }
        : {}),
    }
    calls.push(call)
    const instead = override(call)
    if (instead) return instead
    if (!call.url.endsWith('/checkout/trust')) return Response.json({})
    if (call.body) {
      const { path, trusted } = call.body
      const trust = trusted ? 'trusted' : 'restricted'
      if (path === record.path) record.trust = trust
      else if (record.asked.some((entry) => entry.path === path))
        // The host lists only what is still not trusted.
        record.asked = record.asked.flatMap((entry) =>
          entry.path !== path ? [entry] : trusted ? [] : [{ ...entry, trust }],
        )
      else return problem(409, 'folder_changed', { path: record.path })
      return Response.json({ ...body(), language_server: null })
    }
    return Response.json(body())
  }

  const host = stubHost([op('workspace.files.list')])
  const live = new FakeLive()
  const { environment, fetches } = testEnvironment(host, live, {
    workspaceId,
    fetch,
  })
  const trust = createFolderTrust(environment)

  return {
    record,
    calls,
    host,
    environment,
    trust,
    /** The fetch the SDK's recovering client was built over. */
    sdkFetch: () => fetches[1]!,
    on(next: typeof override) {
      override = next
    },
    posts: () => calls.filter((call) => call.method === 'POST'),
    reads: () =>
      calls.filter(
        (call) => call.method === 'GET' && call.url.endsWith('/checkout/trust'),
      ),
    dispose() {
      trust.dispose()
      environment.dispose()
    },
  }
}
