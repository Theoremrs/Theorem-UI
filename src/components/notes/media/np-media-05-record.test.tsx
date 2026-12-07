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
  // Chrome's recorder: AAC in MP4 and WebM Opus, no Ogg.
  class FakeRecorder {
    mimeType: string
    stream = { getTracks: () => [{ stop() {} }] }
    ondataavailable?: (event: { data: Blob }) => void
    onstop?: () => void
    static isTypeSupported = (type: string) =>
      type.startsWith('audio/mp4') || type.startsWith('audio/webm')
    constructor(_stream: unknown, options: { mimeType?: string } = {}) {
      this.mimeType = options.mimeType ?? 'audio/webm'
    }
    start() {}
    stop() {
      this.ondataavailable?.({ data: new Blob(['x'], { type: this.mimeType }) })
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
  const uploads: Array<{ name: string; type: string }> = []
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'POST /api/media/v1/objects': async (_, request) => {
      // Bun's formData() re-derives a part's type from its file name, so the
      // type is read from the part header the upload carries.
      const raw = await request.clone().text()
      const file = (await request.formData()).get('file') as File
      const type = raw.match(/Content-Type: ([^\r\n]+)/)?.[1] ?? ''
      uploads.push({ name: file.name, type })
      return {
        object_id: 'aud_1',
        class: 'audio',
        embed: '![[Audio/Recording.m4a]]',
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
  // The container a catalog model can transcribe, not WebM.
  expect(uploads[0]!.name).toMatch(/^Recording .*\.m4a$/)
  expect(uploads[0]!.type).toBe('audio/mp4;codecs=mp4a.40.2')
  // The dialog closes once the object is made.
  await waitFor(() => !useRecordAudio.getState().open)
}, 30_000)
