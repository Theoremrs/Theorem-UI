// SOURCING: zustand (the registered commands, as notes-tools keeps the tools and context-actions the actions); @tanstack/hotkeys' normalizeHotkey/formatForDisplay for the shortcuts, which the Notes hotkeys component binds through @tanstack/react-hotkeys
import type { QueryClient } from '@tanstack/react-query'
import { formatForDisplay } from '@tanstack/react-hotkeys'
import { create } from 'zustand'
import { useNotesPrefs } from './notes-prefs'

export type CommandContext = { queryClient: QueryClient }

export type NotesCommand = {
  /** Stable, namespaced id; the key a rebinding is kept under. */
  id: string
  label: string
  /** The shortcut it has until rebound, in @tanstack/hotkeys' form (`Mod+Shift+N`). */
  defaultKey?: string
  /** Words the palette also matches. */
  keywords?: string
  /** False when it does nothing here; the shortcut is then left to the browser. */
  run: (context: CommandContext) => boolean | void
}

export const useNotesCommands = create<{
  commands: ReadonlyMap<string, NotesCommand>
}>()(() => ({ commands: new Map() }))

/** Registers a command; returns its removal. A later one with the same id replaces it. */
export function registerNotesCommand(command: NotesCommand) {
  useNotesCommands.setState((s) => ({
    commands: new Map(s.commands).set(command.id, command),
  }))
  return () =>
    useNotesCommands.setState((s) => {
      if (s.commands.get(command.id) !== command) return s
      const commands = new Map(s.commands)
      commands.delete(command.id)
      return { commands }
    })
}

/** The shortcut a command has now: the person's rebinding, or its default; null when unbound. */
export const bindingOf = (
  command: Pick<NotesCommand, 'id' | 'defaultKey'>,
  bindings: Readonly<Record<string, string | null>>,
) =>
  command.id in bindings ? bindings[command.id]! : (command.defaultKey ?? null)

/** The commands with the shortcut each has now, in label order. */
export function useBoundCommands() {
  const commands = useNotesCommands((s) => s.commands)
  const bindings = useNotesPrefs((s) => s.bindings)
  return [...commands.values()]
    .map((command) => ({ command, key: bindingOf(command, bindings) }))
    .sort((a, b) => a.command.label.localeCompare(b.command.label))
}

/** A shortcut as it is written on this platform (⌘⇧N, Ctrl+Shift+N). */
export const displayKey = (key: string | null) =>
  key ? formatForDisplay(key) : undefined

/** Another command already using `key`, if any. */
export const conflictOf = (
  id: string,
  key: string,
  bound: ReturnType<typeof useBoundCommands>,
) =>
  bound.find((entry) => entry.command.id !== id && entry.key === key)?.command
