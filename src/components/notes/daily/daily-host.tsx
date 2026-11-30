// SOURCING: one window keydown listener, as the command palette keeps ⌘K (shell/command-palette). It is the single component the shell mounts for the daily and present lanes: the Today and capture shortcuts, the capture box and the slide deck.
import { useEffect } from 'react'
import { QuickCapture } from '../capture/quick-capture'
import { useCapture } from '../capture/capture-state'
import { SlidesHost } from '../slides/slides-host'
import { useOpenPeriodic } from './use-periodic'

/** Alt with the platform key: ⌘⌥T opens Today, ⌘⌥N opens the capture box. `code` is used because Option rewrites `key` on a Mac. */
export function useDailyShortcuts(openToday: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.altKey) return
      if (event.code === 'KeyT') {
        event.preventDefault()
        openToday()
      } else if (event.code === 'KeyN') {
        event.preventDefault()
        useCapture.getState().show()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openToday])
}

export function DailyHost() {
  const open = useOpenPeriodic()
  useDailyShortcuts(() => void open('day', new Date()))
  return (
    <>
      <QuickCapture />
      <SlidesHost />
    </>
  )
}
