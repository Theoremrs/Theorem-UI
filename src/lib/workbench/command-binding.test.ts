import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { useShell } from '@/components/shell/shell-state'
import { useActivityView } from './activity/arrangement'
import { registerActivitySource } from './activity/sources'
import {
  commandWorkModeLabel,
  readHostCommandBinding,
  readToolCommandBinding,
  resolveCommandWorkMode,
  useWorkspaceOrigin,
  workIdentityKey,
} from './command-binding'

beforeEach(() => {
  useShell.setState({
    projectId: 'proj-1',
    workbench: undefined,
    lastCompanion: 'bottom',
  })
  useActivityView.setState({
    open: false,
    expanded: false,
  })
  useWorkspaceOrigin.setState({
    originatingWork: null,
    returnContext: null,
    preferredExpansion: 'full',
    revealStatus: 'idle',
  })
})

afterEach(() => {
  useWorkspaceOrigin.setState({
    originatingWork: null,
    returnContext: null,
    preferredExpansion: 'full',
    revealStatus: 'idle',
  })
})

describe('canonical command work bindings', () => {
  test('never fabricates identity from command text when no canonical call id exists', () => {
    expect(
      readToolCommandBinding({
        args: { command: 'bun test' },
        result: { stdout: 'ok' },
        command: 'bun test',
        stdout: 'ok',
        stderr: '',
        state: 'done',
      }),
    ).toBeUndefined()

    expect(
      readHostCommandBinding(
        { terminal: { command: 'ls' } },
        { command: 'ls', stdout: '', stderr: '', state: 'done' },
      ),
    ).toBeUndefined()
  })

  test('distinguishes interactive terminal, live non-PTY command, completed command, agent session, and observation', () => {
    expect(
      resolveCommandWorkMode({
        state: 'running',
        terminalSessionId: 'ws-1/term-9',
      }),
    ).toBe('interactive-terminal')
    expect(resolveCommandWorkMode({ state: 'running' })).toBe('live-command')
    expect(resolveCommandWorkMode({ state: 'done' })).toBe('completed-command')
    expect(
      resolveCommandWorkMode({ state: 'done', agentSessionId: 'side-4' }),
    ).toBe('agent-session')
    expect(
      resolveCommandWorkMode({
        state: 'running',
        terminalSessionId: 'ws-1/term-9',
        observationOnly: true,
      }),
    ).toBe('observation')
  })

  test('extracts canonical workspace/session/run/thread bindings from tool and host calls', () => {
    const toolBinding = readToolCommandBinding({
      toolCallId: 'call_42',
      args: { command: 'cargo test', workspaceId: 'ws-alpha' },
      result: { sessionId: 'sh-7', stdout: 'running' },
      command: 'cargo test',
      stdout: 'running',
      stderr: '',
      state: 'running',
      runId: 'run_9',
      threadId: 'thread_3',
      projectId: 'proj-1',
    })
    expect(toolBinding).toMatchObject({
      commandCallId: 'call_42',
      runId: 'run_9',
      threadId: 'thread_3',
      projectId: 'proj-1',
      workspaceId: 'ws-alpha',
      terminalSessionId: 'ws-alpha/sh-7',
      mode: 'interactive-terminal',
    })
    expect(workIdentityKey(toolBinding!)).toBe('terminal:ws-alpha/sh-7')

    const hostBinding = readHostCommandBinding(
      {
        partId: 'part_88',
        runId: 'run_host',
        terminal: { command: 'bun test src/tiles', exitCode: 0 },
      },
      {
        command: 'bun test src/tiles',
        stdout: '14 pass',
        stderr: '',
        exitCode: 0,
        state: 'done',
        projectId: 'proj-1',
      },
    )
    expect(hostBinding).toMatchObject({
      commandCallId: 'part_88',
      runId: 'run_host',
      mode: 'completed-command',
      exitCode: 0,
    })
    expect(workIdentityKey(hostBinding!)).toBe('command:part_88')
    expect(commandWorkModeLabel(hostBinding!)).toBe('Completed · exit 0')
  })
})

