// SOURCING: zustand (whether the shortcuts dialog is open, set by its command and read by the dialog)
import { create } from 'zustand'

export const useShortcutsDialog = create<{ open: boolean }>()(() => ({
  open: false,
}))
