// SOURCING: @tanstack/react-hotkeys (useHotkeys binds every command's current shortcut in one call; useHotkeyRecorder records a rebinding and formatForDisplay writes it), ui/dialog and ui/button for the shortcuts list, the Notes prefs store that keeps rebindings
import type { RegisterableHotkey } from '@tanstack/react-hotkeys'
import { useHotkeyRecorder, useHotkeys } from '@tanstack/react-hotkeys'
import { useQueryClient } from '@tanstack/react-query'
import { Switch } from '@/components/coss/switch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Slider } from '@/components/ui/slider'
import { useNotesPrefs } from './notes-prefs'
import { conflictOf, displayKey, useBoundCommands } from './registry'
import { useShortcutsDialog } from './shortcuts-state'

/**
 * Binds every Notes command's shortcut while the workspace is mounted. A
 * shortcut whose command does nothing here (no editor to find in) is left to
 * the browser.
 */
export function NotesHotkeys() {
  const queryClient = useQueryClient()
  const bound = useBoundCommands()
  useHotkeys(
    bound.flatMap(({ command, key }) =>
      key
        ? [
            {
              hotkey: key as RegisterableHotkey,
              callback: (event: KeyboardEvent) => {
                // The editor's own binding for these keys was handled first.
                if (event.defaultPrevented) return
                if (command.run({ queryClient }) !== false)
                  event.preventDefault()
              },
            },
          ]
        : [],
    ),
    { ignoreInputs: false, preventDefault: false },
  )
  return <ShortcutsDialog />
}

function Rebind({
  id,
  label,
  current,
}: {
  id: string
  label: string
  current: string | null
}) {
  const bound = useBoundCommands()
  const { rebind, resetBinding } = useNotesPrefs.getState()
  const recorder = useHotkeyRecorder({
    onRecord: (hotkey) => {
      // A shortcut another command has is taken from it: one shortcut, one command.
      const other = conflictOf(id, hotkey, bound)
      if (other) rebind(other.id, null)
      rebind(id, hotkey)
    },
    onClear: () => rebind(id, null),
  })
  return (
    <span className="flex items-center gap-1">
      <Button
        variant="outline"
        size="xs"
        aria-label={`Shortcut for ${label}`}
        onClick={recorder.startRecording}
      >
        {recorder.isRecording ? 'Press keys' : (displayKey(current) ?? 'None')}
      </Button>
      <Button variant="ghost" size="xs" onClick={() => resetBinding(id)}>
        Reset
      </Button>
    </span>
  )
}

/** Peeking at a link on hover, and how long the pointer rests before the card shows. */
export function PeekPreferences() {
  const { peekOnHover, peekDelayMs, setPeekOnHover, setPeekDelayMs } =
    useNotesPrefs()
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center justify-between gap-3">
        <span>Peek on hover</span>
        <Switch
          aria-label="Peek on hover"
          checked={peekOnHover}
          onCheckedChange={setPeekOnHover}
        />
      </label>
      <label className="flex items-center justify-between gap-3">
        <span>Peek delay</span>
        <span className="flex w-40 items-center gap-2">
          <Slider
            aria-label="Peek delay"
            min={0}
            max={2000}
            step={50}
            disabled={!peekOnHover}
            value={[peekDelayMs]}
            onValueChange={(value) =>
              setPeekDelayMs(Array.isArray(value) ? (value[0] ?? 0) : value)
            }
          />
          <span className="w-12 text-right tabular-nums">{peekDelayMs} ms</span>
        </span>
      </label>
    </div>
  )
}

function ShortcutsDialog() {
  const open = useShortcutsDialog((s) => s.open)
  const bound = useBoundCommands()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => useShortcutsDialog.setState({ open: next })}
    >
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-md">
        <DialogTitle>Notes</DialogTitle>
        <PeekPreferences />
        <ul className="flex flex-col gap-1">
          {bound.map(({ command, key }) => (
            <li
              key={command.id}
              className="flex items-center justify-between gap-3"
            >
              <span className="min-w-0 truncate">{command.label}</span>
              <Rebind id={command.id} label={command.label} current={key} />
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
