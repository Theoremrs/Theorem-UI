import { create } from 'zustand'

export const useCommandPalette = create<{
  open: boolean
  /** What had focus when the palette opened, so a command can hand focus back to it. */
  origin: HTMLElement | null
  /** A command's step that waits until the dialog has closed. */
  afterClose: (() => void) | null
  setOpen: (open: boolean) => void
}>()((set) => ({
  open: false,
  origin: null,
  afterClose: null,
  setOpen: (open) =>
    set(
      open
        ? {
            open,
            origin:
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null,
          }
        : { open },
    ),
}))
