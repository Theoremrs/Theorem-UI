import { afterEach, expect, spyOn, test } from 'bun:test'
import { toastManager } from '@/components/coss/toast'
import * as client from './client'
import {
  accessTurnOptions,
  readAccessPolicy,
  resolveEffectiveAccess,
  saveProjectAccess,
  revokeFullAccess,
  useAccessDefaults,
  useAccessOverrides,
  useProjectAccess,
} from './access'

afterEach(() => {
  useAccessDefaults.setState({
    defaults: {},
    onServer: undefined,
    saved: undefined,
  })
  useProjectAccess.setState({ byProject: {} })
  useAccessOverrides.setState({ byThread: {}, unsaved: {} })
})

test('readAccessPolicy parses valid overrides and ignores invalid values', () => {
  expect(
    readAccessPolicy({ webMode: 'research', permissionMode: 'ask' }),
  ).toEqual({
    webMode: 'research',
    permissionMode: 'ask',
  })
  expect(readAccessPolicy({})).toEqual({})
  expect(readAccessPolicy({ webMode: 'bogus' })).toBeUndefined()
  expect(readAccessPolicy('off')).toBeUndefined()
})

test('resolveEffectiveAccess applies thread > project > preference > default precedence', () => {
  expect(resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' })).toEqual({
    webMode: 'auto',
    webModeSource: 'default',
    permissionMode: 'auto',
    permissionModeSource: 'default',
  })

  useAccessDefaults.getState().change({
    webMode: 'off',
    permissionMode: 'ask',
  })
  expect(resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' })).toEqual({
    webMode: 'off',
    webModeSource: 'preference',
    permissionMode: 'ask',
    permissionModeSource: 'preference',
  })

  useProjectAccess.getState().take('p1', {
    webMode: 'research',
    permissionMode: 'full_access',
  })
  expect(resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' })).toEqual({
    webMode: 'research',
    webModeSource: 'project',
    permissionMode: 'full_access',
    permissionModeSource: 'project',
  })

  useAccessOverrides.getState().change('t1', { webMode: 'auto' })
  expect(resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' })).toEqual({
    webMode: 'auto',
    webModeSource: 'conversation',
    permissionMode: 'full_access',
    permissionModeSource: 'project',
  })
})

test('accessTurnOptions includes webMode, permissionMode, and backward-compatible webResearch only for research', () => {
  expect(accessTurnOptions('t1', 'p1')).toEqual({
    webMode: 'auto',
    permissionMode: 'auto',
  })

  useAccessOverrides.getState().change('t1', {
    webMode: 'research',
    permissionMode: 'ask',
  })
  expect(accessTurnOptions('t1', 'p1')).toEqual({
    webMode: 'research',
    permissionMode: 'ask',
    webResearch: true,
  })

  useAccessOverrides.getState().change('t1', { webMode: 'off' })
  expect(accessTurnOptions('t1', 'p1')).toEqual({
    webMode: 'off',
    permissionMode: 'ask',
  })
})

test('draft override adopts onto durable thread id and resets cleanly', () => {
  useAccessOverrides.getState().change('local-1', {
    webMode: 'off',
    permissionMode: 'full_access',
  })
  // Until it is sent it is that draft's alone.
  expect(accessTurnOptions('thread-9')).toEqual({
    webMode: 'auto',
    permissionMode: 'auto',
  })
  useAccessOverrides.getState().adopt('thread-9', 'local-1')
  expect(useAccessOverrides.getState().byThread['local-1']).toBeUndefined()
  expect(useAccessOverrides.getState().byThread['thread-9']).toEqual({
    webMode: 'off',
    permissionMode: 'full_access',
  })
  expect(useAccessOverrides.getState().unsaved['thread-9']).toBe(true)

  useAccessOverrides.getState().markSaved('thread-9', {
    webMode: 'off',
    permissionMode: 'full_access',
  })
  expect(useAccessOverrides.getState().unsaved['thread-9']).toBeUndefined()

  useAccessOverrides.getState().reset('thread-9')
  expect(useAccessOverrides.getState().byThread['thread-9']).toBeUndefined()
  expect(useAccessOverrides.getState().unsaved['thread-9']).toBe(true)
})

