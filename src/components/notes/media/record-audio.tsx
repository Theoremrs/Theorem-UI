// SOURCING: ui/dialog (Base UI Dialog) around RecordAudio (audio-recorder), zustand for the open state as the capture box keeps it (capture/capture-state), the commands registry (registerNotesCommand), and useOpenObject with useDataModel to open the Audio object the take makes. NP-MEDIA-05
import { useEffect } from 'react'
import { create } from 'zustand'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useOpenObject } from '@/components/objects/object-actions'
import { recordItemId } from '@/components/records/model'
import { useDataModel } from '@/components/records/queries'
import { registerNotesCommand } from '../commands/registry'
import { RecordAudio } from './audio-recorder'

export const useRecordAudio = create<{
  open: boolean
  set: (open: boolean) => void
}>()((set) => ({ open: false, set: (open) => set({ open }) }))

/** Record audio as a Notes command; its dialog is `RecordAudioDialog`. */
export const useRecordAudioCommand = () =>
  useEffect(
    () =>
      registerNotesCommand({
        id: 'notes.record-audio',
        label: 'Record audio',
        keywords: 'microphone voice memo transcript',
        run: () => useRecordAudio.getState().set(true),
      }),
    [],
  )

/** Recording, in a dialog; stopping makes the Audio object and opens it. */
export function RecordAudioDialog() {
  const { open, set } = useRecordAudio()
  const model = useDataModel()
  const openObject = useOpenObject()
  return (
    <Dialog open={open} onOpenChange={set}>
      <DialogContent className="max-w-xs">
        <DialogTitle className="sr-only">Record audio</DialogTitle>
        <RecordAudio
          onCreated={({ objectId, class: name }) => {
            set(false)
            const type = model.data?.objectTypes.find(
              (t) => t.label_singular === name,
            )
            if (type) openObject(recordItemId(type, objectId))
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
