// SOURCING: none — bun:test over ./workspace-runtime's acquireWorkspaceRuntime with the session's bootstrap and the environment connection replaced by delegates (mock.module, passing through to the real exports once these tests are done, since bun test shares one process across files) and the environment test host (./environment/test-host) standing in for the network
import { installFakeTheorem } from '@/stories/fake-theorem'
import { waitFor } from '../../../test/blocks/render'
import { afterAll, describe, expect, mock, spyOn, test } from 'bun:test'
import type { Theorem } from '@theoremharness/sdk'
import * as realClient from '@/lib/theorem/client'
import * as realConnect from './environment/connect'
import type { TerminalHost } from './terminal'
import { FakeLive, stubHost, testEnvironment } from './environment/test-host'

/** Who the session says is signed in; the tests change it to switch accounts. */
let signedIn = { tenantId: 'tenant', principalId: 'ada' }

const real = {
  bootstrap: realClient.bootstrap,
  connectEnvironment: realConnect.connectEnvironment,
  connectTerminalHost: realConnect.connectTerminalHost,
}
const fake = {
  bootstrap: async () =>
    ({ ...signedIn, csrfToken: 'token' }) as unknown as Theorem.Bootstrap,
  connectEnvironment: (projectId: string) =>
    testEnvironment(stubHost([]), new FakeLive(), {
      workspaceId: `workspace-of-${projectId}`,
    }).environment as unknown as ReturnType<typeof real.connectEnvironment>,
  connectTerminalHost: () => ({
    host: {} as TerminalHost,
    stop: () => {},
  }),
}
const use: typeof real = { ...fake }

mock.module('@/lib/theorem/client', () => ({
  ...realClient,
  bootstrap: (force?: boolean) => use.bootstrap(force),
}))
mock.module('./environment/connect', () => ({
  ...realConnect,
  connectEnvironment: (projectId: string) => use.connectEnvironment(projectId),
  connectTerminalHost: (
    environment: Parameters<typeof real.connectTerminalHost>[0],
  ) => use.connectTerminalHost(environment),
}))

const { acquireWorkspaceRuntime, resetWorkspaceRuntimes } =
  await import('./workspace-runtime')

const leases: { release: () => void }[] = []
const acquire = async (projectId: string, forceBootstrap = false) => {
  const lease = await acquireWorkspaceRuntime(projectId, { forceBootstrap })
  leases.push(lease)
  return lease
}

afterAll(() => {
  for (const lease of leases) lease.release()
  Object.assign(use, real)
})

describe('TR-I04-03: one shared runtime per account and verified workspace', () => {
  test('two panels of one account and one project hold the same runtime: one key, the same owners, one continuity', async () => {
    const [editor, terminal] = await Promise.all([
      acquire('project-a'),
      acquire('project-a'),
    ])
    expect(editor.key).toBe('tenant:ada\0project-a')
    expect(terminal.key).toBe(editor.key)
    expect(terminal.workspaceId).toBe('workspace-of-project-a')
    expect(terminal.environment).toBe(editor.environment)
    expect(terminal.documents).toBe(editor.documents)
    expect(terminal.drafts).toBe(editor.drafts)
    expect(terminal.files).toBe(editor.files)
    expect(terminal.scm).toBe(editor.scm)
    expect(terminal.terminalHost).toBe(editor.terminalHost)
    // A view's placement state written through one lease is read through the other.
    editor.setPanelContinuity('editor', { filePath: 'src/main.rs' })
    expect(terminal.getPanelContinuity('editor')?.filePath).toBe('src/main.rs')
  })

  test('two projects of one account never alias: their own key, workspace, owners and continuity', async () => {
    const a = await acquire('project-a')
    const b = await acquire('project-b')
    expect(b.key).toBe('tenant:ada\0project-b')
    expect(b.key).not.toBe(a.key)
    expect(b.workspaceId).not.toBe(a.workspaceId)
    expect(b.environment).not.toBe(a.environment)
    expect(b.documents).not.toBe(a.documents)
    expect(b.drafts).not.toBe(a.drafts)
    a.setPanelContinuity('terminal', { terminalSessionId: 'pty-a' })
    expect(b.getPanelContinuity('terminal')).toBeUndefined()
  })

  test('one project under two accounts never aliases either', async () => {
    const ada = await acquire('project-c')
    signedIn = { tenantId: 'tenant', principalId: 'grace' }
    try {
      const grace = await acquire('project-c', true)
      expect(grace.key).toBe('tenant:grace\0project-c')
      expect(grace.documents).not.toBe(ada.documents)
      expect(grace.drafts).not.toBe(ada.drafts)
      ada.setPanelContinuity('editor', { filePath: 'secret.txt' })
      expect(grace.getPanelContinuity('editor')).toBeUndefined()
    } finally {
      signedIn = { tenantId: 'tenant', principalId: 'ada' }
    }
  })
})

