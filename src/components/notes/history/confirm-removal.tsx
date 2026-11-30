// SOURCING: coss ui alert-dialog (the confirmation), ui/button, the Trash mutations in lib/theorem/notes-index/history. Owner decision D15: permanent deletion is never automatic, so each action here names what goes and waits for a person.
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from '@/components/coss/alert-dialog'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  useDeleteForever,
  useEmptyTrash,
} from '@/lib/theorem/notes-index/history'

function Confirm({
  open,
  onOpenChange,
  title,
  children,
  action,
  pending,
  error,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
  action: string
  pending: boolean
  error: unknown
  onConfirm: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{children}</AlertDialogDescription>
          {Boolean(error) && (
            <p role="alert" className="text-xs text-error-ink">
              {describeError(error, 'document')}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost">Cancel</Button>} />
          <Button variant="destructive" disabled={pending} onClick={onConfirm}>
            {action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
}

/** Delete forever for one note in the Trash; the dialog names it and says it cannot be undone. */
export function DeleteForeverDialog({
  documentId,
  title,
  open,
  onOpenChange,
  onDeleted,
}: {
  documentId: string
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}) {
  const remove = useDeleteForever()
  return (
    <Confirm
      open={open}
      onOpenChange={onOpenChange}
      title="Delete forever?"
      action="Delete forever"
      pending={remove.isPending}
      error={remove.error}
      onConfirm={() =>
        remove.mutate(documentId, {
          onSuccess: () => {
            onOpenChange(false)
            onDeleted?.()
          },
        })
      }
    >
      {`"${title}" will be removed for good, with its history. Links to it will no longer resolve. This cannot be undone.`}
    </Confirm>
  )
}

/** Empty Trash: every note in it, named by count. Mount it in the Trash view. */
export function EmptyTrashButton({ count }: { count: number }) {
  const empty = useEmptyTrash()
  const [open, setOpen] = useState(false)
  if (count === 0) return null
  return (
    <>
      <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden="true" />
        Empty Trash
      </Button>
      <Confirm
        open={open}
        onOpenChange={setOpen}
        title="Empty Trash?"
        action="Empty Trash"
        pending={empty.isPending}
        error={empty.error}
        onConfirm={() =>
          empty.mutate(undefined, { onSuccess: () => setOpen(false) })
        }
      >
        {`${count} ${count === 1 ? 'note' : 'notes'} in the Trash will be removed for good, with their history. This cannot be undone.`}
      </Confirm>
    </>
  )
}

/** Delete forever as a button that owns its dialog (the Trash row and the open note's bar). */
export function DeleteForeverButton({
  documentId,
  title,
  onDeleted,
}: {
  documentId: string
  title: string
  onDeleted?: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden="true" />
        Delete forever
      </Button>
      <DeleteForeverDialog
        documentId={documentId}
        title={title}
        open={open}
        onOpenChange={setOpen}
        onDeleted={onDeleted}
      />
    </>
  )
}
