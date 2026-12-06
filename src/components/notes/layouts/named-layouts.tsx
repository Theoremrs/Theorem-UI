// SOURCING: the Notes command registry (so the palette lists the layouts and each command can be bound to a key), ui/dialog over @base-ui/react with ui/input and ui/button for the name, and the workspace document's saveLayoutAs and switchLayout (notes-workspace-state). Behaviour after Obsidian's workspaces plugin (obsidian.md/help/plugins/workspaces): save the arrangement under a name, load one by name. NP-NAV-05
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { DEFAULT_LAYOUT } from '@/lib/theorem/notes-index/layout'
import { registerNotesCommand } from '../commands/registry'
import {
  saveLayoutAs,
  switchLayout,
  useNotesWorkspace,
  useWorkspaceDoc,
} from '../notes-workspace-state'

export const useSaveLayoutDialog = create<{ open: boolean }>()(() => ({
  open: false,
}))

/** The palette's name for a layout; the one a person never named is "Default". */
export const layoutLabel = (name: string) =>
  name === DEFAULT_LAYOUT ? 'Default' : name

/**
 * Save layout as… and one Open layout command per saved layout, each only
 * while a Notes workspace is on screen.
 */
export function useNamedLayoutCommands() {
  const names = useWorkspaceDoc((s) =>
    Object.keys(s.doc?.layouts ?? {})
      .sort()
      .join('\n'),
  )
  const active = useWorkspaceDoc((s) => s.doc?.active)
  useEffect(
    () =>
      registerNotesCommand({
        id: 'notes.layout.save',
        label: 'Save layout as…',
        keywords: 'workspace arrangement panes',
        run: () => {
          if (!useNotesWorkspace.getState().api) return false
          useSaveLayoutDialog.setState({ open: true })
        },
      }),
    [],
  )
  useEffect(() => {
    const stops = (names ? names.split('\n') : [])
      .filter((name) => name !== active)
      .map((name) =>
        registerNotesCommand({
          id: `notes.layout.open.${name}`,
          label: `Open layout: ${layoutLabel(name)}`,
          keywords: 'workspace arrangement switch load',
          run: () => {
            if (!useNotesWorkspace.getState().api) return false
            void switchLayout(name)
          },
        }),
      )
    return () => stops.forEach((stop) => stop())
  }, [names, active])
}

/** The name box Save layout as… opens; saving makes the layout the active one. */
export function SaveLayoutDialog() {
  const open = useSaveLayoutDialog((s) => s.open)
  const close = () => useSaveLayoutDialog.setState({ open: false })
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent showCloseButton={false}>
        <DialogTitle>Save layout as</DialogTitle>
        <LayoutName onDone={close} />
      </DialogContent>
    </Dialog>
  )
}

/** Mounted with each opening, so it starts from the layout on screen's name. */
function LayoutName({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState(() => {
    const active = useWorkspaceDoc.getState().doc?.active ?? DEFAULT_LAYOUT
    return active === DEFAULT_LAYOUT ? '' : active
  })
  const save = () => {
    if (!name.trim()) return
    void saveLayoutAs(name)
    onDone()
  }
  return (
    <>
      <Input
        autoFocus
        aria-label="Layout name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            save()
          }
        }}
      />
      <DialogFooter>
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" disabled={!name.trim()} onClick={save}>
          Save
        </Button>
      </DialogFooter>
    </>
  )
}

/** The commands and their dialog, mounted once with the shell. */
export function NamedLayouts() {
  useNamedLayoutCommands()
  return <SaveLayoutDialog />
}
