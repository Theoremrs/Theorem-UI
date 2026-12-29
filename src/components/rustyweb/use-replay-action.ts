import { useEffect, useRef, useState } from 'react'
import { searchIssue } from '@/lib/theorem/rustyweb'

export function useReplayAction<T>(onAccessLost: () => void) {
  const [state, setState] = useState<{
    pending: boolean
    data?: T
    error?: string
  }>({ pending: false })
  const active = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => active.current?.abort(), [])

  async function request(read: (signal: AbortSignal) => Promise<T>) {
    active.current?.abort()
    const work = new AbortController()
    active.current = work
    setState({ pending: true })
    try {
      const data = await read(work.signal)
      if (!work.signal.aborted) setState({ pending: false, data })
    } catch (error) {
      if (work.signal.aborted) return
      const code = searchIssue(error)
      if (
        [
          'authority_changed',
          'source_expired',
          'search_credential_expired',
          'http_401',
          'http_403',
        ].includes(code)
      )
        onAccessLost()
      else setState({ pending: false, error: code })
    } finally {
      if (active.current === work) active.current = undefined
    }
  }

  function clear() {
    active.current?.abort()
    setState({ pending: false })
  }

  return { ...state, request, clear }
}
