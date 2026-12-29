// Gives each test a fresh page identity. Navigation in the test DOM must not
// fetch a real page, and tests of the reload boundary supply their own recorder.
// Kept apart from happy-dom.ts, which scripts also load outside the test runner.
import { beforeEach } from 'bun:test'
import { startSessionPage } from '../src/lib/theorem/client'

beforeEach(() => startSessionPage(() => {}))

// Exercise the component's own owner checks across page boundaries. Give each
// credential a fresh page identity but deliberately keep React and the query
// cache mounted, so neither can hide stale state by remounting.
export function pageForCredential() {
  let previous: string | undefined
  return (credential: string) => {
    if (previous !== undefined && previous !== credential)
      startSessionPage(() => {})
    previous = credential
  }
}
