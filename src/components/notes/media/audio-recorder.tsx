// SOURCING: the browser's MediaRecorder and getUserMedia (no package: the platform records, and Theorem transcribes after the upload), lib/theorem/notes-index/media (the upload as an Audio object), @tanstack/react-query for the upload.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { createMediaObject } from '@/lib/theorem/notes-index/media'
import type { MediaObject } from '@/lib/theorem/notes-index/media'
import { invalidateNotesIndex } from '@/lib/theorem/notes-index/links'

/**
 * The containers MediaRecorder writes, in the order this app would rather have
 * them: the ones a catalog model can transcribe first (AAC in MP4 in Chrome and
 * Safari, Ogg Opus in Firefox); WebM, which the chat API does not take, last.
 */
const TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/webm;codecs=opus',
  'audio/webm',
]

const recordingName = (type: string, at: Date) =>
  `Recording ${at.toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')}.${type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'}`

export type Recorder = {
  state: 'idle' | 'recording' | 'saving'
  /** Whole seconds recorded so far. */
  seconds: number
  error?: string
  start: () => Promise<void>
  stop: () => void
}

/**
 * Records the microphone and, on stop, uploads the take as an Audio object.
 * Theorem's ingest then writes the transcript onto the object.
 */
export function useAudioRecorder(
  onCreated: (object: MediaObject) => void,
): Recorder {
  const queryClient = useQueryClient()
  const recorder = useRef<MediaRecorder | undefined>(undefined)
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string>()
  const upload = useMutation({
    mutationFn: createMediaObject,
    onSuccess: (object) => {
      void invalidateNotesIndex(queryClient)
      onCreated(object)
    },
    onError: (failure) => setError(failure.message),
  })

  useEffect(() => {
    if (!recording) return
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [recording])

  useEffect(
    () => () => {
      recorder.current?.stream.getTracks().forEach((track) => track.stop())
    },
    [],
  )

  const start = async () => {
    setError(undefined)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
      const next = new MediaRecorder(stream, type ? { mimeType: type } : {})
      const chunks: Blob[] = []
      next.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      next.onstop = () => {
        stream.getTracks().forEach((track) => track.stop())
        const mime = next.mimeType || type || 'audio/webm'
        const blob = new Blob(chunks, { type: mime })
        upload.mutate(
          new File([blob], recordingName(mime, new Date()), { type: mime }),
        )
      }
      recorder.current = next
      setSeconds(0)
      next.start()
      setRecording(true)
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Recording did not start.',
      )
    }
  }
  const stop = () => {
    recorder.current?.stop()
    setRecording(false)
  }
  return {
    state: recording ? 'recording' : upload.isPending ? 'saving' : 'idle',
    seconds,
    error,
    start,
    stop,
  }
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** Record, with the time running while it does; stopping makes the Audio object. */
export function RecordAudio({
  onCreated,
}: {
  onCreated: (object: MediaObject) => void
}) {
  const recorder = useAudioRecorder(onCreated)
  return (
    <span className="inline-flex items-center gap-2 text-xs">
      <button
        type="button"
        aria-label={
          recorder.state === 'recording' ? 'Stop recording' : 'Record audio'
        }
        disabled={recorder.state === 'saving'}
        data-recording={recorder.state === 'recording' || undefined}
        className="rounded-md border border-separator px-2 py-1 data-recording:text-red-600"
        onClick={() =>
          recorder.state === 'recording'
            ? recorder.stop()
            : void recorder.start()
        }
      >
        {recorder.state === 'recording' ? 'Stop' : 'Record'}
      </button>
      {recorder.state === 'recording' && (
        <span role="timer" className="tabular-nums text-ink-faint">
          {clock(recorder.seconds)}
        </span>
      )}
      {recorder.state === 'saving' && (
        <span className="text-ink-faint">Saving…</span>
      )}
      {recorder.error && (
        <span role="alert" className="text-red-600">
          {recorder.error}
        </span>
      )}
    </span>
  )
}
