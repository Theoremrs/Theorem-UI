// SOURCING: the tasks lane's reminder feed and Save as template (it is the one component the shell mounts for these lanes); one window keydown listener, as the command palette keeps ⌘K (shell/command-palette). It is the single component the shell mounts for the daily and present lanes: the Today and capture shortcuts, the capture box and the slide deck.
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { QuickCapture } from '../capture/quick-capture'
import { useCapture } from '../capture/capture-state'
import { SlidesHost } from '../slides/slides-host'
import { useReminderNotices } from '../tasks/reminders'
import { installSaveAsTemplate } from '../templates/save-as-template'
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
  // Reminders that fall due while the app is open, and Save as template in the menu.
  useReminderNotices()
  const client = useQueryClient()
  useEffect(() => installSaveAsTemplate(client), [client])
  return (
    <>
      <QuickCapture />
      <SlidesHost />
    </>
  )
}
