// SOURCING: none — bun:test over RecordAudio with a stand-in for the browser's MediaRecorder and microphone (happy-dom has neither), and the Audio object's page with the transcript Theorem's ingest wrote
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import type { MediaObject } from '@/lib/theorem/notes-index/media'
import { RecordAudio } from './audio-recorder'
import { MediaObjectView } from './media-object-view'
import { filesRoutes, queries, renderWith, seedNote } from './media-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let restore = () => {}
let stopped = 0

/** Records what it is given: start, then stop hands one chunk to ondataavailable and fires onstop. */
class FakeRecorder {
  static isTypeSupported = (type: string) => type === 'audio/webm'
  ondataavailable?: (event: { data: Blob }) => void
  onstop?: () => void
  mimeType = 'audio/webm'
  constructor(
    readonly stream: MediaStream,
    options?: { mimeType?: string },
  ) {
    if (options?.mimeType) this.mimeType = options.mimeType
  }
  start() {}
  stop() {
    this.ondataavailable?.({
      data: new Blob(['voice'], { type: 'audio/webm' }),
    })
    this.onstop?.()
  }
}

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  Object.assign(globalThis, { MediaRecorder: FakeRecorder })
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: async () =>
        ({
          getTracks: () => [{ stop: () => stopped++ }],
        }) as unknown as MediaStream,
    },
  })
})
afterEach(async () => {
  restore()
  await cleanup()
})

test('NP-MEDIA-05: recording uploads the take as an Audio object', async () => {
  let sent: { name: string; size: number } | undefined
  restore = installFakeTheorem({
    ...filesRoutes({ properties: {} }),
    'POST /api/media/v1/objects': async (_, request) => {
      const file = (await request.formData()).get('file') as File
      sent = { name: file.name, size: file.size }
      return {
        object_id: 'obj_a',
        class: 'audio',
        embed: '![[Audio/Take.webm]]',
      }
    },
  })
  const created: MediaObject[] = []
  const { container } = await renderWith(
    queries(),
    <RecordAudio onCreated={(object) => created.push(object)} />,
  )
  await click(await waitFor(() => buttonNamed(container, 'Record')))
  await waitFor(() => container.querySelector('[role="timer"]'))
  await click(buttonNamed(container, 'Stop')!)
  await waitFor(() => created.length)
  expect(sent?.size).toBe('voice'.length)
  expect(sent?.name).toMatch(/^Recording .*\.webm$/)
  expect(created[0]).toEqual({
    objectId: 'obj_a',
    class: 'Audio',
    embed: '![[Audio/Take.webm]]',
  })
  // The microphone was let go.
  expect(stopped).toBeGreaterThan(0)
})

test('NP-MEDIA-05: the Audio object plays back, and its transcript lands in the body once', async () => {
  restore = installFakeTheorem(
    filesRoutes({
      properties: {
        class: 'Audio',
        body: 'body-audio',
        duration_ms: 20000,
        extracted_text: 'Remember to call the surveyor on Monday.',
      },
    }),
  )
  const client = queries()
  seedNote(client, 'body-audio', 'Voice memo')
  const { container, rerender } = await renderWith(
    client,
    <MediaObjectView
      path="Audio/Take.webm"
      client={fakeWorkspace({ 'Audio/Take.webm': 'voice' }).client}
    />,
  )
  await waitFor(() => container.querySelector('audio[controls]'))
  const body = () => client.getQueryData<Note>(noteKey('body-audio'))!.markdown
  await waitFor(() => body().includes('Remember to call the surveyor'))
  expect(body()).toBe(
    'Voice memo\n\n## Transcript\n\nRemember to call the surveyor on Monday.\n',
  )
  // Opening it again does not write it a second time.
  await rerender(
    <QueryClientProvider client={client}>
      <MediaObjectView
        path="Audio/Take.webm"
        client={fakeWorkspace({ 'Audio/Take.webm': 'voice' }).client}
      />
    </QueryClientProvider>,
  )
  expect(body().match(/surveyor/g)).toHaveLength(1)
})
