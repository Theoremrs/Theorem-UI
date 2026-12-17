import { QueryClient } from '@tanstack/react-query'
import { deviceCache } from '@/lib/theorem/device-cache'

export function getContext() {
  const queryClient = new QueryClient()
  // A session for another account drops what this device painted for the last one.
  deviceCache.attach(queryClient)

  return {
    queryClient,
  }
}
export default function TanstackQueryProvider() {}
