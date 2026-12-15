import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../../test/workspace'
import { DEFAULT_NOTES_COMMANDS } from '../commands/defaults'
import { NotesHotkeys } from '../commands/notes-hotkeys'
import { useNotesPrefs } from '../commands/notes-prefs'
import { bindingOf, useNotesCommands } from '../commands/registry'
import type { NotesCommand } from '../commands/registry'
import { useShortcutsDialog } from '../commands/shortcuts-state'
import { useCapture } from '../capture/capture-state'
import { useDailyCommands } from './daily-host'

// The registry is the whole run's: what other files installed (the defaults,
// Convert to task) is put back, or a later file's once-only install finds it gone.
const registered = useNotesCommands.getState().commands
afterAll(() => useNotesCommands.setState({ commands: registered }))
// Another file in the run may have installed the default commands.
beforeEach(() => useNotesCommands.setState({ commands: new Map() }))
afterEach(() => {
  cleanup()
  useNotesCommands.setState({ commands: new Map() })
  useNotesPrefs.setState({ bindings: {} })
  useCapture.setState({ open: false })
})

function Daily({ onToday }: { onToday: () => void }) {
  useDailyCommands(onToday)
  return null
}

test('Today and Quick capture are registry commands, and no two commands share a default shortcut', async () => {
  let today = 0
  await render(<Daily onToday={() => today++} />)
  const registered = [...useNotesCommands.getState().commands.values()]
  expect(registered.map((c) => c.id).sort()).toEqual([
    'notes.capture',
    'notes.today',
  ])
  const keys = [...DEFAULT_NOTES_COMMANDS, ...registered]
    .map((command) => bindingOf(command, {}))
    .filter(Boolean)
  expect(new Set(keys).size).toBe(keys.length)
  // Back and Forward leave Mod+[ and Mod+] to the editor's list lift and sink.
  expect(keys).not.toContain('Mod+[')
  expect(keys).not.toContain('Mod+]')

  const by = (id: string) => registered.find((c) => c.id === id)!
  by('notes.capture').run({} as never)
  expect(useCapture.getState().open).toBe(true)
  by('notes.today').run({} as never)
  expect(today).toBe(1)
})

test('a shortcut the editor already handled is left alone, and the shortcut list names commands by label', async () => {
  let ran = 0
  const command: NotesCommand = {
    id: 'test.go',
    label: 'Go somewhere',
    defaultKey: 'Mod+Alt+ArrowLeft',
    run: () => void ran++,
  }
  useNotesCommands.setState({ commands: new Map([[command.id, command]]) })
  await render(<NotesHotkeys />)
  const press = (prevent: boolean) =>
    act(async () => {
      for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
        const event = new KeyboardEvent('keydown', {
          key: 'ArrowLeft',
          code: 'ArrowLeft',
          altKey: true,
          cancelable: true,
          bubbles: true,
          ...mod,
        })
        if (prevent) event.preventDefault()
        document.dispatchEvent(event)
      }
    })
  await press(true)
  expect(ran).toBe(0)
  await press(false)
  expect(ran).toBeGreaterThan(0)

  await act(async () => useShortcutsDialog.setState({ open: true }))
  expect(
    document.body.querySelector('[aria-label="Shortcut for Go somewhere"]'),
  ).not.toBeNull()
})
