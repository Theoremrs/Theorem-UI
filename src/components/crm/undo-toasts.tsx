// SOURCING: coss ui Toast (Base UI) with a manager of its own, so it never doubles the composer's toasts; zustand keeps one viewport however many places ask for it
import { useEffect, useId } from 'react'
import { create } from 'zustand'
import { Toast } from '@base-ui/react/toast'
import { ToastProvider } from '@/components/coss/toast'

export const reviewToasts = Toast.createToastManager()

const useHosts = create<{ ids: string[] }>(() => ({ ids: [] }))

/** Where the toast that offers Undo is drawn. Safe to place more than once. */
export function UndoToasts() {
  const id = useId()
  const first = useHosts((s) => s.ids[0] === id)
  useEffect(() => {
    useHosts.setState(({ ids }) => ({ ids: [...ids, id] }))
    return () =>
      useHosts.setState(({ ids }) => ({ ids: ids.filter((i) => i !== id) }))
  }, [id])
  return first ? (
    <ToastProvider position="bottom-center" toastManager={reviewToasts} />
  ) : null
}