test.each([1, 2])(
  'one focus retires %i runtime(s) even when a check is superseded',
  async (count) => {
    const page = (
      window as unknown as { happyDOM: { setURL: (url: string) => void } }
    ).happyDOM
    resetWorkspaceRuntimes()
    const previous = window.location.href
    page.setURL('https://theorem.test/')
    let principalId = 'alice'
    let reloads = 0
    let requests = 0
    realClient.startSessionPage(() => {
      reloads++
    })
    use.bootstrap = real.bootstrap
    const restore = installFakeTheorem({
      'GET /api/chat/v1/bootstrap': () => {
        requests++
        return { tenantId: 'tenant', principalId, csrfToken: 'csrf' }
      },
    })
    try {
      const runtimes = await Promise.all(
        Array.from({ length: count }, (_, i) => acquire(`focus-${count}-${i}`)),
      )
      const retired = runtimes.map((runtime) => {
        const notify = mock(() => {})
        runtime.onAccountRetired(notify)
        const change = mock(() => {})
        runtime.watch.onChange(change)
        return {
          runtime,
          notify,
          change,
          retire: spyOn(runtime.store, 'retire'),
          dispose: spyOn(runtime.documents, 'dispose'),
        }
      })
      principalId = 'bob'
      const before = requests
      window.dispatchEvent(new Event('focus'))
      await waitFor(() => reloads === 1)
      await waitFor(() => runtimes.every((runtime) => runtime.retired))
      expect(requests).toBe(before + count)
      window.dispatchEvent(new Event('focus'))
      await expect(real.bootstrap(true)).rejects.toThrow('Reload this page')
      expect(reloads).toBe(1)
      expect(requests).toBe(before + count)
      for (const { runtime, notify, change, retire, dispose } of retired) {
        expect(runtime.watch.current).toBeUndefined()
        expect(change).toHaveBeenCalledTimes(1)
        expect(notify).toHaveBeenCalledTimes(1)
        expect(retire).toHaveBeenCalledWith('account_changed')
        expect(dispose).toHaveBeenCalled()
      }
    } finally {
      resetWorkspaceRuntimes()
      use.bootstrap = fake.bootstrap
      restore()
      page.setURL(previous)
    }
  },
)

for (const count of [2, 3]) {
  for (const latest of ['alice', 'bob', 'unavailable']) {
    test.each([true, false])(
      `${count} watches follow ${latest} after Bob (old first %s)`,
      async (oldFirst) => {
        resetWorkspaceRuntimes()
        const page = (
          window as unknown as { happyDOM: { setURL: (url: string) => void } }
        ).happyDOM
        const previous = window.location.href
        page.setURL('https://theorem.test/')
        let reloads = 0
        realClient.startSessionPage(() => {
          reloads++
        })
        use.bootstrap = real.bootstrap
        const gates = Array.from({ length: count }, () =>
          Promise.withResolvers<Response>(),
        )
        let requests = 0
        let checking = false
        const result = (principalId: string) => ({
          tenantId: 'tenant',
          principalId,
          csrfToken: principalId,
        })
        const restore = installFakeTheorem({
          'GET /api/chat/v1/bootstrap': () =>
            checking ? gates[requests++]!.promise : result('alice'),
        })
        try {
          const runtimes = await Promise.all(
            gates.map((_, i) => acquire('race-' + i)),
          )
          checking = true
          window.dispatchEvent(new Event('focus'))
          const states = runtimes.map((runtime) => runtime.watch.refresh())
          await waitFor(() => requests === count)
          const order = gates.map((_, i) => i)
          for (const index of oldFirst ? order : order.reverse()) {
            const person = index === count - 1 ? latest : 'bob'
            gates[index]!.resolve(
              person === 'unavailable'
                ? new Response(null, { status: 503 })
                : Response.json(result(person)),
            )
            await new Promise((resolve) => setTimeout(resolve, 0))
            if (oldFirst && index < count - 1)
              expect(runtimes.every((runtime) => !runtime.retired)).toBe(true)
          }
          for (const answer of await Promise.all(states))
            expect(answer.state).toBe(
              latest === 'bob'
                ? 'signed_out'
                : latest === 'alice'
                  ? 'signed_in'
                  : 'unknown',
            )
          for (const runtime of runtimes) {
            expect(runtime.retired).toBe(latest === 'bob')
            expect(runtime.watch.current).toBe(
              latest === 'bob' ? undefined : 'tenant:alice',
            )
          }
          expect(reloads).toBe(latest === 'bob' ? 1 : 0)
          expect(requests).toBe(count)
        } finally {
          resetWorkspaceRuntimes()
          use.bootstrap = fake.bootstrap
          restore()
          page.setURL(previous)
        }
      },
    )
  }
}
