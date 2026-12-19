// SOURCING: none — bun:test over ./workspace-runtime's acquireWorkspaceRuntime with the session's bootstrap and the environment connection replaced by delegates (mock.module, passing through to the real exports once these tests are done, since bun test shares one process across files) and the environment test host (./environment/test-host) standing in for the network
import { afterAll, describe, expect, mock, test } from 'bun:test'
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
const fake: typeof real = {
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
  connectEnvironment: (
    ...args: Parameters<typeof real.connectEnvironment>
  ) => use.connectEnvironment(...args),
  connectTerminalHost: (
    ...args: Parameters<typeof real.connectTerminalHost>
  ) => use.connectTerminalHost(...args),
}))

const { acquireWorkspaceRuntime } = await import('./workspace-runtime')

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