test('revokeFullAccess reverts the active scope holding full_access back to auto', () => {
  // 1. Conversation override
  useAccessOverrides.getState().change('t1', { permissionMode: 'full_access' })
  expect(
    resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' }).permissionMode,
  ).toBe('full_access')
  revokeFullAccess('t1', 'p1')
  expect(
    resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' }).permissionMode,
  ).toBe('auto')

  // 2. Project override
  useAccessOverrides.setState({ byThread: {}, unsaved: {} })
  useProjectAccess.getState().take('p1', { permissionMode: 'full_access' })
  expect(
    resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' }),
  ).toMatchObject({
    permissionMode: 'full_access',
    permissionModeSource: 'project',
  })
  revokeFullAccess('t1', 'p1')
  expect(
    resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' }).permissionMode,
  ).toBe('auto')

  // 3. Account default
  useProjectAccess.setState({ byProject: {} })
  useAccessDefaults.getState().change({ permissionMode: 'full_access' })
  expect(
    resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' }),
  ).toMatchObject({
    permissionMode: 'full_access',
    permissionModeSource: 'preference',
  })
  revokeFullAccess('t1', 'p1')
  expect(
    resolveEffectiveAccess({ threadKey: 't1', projectId: 'p1' }).permissionMode,
  ).toBe('auto')
})

test('revokeFullAccess on a durable thread is saved without waiting for a send', async () => {
  const patches: Array<{ url: string; body: Record<string, unknown> }> = []
  const happyDOM = (
    window as unknown as { happyDOM?: { setURL: (url: string) => void } }
  ).happyDOM
  const previousHref = window.location.href
  happyDOM?.setURL('http://localhost/')
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const req = new Request(input, init)
    const url = new URL(req.url)
    if (url.pathname.endsWith('/bootstrap')) {
      return Response.json({
        csrfToken: 'csrf-test',
        tenantId: 't',
        principalId: 'person',
      })
    }
    if (url.pathname.includes('/threads/thread-durable')) {
      if (req.method === 'GET') {
        return Response.json({
          thread: {
            threadId: 'thread-durable',
            projectId: 'p1',
            revision: 3,
            status: 'regular',
          },
          messages: [],
        })
      }
      if (req.method === 'PATCH') {
        patches.push({
          url: url.pathname,
          body: (await req.json()) as Record<string, unknown>,
        })
        return Response.json({
          record: {
            threadId: 'thread-durable',
            projectId: 'p1',
            revision: 4,
            status: 'regular',
          },
        })
      }
    }
    return Response.json({})
  }) as typeof fetch)

  try {
    useAccessOverrides.getState().change('thread-durable', {
      webMode: 'research',
      permissionMode: 'full_access',
    })
    revokeFullAccess('thread-durable', 'p1')
    expect(
      resolveEffectiveAccess({ threadKey: 'thread-durable', projectId: 'p1' }),
    ).toMatchObject({ webMode: 'research', permissionMode: 'auto' })

    // Revocation on durable thread persists immediately via PATCH /api/chat/v1/threads/:threadId.
    const deadline = Date.now() + 500
    while (patches.length === 0 && Date.now() < deadline) {
      await Bun.sleep(10)
    }
    expect(patches).toHaveLength(1)
    expect(patches[0]).toEqual({
      url: '/api/chat/v1/threads/thread-durable',
      body: { access: { webMode: 'research' } },
    })
    expect(
      useAccessOverrides.getState().unsaved['thread-durable'],
    ).toBeUndefined()
  } finally {
    fetchSpy.mockRestore()
    if (previousHref) happyDOM?.setURL(previousHref)
  }
})

test('a project default Theorem refuses is put back, and said', async () => {
  const update = spyOn(client, 'mutateProject').mockRejectedValue(
    new Error('offline'),
  )
  const toast = spyOn(toastManager, 'add')
  try {
    useProjectAccess.getState().take('p1', { permissionMode: 'ask' })
    const saving = saveProjectAccess('p1', { permissionMode: 'full_access' })
    expect(useProjectAccess.getState().byProject.p1?.permissionMode).toBe(
      'full_access',
    )
    await saving
    expect(useProjectAccess.getState().byProject.p1?.permissionMode).toBe('ask')
    expect(toast).toHaveBeenCalledTimes(1)
  } finally {
    update.mockRestore()
    toast.mockRestore()
  }
})
