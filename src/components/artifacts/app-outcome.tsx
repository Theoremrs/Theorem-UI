// SOURCING: hand-roll — one sentence per failed call, derived from the message's
// own progress parts; no library models it.
//
// The progress line sits with a reply's other work, behind "Details". What did
// not happen to someone's app is said in the reply itself.
import { useAuiState } from '@assistant-ui/react'
import { useMemo } from 'react'
import { progressParts, progressState, useStaleCalls } from './tool-progress'
import type { ContentPart, ProgressState, ToolProgress } from './tool-progress'

type Failed = Extract<ProgressState, 'refused' | 'interrupted' | 'unsaved'>

const failed = (state: ProgressState): state is Failed =>
  state === 'refused' || state === 'interrupted' || state === 'unsaved'

function sentence({ toolName, title }: ToolProgress, state: Failed) {
  if (toolName === 'patch_app') {
    if (state === 'unsaved')
      return title
        ? `No update to ${title} was saved from this draft.`
        : 'No update was saved from this draft.'
    const update = `The update to ${title ?? 'the app'}`
    const what = {
      refused: 'was not applied',
      interrupted: 'stopped before it finished',
    }[state]
    return `${update} ${what}. The previous version is unchanged.`
  }
  const app = title ?? 'The app'
  return {
    refused: `${app} was not accepted, so it was not saved.`,
    interrupted: `${app} stopped before it finished. It was not saved.`,
    unsaved: title
      ? `No app was saved from the draft of ${title}.`
      : 'No app was saved from this draft.',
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
  const stale = useStaleCalls(id, content)
  const lines = useMemo(
    () =>
      progressParts(content).flatMap(({ progress, index }) => {
        const state = progressState(content, progress, index, live, stale)
        return failed(state)
          ? [{ id: progress.partId, state, text: sentence(progress, state) }]
          : []
      }),
    [content, live, stale],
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
