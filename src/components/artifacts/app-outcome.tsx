// SOURCING: hand-roll — one sentence per failed call, derived from the message's
// own progress parts; no library models it.
//
// The progress line sits with a reply's other work, behind "Details". What did
// not happen to someone's app is said in the reply itself.
import { useAuiState } from '@assistant-ui/react'
import { useMemo } from 'react'
import {
  lostContact,
  progressParts,
  progressState,
  revisedAfter,
  superseded,
  useStaleCalls,
} from './tool-progress'
import type { ContentPart, ProgressState, ToolProgress } from './tool-progress'

type Failed = Extract<
  ProgressState,
  'refused' | 'interrupted' | 'unsaved' | 'unknown'
>

const failed = (state: ProgressState): state is Failed =>
  state === 'refused' ||
  state === 'interrupted' ||
  state === 'unsaved' ||
  state === 'unknown'

// Each sentence is about one attempt, not about how the App now stands.
function sentence(
  { toolName, title, documentId }: ToolProgress,
  state: Failed,
  revised: boolean,
) {
  if (toolName === 'patch_app') {
    if (state === 'unknown')
      return `The connection was lost during an update to ${title ?? 'an app'}. Whether it was saved is unknown.`
    if (state === 'unsaved')
      return title
        ? `No update was saved from this draft of ${title}.`
        : 'No update was saved from this draft.'
    const what = {
      refused: 'was not applied',
      interrupted: 'stopped before it finished',
    }[state]
    const update = `One update to ${title ?? 'an app'} ${what}.`
    // Without a document there is no telling which App it would have changed.
    // Nor how it stands if another update of this reply did go through.
    return documentId && !revised
      ? `${update} The previous version is unchanged.`
      : update
  }
  const app = title ?? 'an app'
  return {
    refused: `One attempt at ${app} was not accepted, so nothing was saved from it.`,
    interrupted: `One attempt at ${app} stopped before it finished. Nothing was saved from it.`,
    unsaved: title
      ? `No app was saved from this draft of ${title}.`
      : 'No app was saved from this draft.',
    unknown: `The connection was lost before ${title ?? 'the app'} finished. Whether it was saved is unknown.`,
  }[state]
}

export function AppOutcome() {
  const id = useAuiState((s) => s.message.id)
  const content = useAuiState(
    (s) => s.message.content as ReadonlyArray<ContentPart>,
  )
  const live = useAuiState(
    (s) =>
      s.message.status?.type === 'running' ||
      s.message.status?.type === 'requires-action',
  )
  const lost = useAuiState((s) => lostContact(s.message))
  const stale = useStaleCalls(id, content)
  const lines = useMemo(
    () =>
      progressParts(content).flatMap(({ progress, index }) => {
        const state = progressState(content, progress, index, live, stale, lost)
        return failed(state) && !superseded(content, { progress, index })
          ? [
              {
                id: progress.partId,
                state,
                text: sentence(
                  progress,
                  state,
                  revisedAfter(content, progress),
                ),
              },
            ]
          : []
      }),
    [content, live, stale, lost],
  )
  return lines.map((line) => (
    <p
      key={line.id}
      data-slot="app-outcome"
      data-state={line.state}
      className="my-1 rounded-md border border-separator px-2.5 py-1.5 text-sm text-error-ink"
    >
      {line.text}
    </p>
  ))
}
