// SOURCING: none — thin mapping from the wire's conversation effects to ./conversation (the owner), and its snapshots to the wire's conversationSnapshot message; the one conversion here is an attachment reference into the complete attachment the runtime appends
import { refusal, reply } from '../port'
import type { Of, OwnerPort } from '../port'
import type { AttachmentRef, HostMessage, ResourceRef } from '../wire'
import { sessionWatch } from '../agent/sessions'
import type { SessionState, SessionWatch } from '../agent/sessions'
import {
  attachmentsMessage,
  modelsMessage,
  snapshotMessage,
} from './conversation'
import type {
  Conversation,
  ConversationSnapshot,
  SideChat,
} from './conversation'

export type AgentSideChatStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
> & {
  readonly length?: number
  key?: (index: number) => string | null
}

/** Per-account storage prefix for side chats opened by an agent in this browser. */
export const AGENT_SIDE_CHATS_KEY_PREFIX = 'theorem.workbench.agentSideChats.1:'
/** Maximum number of agent-opened side chat ids kept per account (newest first). */
export const MAX_AGENT_SIDE_CHATS = 200

const agentSideChatsKey = (account: string) =>
  `${AGENT_SIDE_CHATS_KEY_PREFIX}${account}`

const defaultBrowserStorage = (): AgentSideChatStorage | undefined => {
  try {
    return typeof globalThis.localStorage !== 'undefined'
      ? globalThis.localStorage
      : undefined
  } catch {
    return undefined
  }
}

/** Drops the stored list of agent-opened side chats for one account (or all accounts when omitted). */
export function clearAgentSideChats(
  account?: string,
  storage: AgentSideChatStorage | undefined = defaultBrowserStorage(),
): void {
  if (!storage) return
  try {
    if (account !== undefined) {
      if (account) storage.removeItem(agentSideChatsKey(account))
      return
    }
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      const keys: string[] = []
      for (let i = 0; i < storage.length; i += 1) {
        const k = storage.key(i)
        if (k && k.startsWith(AGENT_SIDE_CHATS_KEY_PREFIX)) keys.push(k)
      }
      for (const k of keys) storage.removeItem(k)
    }
  } catch {
    // Storage disabled or unavailable.
  }
}

export interface ConversationPortOptions {
  conversation: Conversation
  /** The project the conversation belongs to: the wire names a conversation by project and thread. */
  project: string
  /** Signed-in account id used to scope persisted agent-opened side chat marks in this browser. */
  account?: string
  /** Browser storage for per-account agent-opened side chat marks. Defaults to `localStorage`. */
  storage?: AgentSideChatStorage
  /** Watches the side chats an agent run acted on; the page's one watch unless a test gives its own. */
  sessions?: SessionWatch
}

/** A side chat's run state, as the session watch reads it. */
function sessionState(
  run: ConversationSnapshot['run'],
): [SessionState, string?] | undefined {
  switch (run.state) {
    case 'streaming':
      return ['working']
    case 'waiting_approval':
      return ['waiting']
    case 'idle':
      return ['finished']
    case 'stopped':
      return ['stopped']
    case 'failed':
      return ['failed', run.error]
  }
}

const SIDE_CHAT = 'the side chat'

/** The thread a conversation resource names, which makes an action drawn against another thread stale. */
const threadOf = (resource: ResourceRef): string | undefined =>
  resource.type === 'conversation' ? resource.thread : undefined

/** What the runtime appends for a file the attachment service already holds. */
const attachment = ({ id, name, contentType }: AttachmentRef) => ({
  id,
  type: contentType?.startsWith('image/')
    ? ('image' as const)
    : ('document' as const),
  name,
  ...(contentType ? { contentType } : {}),
  status: { type: 'complete' as const },
  content: [],
})

