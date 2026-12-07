// SOURCING: ui/dialog (the app's dialog over @base-ui/react), ui/textarea and ui/button; the periodic client (lib/theorem/notes-index/periodic) appends the block to today's note. Behaviour after Capacities' quick capture (docs.capacities.io/reference/quick-capture)
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { describeError } from '@/lib/theorem/client'
import { refreshLibrary } from '@/lib/theorem/note-library'
import { appendToPeriodic } from '@/lib/theorem/notes-index/periodic'
import { useCapture } from './capture-state'

/**
 * The capture box: type, press Enter, and the text becomes the last block of
 * today's note. Escape or the Keep button closes it with the draft kept;
 * Discard drops the draft.
 */
export function QuickCapture() {
  const { open, draft, setDraft, keep, discard } = useCapture()
  const queryClient = useQueryClient()
  const send = useMutation({
    mutationFn: (markdown: string) => appendToPeriodic(markdown),
    onSuccess: () => {
      discard()
      void refreshLibrary(queryClient)
    },
  })
  const submit = () => {
    const text = draft.trim()
    if (text && !send.isPending) send.mutate(text)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) keep()
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogTitle className="sr-only">Quick capture</DialogTitle>
        <Textarea
          autoFocus
          aria-label="Capture"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              submit()
            }
          }}
        />
        {send.error && (
          <p role="alert" className="text-xs text-error-ink">
            {describeError(send.error, 'document')}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={discard}>
            Discard
          </Button>
          <Button variant="outline" size="sm" onClick={keep}>
            Keep draft
          </Button>
          <Button
            size="sm"
            disabled={!draft.trim() || send.isPending}
            onClick={submit}
          >
            Add to today
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