describe('inline-to-workspace expansion continuity', () => {
  test('opens directly into the immersive full workspace and reveals the exact terminal session', async () => {
    const revealed: string[] = []
    const unregister = registerActivitySource('proj-1', {
      revealTerminal: async (resource) => {
        revealed.push(resource)
        return true
      },
    })
    try {
      useActivityView.setState({ open: true, expanded: false })
      const binding = readToolCommandBinding({
        toolCallId: 'call_live',
        args: { command: 'bun test src/tiles', workspaceId: 'ws-1' },
        result: { sessionId: 'sh-1' },
        command: 'bun test src/tiles',
        stdout: 'running...',
        stderr: '',
        state: 'running',
        projectId: 'proj-1',
      })!

      await useWorkspaceOrigin.getState().openFromInline(binding, {
        origin: null,
      })

      expect(useShell.getState().workbench).toBe('full')
      expect(useActivityView.getState().open).toBe(false)
      expect(revealed).toEqual(['ws-1/sh-1'])
      expect(useWorkspaceOrigin.getState().originatingWork?.commandCallId).toBe(
        'call_live',
      )
      expect(useWorkspaceOrigin.getState().revealStatus).toBe('revealed')
      expect(useWorkspaceOrigin.getState().lastOwnerReceipt).toMatchObject({
        target: 'ws-1/sh-1',
        owner: 'terminal',
        outcome: 'revealed',
      })

      // Live updates sync onto the active originating work without changing identity.
      useWorkspaceOrigin.getState().syncOriginatingWork({
        ...binding,
        stdout: '14 pass',
        state: 'done',
        exitCode: 0,
        mode: 'completed-command',
      })
      expect(useWorkspaceOrigin.getState().originatingWork?.stdout).toBe(
        '14 pass',
      )

      // Returning restores the prior workbench placement without stopping work.
      useWorkspaceOrigin.getState().returnToConversation()
      expect(useShell.getState().workbench).toBe('closed')
      expect(useWorkspaceOrigin.getState().originatingWork).toBeNull()
    } finally {
      unregister()
    }
  })

  test('waits for lazily mounted ActivitySource before revealing and records owner receipt', async () => {
    const revealed: string[] = []
    const binding = readToolCommandBinding({
      toolCallId: 'call_lazy',
      args: { command: 'bun test src/tiles', workspaceId: 'ws-1' },
      result: { sessionId: 'sh-lazy' },
      command: 'bun test src/tiles',
      stdout: 'running...',
      stderr: '',
      state: 'running',
      projectId: 'proj-1',
    })!

    // Expand BEFORE the workbench has mounted and registered its ActivitySource.
    await useWorkspaceOrigin.getState().openFromInline(binding, {
      origin: null,
    })

    expect(useShell.getState().workbench).toBe('full')
    expect(useWorkspaceOrigin.getState().revealStatus).toBe('waiting_for_host')
    expect(revealed).toEqual([])

    // Now the Workbench mounts and registers its real ActivitySource.
    const unregister = registerActivitySource('proj-1', {
      revealTerminal: async (resource) => {
        revealed.push(resource)
        return true
      },
    })
    try {
      await Promise.resolve()
      await Promise.resolve()
      expect(revealed).toEqual(['ws-1/sh-lazy'])
      expect(useWorkspaceOrigin.getState().revealStatus).toBe('revealed')
      expect(useWorkspaceOrigin.getState().lastOwnerReceipt).toMatchObject({
        target: 'ws-1/sh-lazy',
        owner: 'terminal',
        outcome: 'revealed',
      })
    } finally {
      unregister()
    }
  })

  test('cancels deferred host subscription if user returns to conversation before host mounts', async () => {
    const revealed: string[] = []
    const binding = readToolCommandBinding({
      toolCallId: 'call_cancel',
      args: { command: 'bun test', workspaceId: 'ws-1' },
      result: { sessionId: 'sh-cancel' },
      command: 'bun test',
      stdout: '',
      stderr: '',
      state: 'running',
      projectId: 'proj-1',
    })!

    await useWorkspaceOrigin.getState().openFromInline(binding, {
      origin: null,
    })
    expect(useWorkspaceOrigin.getState().revealStatus).toBe('waiting_for_host')

    useWorkspaceOrigin.getState().returnToConversation()
    expect(useWorkspaceOrigin.getState().revealStatus).toBe('idle')

    const unregister = registerActivitySource('proj-1', {
      revealTerminal: async (resource) => {
        revealed.push(resource)
        return true
      },
    })
    try {
      await Promise.resolve()
      expect(revealed).toEqual([])
    } finally {
      unregister()
    }
  })

  test('dispatches built-in workbench actions and opens optional drawer check on a second agent', () => {
    const actions: string[] = []
    const unregister = registerActivitySource('proj-1', {
      act: (action) => {
        actions.push(action)
        return JSON.stringify({ outcome: 'accepted' })
      },
    })
    try {
      expect(
        useWorkspaceOrigin.getState().invokeWorkbenchAction('side-chat.choose'),
      ).toBe(true)
      expect(actions).toEqual(['side-chat.choose'])

      useShell.setState({ workbench: 'full' })
      useWorkspaceOrigin.getState().openDrawerCheck('sideChat:reviewer')
      expect(useShell.getState().workbench).toBe('closed')
      expect(useActivityView.getState().open).toBe(true)
      expect(useActivityView.getState().selected).toBe('sideChat:reviewer')
    } finally {
      unregister()
    }
  })

  test('respects an explicitly saved drawer preference when expanding', async () => {
    useWorkspaceOrigin.getState().setPreferredExpansion('drawer')
    useShell.setState({ lastCompanion: 'side' })
    const binding = readToolCommandBinding({
      toolCallId: 'call_2',
      args: { command: 'cargo build' },
      result: { exitCode: 101, stderr: 'error' },
      command: 'cargo build',
      stdout: '',
      stderr: 'error',
      exitCode: 101,
      state: 'failed',
      projectId: 'proj-1',
    })!

    await useWorkspaceOrigin.getState().openFromInline(binding, {
      origin: null,
    })
    expect(useShell.getState().workbench).toBe('side')
  })
})
