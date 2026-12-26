// SOURCING: @tanstack/react-router memory history and @tanstack/react-query, mounted as in belief-discovery.test.tsx (extracted so each memory test file shares it); the fetch stub wraps window.fetch as the other component tests do
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { act } from 'react'
import type { ReactNode } from 'react'
import { render } from '../../../test/blocks/render'
import type { BeliefAssessmentView } from '@/lib/theorem/memory'

export interface StubbedRequest {
  readonly method: string
  readonly url: URL
  readonly headers: Headers
  readonly keepalive: boolean
  readonly body: Record<string, unknown> | undefined
}

type Reply = Response | object | undefined

/**
 * Replaces window.fetch. `reply` answers each request (an object becomes a 200
 * JSON body); a request it returns nothing for is answered `{}`. Returns the
 * list of requests seen, in order.
 */
export function stubTheorem(
  reply: (request: StubbedRequest) => Reply | Promise<Reply>,
): StubbedRequest[] {
  const seen: StubbedRequest[] = []
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname === '/api/chat/v1/bootstrap') {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        csrfToken: 'csrf-1',
        tenantId: 't1',
        principalId: 'p1',
      })
    }
    const raw =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request
          ? await input.clone().text()
          : undefined
    const request: StubbedRequest = {
      method: init?.method ?? (input instanceof Request ? input.method : 'GET'),
      url,
      headers: new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      ),
      keepalive: init?.keepalive === true,
      body: raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined,
    }
    seen.push(request)
    const answer = await reply(request)
    if (answer instanceof Response) return answer
    return Response.json(answer ?? {})
  }) as typeof fetch
  return seen
}

export const problem = (status: number, title: string, code?: string) =>
  Response.json({ title, ...(code ? { code } : {}) }, { status })

export async function mountWithRouter(node: () => ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const root = createRootRoute({ component: () => <>{node()}</> })
  const indexRoute = createRoute({
    getParentRoute: () => root,
    path: '/index',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

export const sampleAssessment = (
  over: Partial<BeliefAssessmentView> = {},
): BeliefAssessmentView => ({
  issueKey: 'issue:commitment:materials:due',
  revision: 7,
  assessmentId: 'assess:2',
  claimId: 'claim:friday',
  holder: 'theorem',
  subjectId: 'commitment:materials',
  predicate: 'due',
  value: 'Friday, Dec 4',
  displayValue: 'Friday, Dec 4',
  scope: 'workshop',
  branch: 'main',
  epistemicBadge: 'you_told_me',
  dates: {
    occurredAt: '2026-11-27',
    firstProposedAt: '2026-11-25',
    acceptedAt: '2026-11-27',
    firstEverAcceptedAt: '2026-11-26',
    validFrom: '2026-11-23',
    validTo: null,
    lastChangedAt: '2026-11-27T14:00:00Z',
    reconstructedAt: '2026-12-24T10:00:00Z',
    usedAt: '2026-11-26T16:00:00Z',
  },
  calibration: null,
  strength: {
    level: 'strong',
    independentSources: 2,
    counterexamples: 0,
    summary: 'Direct statement E2 supersedes note E1.',
  },
  crmFieldRef: {
    recordId: 'commitment:materials',
    objectType: 'Commitment',
    field: 'due',
    revision: 2,
    stale: false,
  },
  justifications: [
    {
      id: 'just:e2',
      ruleId: 'direct_statement.v1',
      status: 'active',
      premises: [
        {
          evidenceId: 'E2',
          originFamily: 'fam:e2',
          sourceRef: 'chat:nov27',
          quote: 'I promised Noor the workshop materials list for Friday, Dec 4.',
          speaker: 'Avery',
          occurredAt: '2026-11-27',
        },
      ],
    },
  ],
  contradictions: [
    {
      evidenceId: 'E1',
      kind: 'contradicts',
      summary: 'Earlier note E1 said Wednesday, Dec 2.',
    },
  ],
  uses: [
    {
      useId: 'use:draft-1',
      targetKind: 'draft',
      targetId: 'draft:noor-1',
      usedAt: '2026-11-26T16:00:00Z',
      revisionUsed: 1,
      stale: true,
      summary: 'Unsent draft to Noor used Wednesday (revision 1).',
    },
  ],
  ...over,
})

/** Types into a controlled input the way a person does. */
export const enter = (input: Element, text: string) =>
  act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!
    set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

export const byLabel = (root: ParentNode, label: string) =>
  root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)
