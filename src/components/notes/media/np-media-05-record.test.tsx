// SOURCING: none — bun:test mounting the real DailyHost (the one component the shell mounts for these commands) in the CRM router harness, running the Record audio command from the Notes registry, and recording through a stubbed MediaRecorder with the upload answered by installFakeTheorem. NP-MEDIA-05
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, click, waitFor } from '../../../../test/blocks/render'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { useNotesCommands } from '../commands/registry'
import { DailyHost } from '../daily/daily-host'
import { useRecordAudio } from './record-audio'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch
const realRecorder = globalThis.MediaRecorder
const realDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
let restore = () => {}
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  window.fetch = fixtureFetch(createFixtureServer())
  class FakeRecorder {
    mimeType = 'audio/webm'
    stream = { getTracks: () => [{ stop() {} }] }
    ondataavailable?: (event: { data: Blob }) => void
    onstop?: () => void
    static isTypeSupported = () => true
    start() {}
    stop() {
      this.ondataavailable?.({ data: new Blob(['x'], { type: 'audio/webm' }) })
      this.onstop?.()
    }
  }
  globalThis.MediaRecorder = FakeRecorder as never
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [] }) },
  })
})
afterAll(() => {
  page.setURL('about:blank')
  window.fetch = realFetch
  globalThis.MediaRecorder = realRecorder
  if (realDevices) Object.defineProperty(navigator, 'mediaDevices', realDevices)
})
afterEach(async () => {
  restore()
  useRecordAudio.setState({ open: false })
  await cleanup()
})

test('NP-MEDIA-05: Record audio is a Notes command whose dialog records and uploads an Audio object', async () => {
  const uploads: string[] = []
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'POST /api/media/v1/objects': async (_, request) => {
      uploads.push(((await request.formData()).get('file') as File).name)
      return {
        object_id: 'aud_1',
        class: 'Audio',
        embed: '![[Audio/Recording.webm]]',
      }
    },
  })
  await mountAt('/', () => <DailyHost />)
  const command = await waitFor(() =>
    useNotesCommands.getState().commands.get('notes.record-audio'),
  )
  expect(command.label).toBe('Record audio')
  await act(async () => void command.run({} as never))
  const record = await waitFor(() =>
    document.querySelector<HTMLButtonElement>('[aria-label="Record audio"]'),
  )
  await click(record)
  await click(
    await waitFor(() =>
      document.querySelector<HTMLButtonElement>(
        '[aria-label="Stop recording"]',
      ),
    ),
  )
  await waitFor(() => uploads.length === 1)
  expect(uploads[0]).toMatch(/^Recording .*\.webm$/)
  // The dialog closes once the object is made.
  await waitFor(() => !useRecordAudio.getState().open)
}, 30_000)
