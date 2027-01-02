// SOURCING: coss ui Toast (Base UI) with a manager of its own, so it never doubles the composer's toasts
import { Toast } from '@base-ui/react/toast'
import { ToastProvider } from '@/components/coss/toast'

export const reviewToasts = Toast.createToastManager()

/** Where the toast that offers Undo is drawn: once, above the whole Index. */
export function UndoToasts() {
  return <ToastProvider position="bottom-center" toastManager={reviewToasts} />
}
