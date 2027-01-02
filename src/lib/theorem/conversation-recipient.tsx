import { useAui, useAuiState } from '@assistant-ui/react'
import type { AssistantClient } from '@assistant-ui/react'
import { createContext, useContext, useLayoutEffect } from 'react'
import type { ReactNode } from 'react'
import { useComposerReferences } from '@/components/chat/composer-references'
import {
  agentName,
  canChooseAgent,
  chosenAgentId,
  recipientAvailable,
  recipientDraftKey,
  useChosenAgent,
  useOrganizationAgents,
} from './organization-agents'

type ComposerMethods = AssistantClient['composer']
type Draft = Pick<
  ReturnType<ComposerMethods['getState']>,
  'text' | 'quote' | 'attachments'
>
const saved = new Map<string, Draft>()

/** Drops the drafts set aside for every recipient of one conversation. */
export function dropSetAsideDrafts(conversation: string) {
  for (const key of [...saved.keys()])
    if (key.startsWith(`[${JSON.stringify(conversation)},`)) saved.delete(key)
}

function canSwitchDraft({
  dictation,
  submission,
  attachments,
  inTransit,
  queue,
}: ReturnType<ComposerMethods['getState']>) {
  return (
    !dictation &&
    !submission &&
    !inTransit?.length &&
    !queue.length &&
    attachments.every((file) => file.status.type === 'complete')
  )
}

/** The runtime owns the active draft; only drafts put aside need another slot. */
export function changeRecipient(
  composer: Pick<
    ComposerMethods,
    'getState' | 'setText' | 'setQuote' | 'clearAttachments' | 'addAttachment'
  >,
  conversation: string,
  next: string | null,
  local = conversation,
) {
  const state = useChosenAgent.getState()
  const previous =
    chosenAgentId(state, conversation) ?? chosenAgentId(state, local)
  if (previous === next) return true
  const draft = composer.getState()
  if (!canChooseAgent(state, next) || !canSwitchDraft(draft)) return false
  const { text, attachments, quote } = draft
  const from = recipientDraftKey(local, previous)
  const to = recipientDraftKey(local, next)
  const restored = saved.get(to)
  if (text || quote || attachments.length)
    saved.set(from, { text, quote, attachments })
  else saved.delete(from)
  saved.delete(to)
  void composer.clearAttachments()
  composer.setQuote(restored?.quote)
  composer.setText(restored?.text ?? '')
  for (const file of restored?.attachments ?? []) {
    if (file.status.type === 'complete' && file.content) {
      void composer.addAttachment({ ...file, content: file.content })
    }
  }
  useComposerReferences.getState().activateDraft(to)
  state.adopt(local, conversation)
  state.choose(next, conversation)
  return true
}

type RecipientControl = {
  selected: string | null
  name: string | undefined
  draftKey: string
  available: boolean
  canChoose: boolean
  choose: (agentId: string | null) => boolean
}

const RecipientContext = createContext<RecipientControl | null>(null)
export const useConversationRecipient = () => useContext(RecipientContext)

export function ConversationRecipientProvider({
  children,
}: {
  children: ReactNode
}) {
  const aui = useAui()
  // The local id stays stable when the thread receives its first durable id.
  const local = useAuiState((s) => s.threadListItem.id)
  const conversation = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  )
  const selected = useChosenAgent(
    (s) => chosenAgentId(s, conversation) ?? chosenAgentId(s, local),
  )
  const key = useChosenAgent((s) =>
    s.recipients[conversation] ? conversation : local,
  )
  const available = useChosenAgent((s) => recipientAvailable(s, key))
  const agents = useOrganizationAgents()
  const roster = agents.data?.served ? agents.data.agents : undefined
  const agent = roster?.find((entry) =>
    selected ? entry.agent_id === selected : entry.primary,
  )
  const draftKey = recipientDraftKey(local, selected)
  const canChoose = useAuiState(
    (s) => !s.thread.isRunning && canSwitchDraft(s.composer),
  )
  useLayoutEffect(() => {
    useComposerReferences.getState().activateDraft(draftKey)
  }, [draftKey])

  return (
    <RecipientContext.Provider
      value={{
        selected,
        name: agent ? agentName(agent) : (selected ?? undefined),
        draftKey,
        available,
        canChoose,
        choose: (next) => {
          const item = aui.threadListItem.getState()
          if (item.id !== local || aui.thread().getState().isRunning)
            return false
          return changeRecipient(
            aui.composer,
            item.remoteId ?? item.id,
            next,
            local,
          )
        },
      }}
    >
      {children}
    </RecipientContext.Provider>
  )
}
