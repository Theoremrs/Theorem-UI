// SOURCING: bun:test over the registry and prefs stores
import { afterAll, afterEach, expect, test } from 'bun:test'
import { useNotesPrefs } from './notes-prefs'
import {
  bindingOf,
  conflictOf,
  registerNotesCommand,
  useNotesCommands,
} from './registry'

// The registry is the whole run's: what other files installed (the defaults,
// Convert to task) is put back, or a later file's once-only install finds it gone.
const registered = useNotesCommands.getState().commands
afterAll(() => useNotesCommands.setState({ commands: registered }))
afterEach(() => {
  useNotesPrefs.setState({ bindings: {} })
  useNotesCommands.setState({ commands: new Map() })
  localStorage.clear()
})

test('a command has its default shortcut until it is rebound', () => {
  const command = {
    id: 'test.new',
    label: 'New',
    defaultKey: 'Mod+Alt+N',
    run: () => undefined,
  }
  expect(bindingOf(command, {})).toBe('Mod+Alt+N')
  useNotesPrefs.getState().rebind('test.new', 'Mod+Shift+N')
  expect(bindingOf(command, useNotesPrefs.getState().bindings)).toBe(
    'Mod+Shift+N',
  )
  useNotesPrefs.getState().rebind('test.new', null)
  expect(bindingOf(command, useNotesPrefs.getState().bindings)).toBeNull()
  useNotesPrefs.getState().resetBinding('test.new')
  expect(bindingOf(command, useNotesPrefs.getState().bindings)).toBe(
    'Mod+Alt+N',
  )
})

test('a rebinding is kept in the preferences store on this device', () => {
  useNotesPrefs.getState().rebind('notes.new', 'Mod+Shift+N')
  const kept = JSON.parse(localStorage.getItem('theorem-ui:notes-prefs')!)
  expect(kept.state.bindings).toEqual({ 'notes.new': 'Mod+Shift+N' })
  expect(kept.state.peekOnHover).toBe(true)
})

test('registering returns its removal, and a newer command with the id replaces it', () => {
  const first = { id: 'a', label: 'A', run: () => undefined }
  const second = { id: 'a', label: 'A2', run: () => undefined }
  const removeFirst = registerNotesCommand(first)
  registerNotesCommand(second)
  removeFirst()
  expect(useNotesCommands.getState().commands.get('a')).toBe(second)
})

test('another command with the same shortcut is found', () => {
  const bound = [
    { command: { id: 'a', label: 'A', run: () => undefined }, key: 'Mod+K' },
    { command: { id: 'b', label: 'B', run: () => undefined }, key: 'Mod+J' },
  ]
  expect(conflictOf('b', 'Mod+K', bound)?.id).toBe('a')
  expect(conflictOf('a', 'Mod+K', bound)).toBeUndefined()
})
