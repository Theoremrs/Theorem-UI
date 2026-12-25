import { afterEach, expect, spyOn, test } from 'bun:test'
import {
  ACCESS_DRAFT,
  accessTurnOptions,
  readAccessPolicy,
  resolveEffectiveAccess,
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
  useAccessOverrides.getState().change(ACCESS_DRAFT, {
    webMode: 'off',
    permissionMode: 'full_access',
  })
  useAccessOverrides.getState().adopt('thread-9')
  expect(useAccessOverrides.getState().byThread[ACCESS_DRAFT]).toBeUndefined()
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

test('revokeFullAccess on a durable thread clears ACCESS_DRAFT fallback and persists immediately', async () => {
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
    // Full access was set on the draft composer before durable threadKey existed;
    // durable thread has no explicit entry in byThread yet.
    useAccessOverrides.getState().change(ACCESS_DRAFT, {
      webMode: 'research',
      permissionMode: 'full_access',
    })
    expect(
      resolveEffectiveAccess({ threadKey: 'thread-durable', projectId: 'p1' }),
    ).toMatchObject({
      webMode: 'research',
      permissionMode: 'full_access',
      permissionModeSource: 'conversation',
    })

    revokeFullAccess('thread-durable', 'p1')

    // Effective permission mode must immediately drop back to auto (not stuck via ACCESS_DRAFT fallback).
    expect(
      resolveEffectiveAccess({ threadKey: 'thread-durable', projectId: 'p1' })
        .permissionMode,
    ).toBe('auto')
    expect(
      useAccessOverrides.getState().byThread[ACCESS_DRAFT]?.permissionMode,
    ).toBeUndefined()
    // Preserves non-permission draft fields like webMode.
    expect(useAccessOverrides.getState().byThread[ACCESS_DRAFT]?.webMode).toBe(
      'research',
    )

    // Revocation on durable thread persists immediately via PATCH /api/chat/v1/threads/:threadId.
    const deadline = Date.now() + 500
    while (patches.length === 0 && Date.now() < deadline) {
      await Bun.sleep(10)
    }
    expect(patches).toHaveLength(1)
    expect(patches[0]).toEqual({
      url: '/api/chat/v1/threads/thread-durable',
      body: { access: {} },
    })
    expect(
      useAccessOverrides.getState().unsaved['thread-durable'],
    ).toBeUndefined()
  } finally {
    fetchSpy.mockRestore()
    if (previousHref) happyDOM?.setURL(previousHref)
  }
})
