// SOURCING: the tasks lane's reminder feed and Save as template (it is the one component the shell mounts for these lanes); the Notes command registry and its hotkeys (mounted here so the shortcuts work wherever the shell is). It is the single component the shell mounts for the daily and present lanes: the Today and capture shortcuts, the capture box, the named layouts and the slide deck.
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'
import { NotesHotkeys } from '../commands/notes-hotkeys'
import { registerNotesCommand } from '../commands/registry'
import { QuickCapture } from '../capture/quick-capture'
import { NamedLayouts } from '../layouts/named-layouts'
import { useCapture } from '../capture/capture-state'
import { RecordAudioDialog, useRecordAudioCommand } from '../media/record-audio'
import { SlidesHost } from '../slides/slides-host'
import { useReminderNotices } from '../tasks/reminders'
import { installSaveAsTemplate } from '../templates/save-as-template'
import { useOpenPeriodic } from './use-periodic'

/** Today and the capture box as commands of the Notes registry, so each has one rebindable shortcut (⌘⌥T, ⌘⌥N by default). */
export function useDailyCommands(openToday: () => void) {
  useEffect(() => {
    const stops = [
      registerNotesCommand({
        id: 'notes.today',
        label: "Open today's note",
        defaultKey: 'Mod+Alt+T',
        keywords: 'daily journal',
        run: openToday,
      }),
      registerNotesCommand({
        id: 'notes.capture',
        label: 'Quick capture',
        defaultKey: 'Mod+Alt+N',
        keywords: 'inbox jot',
        run: () => useCapture.getState().show(),
      }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [openToday])
}

export function DailyHost() {
  const open = useOpenPeriodic()
  const openToday = useCallback(() => void open('day', new Date()), [open])
  useDailyCommands(openToday)
  useRecordAudioCommand()
  // Reminders that fall due while the app is open, and Save as template in the menu.
  useReminderNotices()
  const client = useQueryClient()
  useEffect(() => installSaveAsTemplate(client), [client])
  return (
    <>
      <NotesHotkeys />
      <QuickCapture />
      <RecordAudioDialog />
      <NamedLayouts />
      <SlidesHost />
    </>
  )
}
