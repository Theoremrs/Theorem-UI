// SOURCING: @tanstack/react-query onlineManager, read through React's useSyncExternalStore
import { onlineManager } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'

/** An offline tab keeps the last answer it had; a surface says that is what it is. */
export const useOnline = () =>
  useSyncExternalStore(
    (changed) => onlineManager.subscribe(changed),
    () => onlineManager.isOnline(),
  )
