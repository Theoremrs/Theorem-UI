// Gives each test a fresh page identity. Navigation in the test DOM must not
// fetch a real page, and tests of the reload boundary supply their own recorder.
// Kept apart from happy-dom.ts, which scripts also load outside the test runner.
import { beforeEach } from 'bun:test'
import { startSessionPage } from '../src/lib/theorem/client'

beforeEach(() => startSessionPage(() => {}))
