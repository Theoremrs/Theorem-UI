// SOURCING: bun:test + React happy-dom over CommandTerminal and OriginatingWorkStrip. Verifies PRES-01..03, PRES-06, PRES-10: inline disclosure remains distinct from workspace expansion, single activation opens workspace with canonical identity, text selection never navigates, and return restores focus.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../test/workspace'
import { CommandTerminal } from '@/components/terminal/command-terminal'
import {
  readToolCommandBinding,
  workIdentityKey,
} from '@/lib/workbench/command-binding'
import {
  OriginatingWorkStrip,
  RetainedCommandView,
} from './originating-work-bar'

afterEach(() => {
  cleanup()
})

describe('inline terminal preservation and direct expansion (PRES-01..03, PRES-06)', () => {
  const binding = readToolCommandBinding({
    toolCallId: 'call_tiles_1',
    args: { command: 'bun test src/tiles', workspaceId: 'ws-tiles' },
    result: { sessionId: 'sh-1', stdout: '14 pass' },
    command: 'bun test src/tiles',
    stdout: '14 pass',
    stderr: '',
    state: 'running',
    runId: 'run_tiles_1',
    threadId: 'thread_tiles_1',
    projectId: 'project-theorem',
  })!

  test('renders integrated Open workspace affordance distinct from output disclosure and copy', async () => {
    const opened: Array<string | undefined> = []
    const { container } = await render(
      <CommandTerminal
        command={binding.command}
        state={binding.state}
        stdout={binding.stdout}
        stderr={binding.stderr}
        exitCode={binding.exitCode}
        binding={binding}
        onOpenWorkspace={(b) => opened.push(b ? workIdentityKey(b) : undefined)}
      />,
    )

    const root = container.querySelector<HTMLElement>(
      '[data-slot="command-terminal"]',
    )!
    expect(root.dataset.commandCallId).toBe('call_tiles_1')
    expect(root.dataset.workIdentity).toBe('terminal:ws-tiles/sh-1')

    // Output disclosure button is distinct from Open workspace button.
    const disclosure = container.querySelector<HTMLButtonElement>(
      'button[aria-expanded]',
    )!
    expect(disclosure.getAttribute('aria-expanded')).toBe('true')
    await act(async () => disclosure.click())
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')
    expect(opened).toEqual([])

    // Double-clicking the terminal output region never triggers navigation.
    const grid = container.querySelector<HTMLElement>('[data-terminal-grid]')!
    await act(async () => {
      grid.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(opened).toEqual([])

    // Single activation of the Open workspace button opens the exact canonical identity.
    const expand = container.querySelector<HTMLButtonElement>(
      '[data-command-expand]',
    )!
    expect(expand.getAttribute('aria-label')).toBe(
      'Open bun test src/tiles in workspace',
    )
    await act(async () => expand.click())
    expect(opened).toEqual(['terminal:ws-tiles/sh-1'])
  })

  test('originating work strip carries canonical identity and honest status without repeated headers', async () => {
    let returned = false
    let split = false
    const completed = readToolCommandBinding({
      toolCallId: 'call_build_fail',
      args: { command: 'cargo build -p tiles-cache' },
      result: { stderr: 'error[E0308]: mismatched types', exitCode: 101 },
      command: 'cargo build -p tiles-cache',
      stdout: '',
      stderr: 'error[E0308]: mismatched types',
      exitCode: 101,
      state: 'failed',
    })!

    const { container } = await render(
      <div>
        <OriginatingWorkStrip
          binding={completed}
          onReturn={() => {
            returned = true
          }}
          onOpenBeside={() => {
            split = true
          }}
          secondPaneOpen={false}
        />
        <RetainedCommandView binding={completed} />
      </div>,
    )

    const strip = container.querySelector<HTMLElement>(
      '[data-slot="originating-work-strip"]',
    )!
    expect(strip.dataset.commandCallId).toBe('call_build_fail')
    expect(strip.dataset.workMode).toBe('completed-command')
    expect(strip.textContent).toContain('cargo build -p tiles-cache')
    expect(strip.textContent).toContain('Failed · exit 101')

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-open-beside]')!
        .click()
    })
    expect(split).toBe(true)

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-return-conversation]')!
        .click()
    })
    expect(returned).toBe(true)

    const retained = container.querySelector<HTMLElement>(
      '[data-slot="retained-command-view"]',
    )!
    expect(retained.textContent).toContain('error[E0308]: mismatched types')
  })
})