export function createConversationPort({
  conversation,
  project,
  account,
  storage = defaultBrowserStorage(),
  sessions = sessionWatch,
}: ConversationPortOptions): OwnerPort<Of<'conversation'>> & {
  /** The side chats open now: a side chat's id is the one `conversationSideOpened` gave. */
  sideChats: Conversation['sideChats']
  /** Whether side chats can be created here; the adapter grants `conversation.side` on it. */
  canSideChat: boolean
  /** Whether branches can be selected here; the adapter grants `conversation.branch` on it. */
  canSwitchBranch: boolean
  /** Whether files can be attached to the draft; the adapter grants `conversation.attach` on it. */
  canAttach: boolean
  /** Whether a model and an effort can be picked; the adapter grants `conversation.model` on it. */
  canPickModel: boolean
  /** Adds pasted or dropped files to the draft, the way the file chooser's are added. */
  addFiles: Conversation['addFiles']
  /** Drops this account's browser-stored agent side-chat marks on sign-out. */
  clearStoredMarks: () => void
} {
  /** Side chats by the id announced when they opened; that id never changes, whatever the thread behind it is called. */
  const sides = new Map<string, { chat: SideChat; stop: () => void }>()
  /**
   * Side chats opened by `code.start` whose first agent message has not yet
   * been accepted. Kept in memory only: written to per-account browser storage
   * once that first message is accepted, and forgotten if closed first.
   */
  const pendingCodeStarts = new Set<string>()
  const mainId = () => conversation.snapshot().conversationId
  const listeners = new Set<(message: HostMessage) => void>()
  /** Fallback in-memory list when no account or storage is available or writable. */
  let memoryAgentChats: string[] = []
  let storageWritable = true
  const storageKey = account ? agentSideChatsKey(account) : undefined

  const readAgentChats = (): string[] => {
    if (!storageKey || !storage || !storageWritable) return memoryAgentChats
    try {
      const raw = storage.getItem(storageKey)
      if (!raw) return []
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      const seen = new Set<string>()
      const valid: string[] = []
      for (const entry of parsed) {
        if (typeof entry === 'string' && entry.length > 0 && !seen.has(entry)) {
          seen.add(entry)
          valid.push(entry)
          if (valid.length >= MAX_AGENT_SIDE_CHATS) break
        }
      }
      return valid
    } catch {
      return []
    }
  }

  const writeAgentChats = (ids: string[]) => {
    const trimmed = ids.slice(0, MAX_AGENT_SIDE_CHATS)
    memoryAgentChats = trimmed
    if (!storageKey || !storage) return
    try {
      if (trimmed.length) storage.setItem(storageKey, JSON.stringify(trimmed))
      else storage.removeItem(storageKey)
      storageWritable = true
    } catch {
      // Storage disabled, full, or unavailable: keep marks in memory for this session.
      storageWritable = false
    }
  }

  const hasAgentChat = (id: string | undefined): boolean =>
    Boolean(id && readAgentChats().includes(id))

  const threadIdOfSide = (id: string): string | undefined =>
    conversation.sideChats().find((entry) => entry.conversationId === id)
      ?.threadId

  /** Keep one storage entry per side chat, preferring its durable thread id when known. */
  const recordAgentChat = (id: string, previousId?: string) => {
    const key = threadIdOfSide(id) ?? id
    if (!key) return
    const next = [
      key,
      ...readAgentChats().filter(
        (entry) => entry !== key && entry !== id && entry !== previousId,
      ),
    ]
    writeAgentChats(next)
  }

  const isMarkedAgentSideChat = (id: string): boolean => {
    const stored = threadIdOfSide(id)
    if (stored && hasAgentChat(stored)) return true
    if (hasAgentChat(id)) {
      if (stored && stored !== id) recordAgentChat(stored, id)
      return true
    }
    return false
  }

  const isCodingAgentSideChat = (id: string): boolean =>
    pendingCodeStarts.has(id) || isMarkedAgentSideChat(id)

  /** A side chat's snapshot, named by its announced id and carrying its own revision sequence. */
  const sideMessage = (id: string, snapshot: ConversationSnapshot) =>
    snapshotMessage(project, {
      ...snapshot,
      conversationId: id,
      codingAgent: isCodingAgentSideChat(id),
    })

  const emit = (message: HostMessage) => {
    for (const listener of [...listeners]) listener(message)
  }

  const emitOpenSideSnapshots = () => {
    for (const [id, { chat }] of sides)
      emit(sideMessage(id, chat.conversation.snapshot()))
  }

  return {
    sideChats: () => conversation.sideChats(),
    canSideChat: conversation.canSideChat,
    canSwitchBranch: conversation.canSwitchBranch,
    canAttach: conversation.canAttach,
    canPickModel: conversation.canPickModel,
    addFiles: (files) => conversation.addFiles(files),
    clearStoredMarks: () => {
      pendingCodeStarts.clear()
      memoryAgentChats = []
      storageWritable = true
      if (account) clearAgentSideChats(account, storage)
      emitOpenSideSnapshots()
    },

    async perform(effect, requestId) {
      const thread = threadOf(effect.resource)
      const side = thread === undefined ? undefined : sides.get(thread)
      /** The conversation the effect's resource names. A side chat's own owner sees no id: this lookup is the check. */
      const target = side ? side.chat.conversation : conversation
      const request = {
        requestId,
        ...(!side && thread ? { conversationId: thread } : {}),
      }
      const opened = ({ conversationId: id }: { conversationId: string }) => ({
        value: { type: 'conversationOpened', conversationId: id } as const,
      })
      const sent = ({
        clientMessageId,
        messageId,
      }: {
        clientMessageId: string
        messageId?: string
      }) => ({
        value: {
          type: 'conversationSent',
          clientMessageId,
          ...(messageId ? { messageId } : {}),
        } as const,
      })

      switch (effect.kind) {
        case 'conversationSideChat': {
          const done = await conversation.sideChat({
            requestId,
            ...(effect.payload.scope ? { scope: effect.payload.scope } : {}),
            ...(effect.payload.reopen ? { reopen: effect.payload.reopen } : {}),
          })
          if (done.outcome !== 'accepted') return reply(done)
          const chat = done.value
          const id = chat.conversationId
          const openedByCodeStart =
            effect.actor?.type === 'agent' &&
            effect.payload.codingAgent === true &&
            !effect.payload.reopen
          if (openedByCodeStart) pendingCodeStarts.add(id)
          const codingAgent =
            openedByCodeStart ||
            hasAgentChat(effect.payload.reopen) ||
            isMarkedAgentSideChat(id)
          const stopSnapshots = chat.conversation.subscribe((snapshot) => {
            emit(sideMessage(id, snapshot))
            const state = sessionState(snapshot.run)
            if (state) sessions.observe(id, ...state)
          })
          const stopModels = chat.conversation.onModels((state) =>
            emit(modelsMessage(project, id, state)),
          )
          // A side chat's run ends claims the way a main turn's does.
          const stopEnded = chat.conversation.onRunsEnded((runs) =>
            emit({ type: 'runsEnded', runs }),
          )
          const stop = () => {
            stopSnapshots()
            stopModels()
            stopEnded()
          }
          sides.set(id, { chat, stop })
          emit(sideMessage(id, chat.conversation.snapshot()))
          return {
            outcome: 'accepted',
            value: {
              type: 'conversationSideOpened',
              conversationId: id,
              ...(codingAgent ? { codingAgent: true } : {}),
            },
          }
        }
        case 'conversationSideList':
          return {
            outcome: 'accepted',
            value: {
              type: 'conversationSideList',
              chats: conversation.sideChats(),
            },
          }
        case 'conversationSideClose': {
          if (!side)
            return refusal(
              'unknown_conversation',
              `No side chat ${thread ?? ''} is open`,
            )
          pendingCodeStarts.delete(thread!)
          side.stop()
          side.chat.close()
          sides.delete(thread!)
          sessions.forget(thread!)
          return { outcome: 'accepted' }
        }
        case 'conversationCreate':
        case 'conversationSwitch':
        case 'conversationSwitchBranch':
          if (side)
            return refusal(
              'side_chat',
              'A side chat keeps its own thread; open another side chat instead',
            )
          break
        default:
          if (thread === undefined)
            return refusal(
              'wrong_resource',
              'A conversation effect needs a conversation resource',
            )
      }

      switch (effect.kind) {
        case 'conversationCreate':
          // A new conversation replaces the one the effect was drawn against.
          return reply(await conversation.create({ requestId }), opened)
        case 'conversationSwitch':
          return reply(
            await conversation.switchTo({
              requestId,
              threadId: effect.payload.threadId,
              ...(effect.payload.projectId
                ? { projectId: effect.payload.projectId }
                : {}),
            }),
            opened,
          )
        case 'conversationSwitchBranch':
          return reply(
            await conversation.switchBranch({
              requestId,
              ...(thread ? { conversationId: thread } : {}),
              threadId: effect.payload.threadId,
              branchId: effect.payload.branchId,
            }),
            opened,
          )
        case 'conversationSend': {
          if (side && effect.actor?.type === 'agent') {
            if (!isCodingAgentSideChat(thread!)) {
              emit(sideMessage(thread!, side.chat.conversation.snapshot()))
              return refusal(
                'unavailable',
                'code.send only sends to a side chat started with code.start.',
              )
            }
          }
          const { clientMessageId, text, attachments, references, draftKey } =
            effect.payload
          // An id the draft holds is sent from the draft; any other names a file already uploaded.
          const draft = new Set(target.attachments().map(({ id }) => id))
          const named = attachments.filter(({ id }) => draft.has(id))
          const uploaded = attachments.filter(({ id }) => !draft.has(id))
          const done = await target.send({
            ...request,
            clientMessageId,
            text,
            ...(draftKey !== undefined ? { draftKey } : {}),
            ...(uploaded.length
              ? { attachments: uploaded.map(attachment) }
              : {}),
            ...(named.length ? { draftIds: named.map(({ id }) => id) } : {}),
            ...(references?.length ? { references } : {}),
          })
          if (
            done.outcome === 'accepted' &&
            side &&
            effect.actor?.type === 'agent'
          ) {
            if (pendingCodeStarts.delete(thread!)) {
              recordAgentChat(thread!)
            }
            sessions.acted(thread!, effect.actor.runId, SIDE_CHAT)
          }
          return reply(done, sent)
        }
        case 'conversationAttachPick':
          return reply(await target.attachPick(request))
        case 'conversationAttachRemove':
          return reply(
            await target.removeAttachment({
              ...request,
              id: effect.payload.id,
            }),
          )
        case 'conversationModels':
          return reply(await target.models(request))
        case 'conversationSetModel':
          return reply(
            await target.setModel({ ...request, ref: effect.payload.ref }),
          )
        case 'conversationSetEffort':
          return reply(
            await target.setEffort({ ...request, level: effect.payload.level }),
          )
        case 'conversationInput': {
          if (side && effect.actor?.type === 'agent') {
            if (!isMarkedAgentSideChat(thread!)) {
              emit(sideMessage(thread!, side.chat.conversation.snapshot()))
              return refusal(
                'unavailable',
                'code.send only sends to a side chat started with code.start.',
              )
            }
          }
          const done = await target.input({ ...request, ...effect.payload })
          if (
            done.outcome === 'accepted' &&
            side &&
            effect.actor?.type === 'agent'
          ) {
            sessions.acted(thread!, effect.actor.runId, SIDE_CHAT)
          }
          return reply(done, sent)
        }
        case 'conversationDismissInput':
          return reply(await target.dismissInput({ ...request, ...effect.payload }))
        case 'conversationCancel': {
          if (side && effect.actor?.type === 'agent') {
            if (!isMarkedAgentSideChat(thread!)) {
              emit(sideMessage(thread!, side.chat.conversation.snapshot()))
              return refusal(
                'unavailable',
                'code.stop only stops a side chat started with code.start.',
              )
            }
          }
          const done = await target.stop({ ...request, ...effect.payload })
          if (
            done.outcome === 'accepted' &&
            side &&
            effect.actor?.type === 'agent'
          ) {
            sessions.acted(thread!, effect.actor.runId, SIDE_CHAT)
          }
          return reply(done, ({ runId }) => ({
            value: {
              type: 'conversationStopped',
              ...(runId ? { runId } : {}),
            },
          }))
        }
        case 'conversationRetry':
          return reply(
            await target.retry({ ...request, ...effect.payload }),
            ({ messageId }) => ({
              value: { type: 'conversationRetried', messageId },
            }),
          )
        case 'conversationEdit':
          return reply(
            await target.edit({ ...request, ...effect.payload }),
            sent,
          )
        case 'conversationApproval': {
          const { runId, approvalId, decision } = effect.payload
          return reply(
            await target.approve({
              ...request,
              runId,
              approvalId,
              decision,
              actor: { type: 'human' },
            }),
            ({ approvalId: id }) => ({
              value: { type: 'conversationApproved', approvalId: id },
            }),
          )
        }
        default:
          return refusal('unrouted_effect', 'No conversation owner call')
      }
    },

    subscribe(listener) {
      listeners.add(listener)
      listener(snapshotMessage(project, conversation.snapshot()))
      for (const [id, { chat }] of sides)
        listener(sideMessage(id, chat.conversation.snapshot()))
      const off = conversation.subscribe((snapshot) =>
        listener(snapshotMessage(project, snapshot)),
      )
      const offAttachments = conversation.onAttachments((attachments) =>
        listener(attachmentsMessage(project, mainId(), attachments)),
      )
      const offModels = conversation.onModels((state) =>
        listener(modelsMessage(project, mainId(), state)),
      )
      // The core follows these runs' edits; it hears the set once on connect and again each time it changes.
      const followed = (runs: string[]) =>
        listener({ type: 'followedRuns', runs })
      followed(conversation.followedRuns())
      const offRuns = conversation.onFollowedRuns(followed)
      // Runs seen to finish end their terminal input claims (Gate 0 decision 1).
      const offEnded = conversation.onRunsEnded((runs) =>
        listener({ type: 'runsEnded', runs }),
      )
      const onStorage = (event: StorageEvent) => {
        if (event.key !== null && event.key !== storageKey) return
        let cleared = false
        try {
          cleared = Boolean(storageKey && !storage?.getItem(storageKey))
        } catch {
          cleared = true
        }
        if (cleared) {
          pendingCodeStarts.clear()
          memoryAgentChats = []
          storageWritable = true
        }
        emitOpenSideSnapshots()
      }
      const listeningStorage =
        Boolean(storageKey) && typeof window !== 'undefined'
      if (listeningStorage) window.addEventListener('storage', onStorage)
      return () => {
        listeners.delete(listener)
        if (listeningStorage) window.removeEventListener('storage', onStorage)
        off()
        offAttachments()
        offModels()
        offRuns()
        offEnded()
      }
    },
  }
}
