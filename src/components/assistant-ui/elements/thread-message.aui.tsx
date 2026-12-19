'use client'

import { UserMessageAttachments } from '@/components/assistant-ui/elements/attachment.aui'
import { File, getFileHref } from '@/components/assistant-ui/elements/file'
import { Image } from '@/components/assistant-ui/elements/image'
import { QuoteBlock } from '@/components/assistant-ui/elements/quote.aui'
import {
  Reasoning,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from '@/components/assistant-ui/elements/reasoning.aui'
import { TooltipIconButton } from '@/components/assistant-ui/elements/tooltip-icon-button'
import { CitationSources } from '@/components/chat/citation-sources'
import { composerSurface } from '@/components/chat/composer'
import { ComposerEditor } from '@/components/chat/composer-editor'
import { ComposerToolTrigger } from '@/components/chat/composer-tools'
import { ReadAloud } from '@/components/chat/read-aloud'
import { ReplyText } from '@/components/chat/response-blocks'
import {
  ResponseDetailsDialog,
  ResponseDetailsItem,
} from '@/components/chat/response-style-details'
import {
  Activity,
  isStandaloneToolCall,
  TheoremToolCall,
} from '@/components/chat/theorem-parts'
import { UserMarkdown } from '@/components/chat/user-markdown'
import { ChatCollapsibleMessage } from '@/components/coss/chat/chat-collapsible-message'
import { FaceSlot } from '@/components/face/face-mark'
import { useLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'
import { Icon } from '@/components/icons'
import { useArrivedLive } from '@/components/motion'
import { Button } from '@/components/ui/button'
import { useSurfaceMaterial } from '@/lib/appearance'
import { appearancePair } from '@/lib/appearance-policy'
import { thingProps } from '@/lib/face/things'
import { messageLabel, messageSurface } from '@/lib/kit/stage'
import { flyFrom, takeLaunch } from '@/lib/motion'
import { useComposerSurface } from '@/lib/surfaces'
import { hasTheoremError } from '@/lib/theorem/message-history'
import { answerBody } from '@/lib/theorem/reviews'
import { useStartThreadFrom } from '@/lib/theorem/thread-tree'
import { cn } from '@/lib/utils'
import {
  ActionBarMorePrimitive,
  ActionBarPrimitive,
  AuiIf,
  BranchPickerPrimitive,
  ComposerPrimitive,
  ErrorPrimitive,
  groupPartByType,
  MessagePrimitive,
  useAuiState,
} from '@assistant-ui/react'
import type {
  FileMessagePartComponent,
  ImageMessagePartComponent,
  TextMessagePartComponent,
} from '@assistant-ui/react'
import { useContext, useLayoutEffect, useMemo, useRef } from 'react'
import type { FC } from 'react'
import {
  ThreadComponentsContext,
  type ThreadGroupPart,
} from './thread-components-context'
import { UnseenDivider } from './unseen-divider.aui'
import { useMessageView } from './view-actions'

const reasoningDuration = (timing: ThreadGroupPart['timing']) =>
  timing?.completedAt === undefined
    ? undefined
    : Math.round((timing.completedAt - timing.startedAt) / 1000)

const defaultGroupBy = groupPartByType({
  reasoning: ['group-chainOfThought', 'group-reasoning'],
  'tool-call': ['group-chainOfThought', 'group-tool'],
  'standalone-tool-call': [],
})

type ThreadGroupKey =
  | 'group-chainOfThought'
  | 'group-reasoning'
  | 'group-tool'
  | 'group-task'
  | 'group-reply'

const WORK_PATH: readonly ThreadGroupKey[] = ['group-chainOfThought']

// Theorem: artifact tools and pending approvals render outside the tool group,
// and a reasoning summary is work like the reasoning it stands in for.
const messageGroupBy = (
  part: Parameters<typeof defaultGroupBy>[0],
  context?: Parameters<typeof defaultGroupBy>[1],
): readonly ThreadGroupKey[] =>
  isStandaloneToolCall(part)
    ? []
    : part.type === 'data' && part.name === 'theorem-reasoning_summary'
      ? WORK_PATH
      : defaultGroupBy(part, context)

const TASK_GROUP_PATH: readonly ThreadGroupKey[] = [
  'group-chainOfThought',
  'group-task',
]

const taskAwareGroupBy = (
  part: Parameters<typeof messageGroupBy>[0],
  context?: Parameters<typeof messageGroupBy>[1],
): readonly ThreadGroupKey[] => {
  const path = messageGroupBy(part, context)
  return part.type === 'tool-call' &&
    part.messages !== undefined &&
    path.length > 0 &&
    !context?.toolUIs?.[part.toolName]?.length
    ? TASK_GROUP_PATH
    : path
}

type GroupBy = typeof taskAwareGroupBy

const REPLY_PATH: readonly ThreadGroupKey[] = ['group-reply']

/** The same grouping with everything that is not work gathered into groups the work pass leaves out. */
const workOnly =
  (groupBy: GroupBy): GroupBy =>
  (part, context) => {
    const path = groupBy(part, context)
    return path.length > 0 ? path : REPLY_PATH
  }

const messageWorkGroupBy = workOnly(messageGroupBy)
const taskAwareWorkGroupBy = workOnly(taskAwareGroupBy)

export const ThreadMessage: FC = () => {
  const { AssistantMessage: AssistantMessageComponent = AssistantMessage } =
    useContext(ThreadComponentsContext)
  const role = useAuiState((s) => s.message.role)
  const isEditing = useAuiState((s) => s.message.composer.isEditing)
  const isSpoken = useAuiState((s) => s.message.metadata.modality === 'voice')

  if (isEditing) return <EditComposer />
  if (isSpoken) return <SpokenMessage />
  if (role === 'user') return <UserMessage />
  return (
    <>
      <UnseenDivider />
      <AssistantMessageComponent />
    </>
  )
}

type VoiceRunPosition = 'single' | 'start' | 'middle' | 'end'

const useVoiceRunPosition = (): VoiceRunPosition =>
  useAuiState((s) => {
    const before =
      s.thread.messages[s.message.index - 1]?.metadata.modality === 'voice'
    const after =
      s.thread.messages[s.message.index + 1]?.metadata.modality === 'voice'
    if (before) return after ? 'middle' : 'end'
    return after ? 'start' : 'single'
  })

const SpokenText: TextMessagePartComponent = ({ text }) => (
  <p className="aui-spoken-message-text m-0">{text}</p>
)

const SpokenMessage: FC = () => {
  const role = useAuiState((s) => s.message.role)
  const position = useVoiceRunPosition()
  const isSpeaking = useAuiState(
    (s) =>
      s.message.role === 'assistant' && s.message.status?.type === 'running',
  )
  const opensExchange = position === 'start' || position === 'single'

  return (
    <MessagePrimitive.Root
      data-slot="aui_spoken-message-root"
      data-role={role}
      data-voice-run={position}
      className={cn(
        'aui-spoken-message bg-muted/40 mx-2 px-3 py-1.5 [contain-intrinsic-size:auto_48px] [content-visibility:auto]',
        position === 'single' && 'rounded-xl py-2',
        position === 'start' && 'rounded-t-xl pt-2',
        position === 'middle' && '-mt-6',
        position === 'end' && '-mt-6 rounded-b-xl pb-2',
      )}
    >
      {opensExchange && (
        <div
          data-slot="aui_spoken-exchange-header"
          className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs"
        >
          <Icon.Microphone className="size-3" />
          <span>Voice conversation</span>
        </div>
      )}
      <div
        data-slot="aui_spoken-message-content"
        className="text-foreground flex items-start gap-2 text-sm leading-relaxed"
      >
        <span className="text-muted-foreground mt-1 shrink-0" aria-hidden>
          {role === 'user' ? (
            <Icon.Microphone className="size-3.5" />
          ) : (
            <Icon.Chat className="size-3.5" />
          )}
        </span>
        <span className="sr-only">
          {role === 'user' ? 'You said' : 'Assistant said'}
        </span>
        <div className="min-w-0 flex-1 wrap-break-word">
          <MessagePrimitive.Parts components={{ Text: SpokenText }} />
          {isSpeaking && (
            <span
              data-slot="aui_spoken-message-indicator"
              role="status"
              className="text-muted-foreground ms-1 animate-pulse font-sans"
              aria-label="Assistant is speaking"
            >
              ●
            </span>
          )}
        </div>
        <SpokenActionBar />
      </div>
    </MessagePrimitive.Root>
  )
}

const SpokenActionBar: FC = () => {
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="always"
      className="aui-spoken-action-bar text-muted-foreground flex shrink-0 gap-1"
    >
      <ActionBarPrimitive.Copy
        render={<TooltipIconButton tooltip="Copy" className="size-6" />}
      >
        <AuiIf condition={(s) => s.message.isCopied}>
          <Icon.Copied className="animate-in fade-in zoom-in-30 -spin-in-20 ease-lift duration-(--duration-lift)" />
        </AuiIf>
        <AuiIf condition={(s) => !s.message.isCopied}>
          <Icon.Copy className="animate-in fade-in zoom-in-75" />
        </AuiIf>
      </ActionBarPrimitive.Copy>
    </ActionBarPrimitive.Root>
  )
}

const MessageError: FC = () => {
  const hasErrorPart = useAuiState((s) => {
    const status = s.message.status
    const error = status?.type === 'incomplete' ? status.error : undefined
    return (
      typeof error === 'string' && hasTheoremError(s.message.content, error)
    )
  })
  if (hasErrorPart) return null
  // A note in the reply's margin, not a filled slab: the header already says
  // the reply did not finish, so the reason only needs to be legible.
  return (
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root
        data-surface-role="status"
        {...appearancePair('error', 'status')}
        className="aui-message-error-root text-error-ink border-error-ink/35 mt-2 border-l-2 py-0.5 pl-3 text-sm"
      >
        <ErrorPrimitive.Message className="aui-message-error-message break-words" />
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  )
}

/**
 * An assistant message's parts. The reply pass draws what the agent said and
 * leaves its reasoning and tool calls out; the work pass draws only those, for
 * the sheet the activity line opens.
 */
const MessageParts: FC<{ work?: boolean }> = ({ work = false }) => {
  const {
    ToolFallback: ToolFallbackComponent = TheoremToolCall,
    ToolGroup,
    ReasoningGroup,
    TaskGroup: TaskGroupComponent,
  } = useContext(ThreadComponentsContext)
  const groupBy = TaskGroupComponent
    ? work
      ? taskAwareWorkGroupBy
      : taskAwareGroupBy
    : work
      ? messageWorkGroupBy
      : messageGroupBy

  return (
    <MessagePrimitive.GroupedParts groupBy={groupBy}>
      {({ part, children }) => {
        switch (part.type) {
          // A group that returns null draws none of its parts.
          case 'group-reply':
            return null
          case 'group-chainOfThought':
            return work ? children : null
          case 'group-task':
            return TaskGroupComponent ? (
              <TaskGroupComponent group={part} />
            ) : null
          case 'group-tool':
            return ToolGroup ? (
              <ToolGroup group={part}>{children}</ToolGroup>
            ) : (
              children
            )
          case 'group-reasoning': {
            if (ReasoningGroup) {
              return <ReasoningGroup group={part}>{children}</ReasoningGroup>
            }
            const running = part.status.type === 'running'
            // Reasoning is drawn on the activity sheet only, which is its frame.
            return (
              <ReasoningRoot
                streaming={running}
                variant="ghost"
                className="mb-1"
              >
                <ReasoningTrigger
                  active={running}
                  duration={reasoningDuration(part.timing)}
                />
                <ReasoningContent aria-busy={running}>
                  <ReasoningText>{children}</ReasoningText>
                </ReasoningContent>
              </ReasoningRoot>
            )
          }
          case 'text':
            return (
              <ReplyText
                partId={(part as { id?: string }).id}
                running={part.status.type === 'running'}
              />
            )
          case 'reasoning':
            return <Reasoning {...part} />
          case 'tool-call':
            return part.toolUI ?? <ToolFallbackComponent {...part} />
          case 'data':
            return part.dataRendererUI
          case 'file':
            return (
              <div data-slot="aui_assistant-message-file" className="py-1">
                <MessageFile {...part} />
              </div>
            )
          case 'image':
            return (
              <div data-slot="aui_assistant-message-image" className="py-1">
                <Image {...part} />
              </div>
            )
          case 'indicator':
            return null
          default:
            return null
        }
      }}
    </MessagePrimitive.GroupedParts>
  )
}

/**
 * An assistant message as the thread shows it: the activity line, by the
 * speaker's name when it has one, then the reply. A delegation panel shows a
 * specialist's run with it.
 */
export const AssistantMessageContent: FC<{ speaker?: string }> = ({
  speaker,
}) => {
  const { TaskGroup, MessageMetadata = Activity } = useContext(
    ThreadComponentsContext,
  )
  const messageId = useAuiState((state) => state.message.id)
  const groupBy = TaskGroup ? taskAwareGroupBy : messageGroupBy
  const parts = useAuiState((s) => s.message.parts)
  const toolUIs = useAuiState((s) => s.tools.toolUIs)
  const hasWork = useMemo(
    () => parts.some((part) => groupBy(part, { toolUIs }).length > 0),
    [groupBy, parts, toolUIs],
  )

  return (
    <div
      data-surface-role="assistant-reading"
      className="appearance-reading-plane"
    >
      <MessageMetadata
        speaker={speaker}
        work={hasWork ? <MessageParts work /> : undefined}
      />
      <div
        data-slot="aui_assistant-message-content"
        data-appearance-part="prose-track"
        data-appearance-id={`${messageId}:prose`}
        data-appearance-recipe="prose"
        {...appearancePair('primary', 'assistant-reading')}
        className="appearance-assistant-prose text-foreground wrap-break-word"
      >
        <MessageParts />
        <CitationSources />
        <MessageError />
      </div>
    </div>
  )
}

/** A mark, then who spoke above what they said, as in docs/plans/evidence/refs/sidebar-compare@2026-11-05.webp. */
/** The agent speaks from the left of the column, under its mark and name. */
const MESSAGE_GRID = 'appearance-message-grid grid'

/** The attributes that make a message a surface Kit can stand on, named and labelled for the agent. */
function useKitSurface() {
  const id = useAuiState((s) => s.message.id)
  const label = useAuiState((s) =>
    messageLabel(
      s.message.role,
      s.message.parts
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join(' '),
    ),
  )
  return {
    'data-kit-perch': messageSurface(id),
    'data-kit-label': label,
    // The same message, named for Theo to be sent to.
    ...thingProps('message', id, { label }),
  }
}

const AssistantMessage: FC = () => {
  const live = useArrivedLive()
  const { MessageActions = AssistantActionBar } = useContext(
    ThreadComponentsContext,
  )
  const surface = useKitSurface()
  const ACTION_BAR_PT = 'pt-1.5'
  // Keep the action bar inside the contained root's paint box, then cancel its reserved space in flow.
  const ACTION_BAR_HEIGHT = `min-h-7.5 ${ACTION_BAR_PT}`

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      {...surface}
      data-role="assistant"
      data-live={live || undefined}
      className={cn(
        MESSAGE_GRID,
        'data-live:animate-in data-live:fade-in data-live:slide-in-from-bottom-3 data-live:ease-settle data-live:duration-(--duration-settle) relative -mb-7.5 pb-7.5',
      )}
    >
      <div
        data-appearance-part="avatar-gutter"
        className="appearance-avatar-gutter"
      >
        <FaceSlot />
      </div>
      <div className="appearance-message-prose min-w-0">
        <AssistantMessageContent speaker="Theorem" />

        <div
          data-slot="aui_assistant-message-footer"
          className={cn(
            'appearance-reading-plane flex items-center',
            ACTION_BAR_HEIGHT,
          )}
        >
          <BranchPicker />
          <MessageActions />
        </div>
        <ResponseDetailsDialog />
      </div>
    </MessagePrimitive.Root>
  )
}

/** Opens a new thread with this conversation's history through this reply. */
const ForkFromMessage: FC = () => {
  const threadId = useAuiState((s) => s.threadListItem.remoteId)
  const messageId = useAuiState((s) => s.message.id)
  const runId = useAuiState((s) => s.message.metadata.custom.theoremRunId)
  const startThread = useStartThreadFrom()
  if (!threadId) return null
  return (
    <ActionBarMorePrimitive.Item
      className="aui-action-bar-more-item hover:bg-hover focus:bg-hover flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none select-none"
      disabled={startThread.isPending}
      onSelect={() =>
        startThread.mutate({
          kind: 'forked',
          threadId,
          at: {
            messageId,
            runId: typeof runId === 'string' ? runId : undefined,
          },
        })
      }
    >
      <Icon.Fork className="size-4" />
      Fork into new thread
    </ActionBarMorePrimitive.Item>
  )
}

/**
 * Saving and expanding a view drawn in this reply. Views carry no chrome of
 * their own, so these sit in the reply's menu, shown only when it has one.
 */
const ViewItems: FC = () => {
  const messageId = useAuiState((s) => s.message.id)
  const view = useMessageView(messageId)
  if (!view) return null
  const item =
    'aui-action-bar-more-item hover:bg-hover focus:bg-hover flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none select-none'
  return (
    <>
      <ActionBarMorePrimitive.Item className={item} onSelect={view.expand}>
        <Icon.Expand className="size-4" />
        Expand view
      </ActionBarMorePrimitive.Item>
      <ActionBarMorePrimitive.Item className={item} onSelect={view.save}>
        <Icon.Artifact className="size-4" />
        Save view as App
      </ActionBarMorePrimitive.Item>
    </>
  )
}

const AssistantActionBar: FC = () => {
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="not-last"
      className={cn(
        'aui-assistant-action-bar-root text-muted-foreground col-start-3 row-start-2 -ms-1 flex gap-1',
        // When a live reply finishes, its actions pop in one after another.
        'in-data-live:[&>*]:animate-in in-data-live:[&>*]:fade-in in-data-live:[&>*]:zoom-in-50 in-data-live:[&>*]:fill-mode-both in-data-live:[&>*]:ease-snap in-data-live:[&>*]:duration-(--duration-snap)',
        'in-data-live:[&>*:nth-child(2)]:[animation-delay:50ms] in-data-live:[&>*:nth-child(3)]:[animation-delay:100ms] in-data-live:[&>*:nth-child(4)]:[animation-delay:150ms]',
      )}
    >
      <ActionBarPrimitive.Copy render={<TooltipIconButton tooltip="Copy" />}>
        <AuiIf condition={(s) => s.message.isCopied}>
          <Icon.Copied className="animate-in fade-in zoom-in-30 -spin-in-20 ease-lift duration-(--duration-lift)" />
        </AuiIf>
        <AuiIf condition={(s) => !s.message.isCopied}>
          <Icon.Copy className="animate-in fade-in zoom-in-75" />
        </AuiIf>
      </ActionBarPrimitive.Copy>
      <ReadAloud />
      <ActionBarPrimitive.Reload
        render={<TooltipIconButton tooltip="Regenerate" />}
      >
        <Icon.Reload />
      </ActionBarPrimitive.Reload>
      <ActionBarMorePrimitive.Root>
        <ActionBarMorePrimitive.Trigger
          render={
            <TooltipIconButton
              tooltip="More"
              className="data-[state=open]:bg-selected"
            />
          }
        >
          <Icon.More />
        </ActionBarMorePrimitive.Trigger>
        <ActionBarMorePrimitive.Content
          side="bottom"
          align="start"
          sideOffset={6}
          className="aui-action-bar-more-content bg-popover text-popover-foreground shadow-popover data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:animate-out data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-[8rem] overflow-hidden rounded-xl border p-1.5"
        >
          <ForkFromMessage />
          <ViewItems />
          <ResponseDetailsItem />
          <ActionBarPrimitive.ExportMarkdown
            render={
              <ActionBarMorePrimitive.Item className="aui-action-bar-more-item hover:bg-hover focus:bg-hover flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none select-none" />
            }
          >
            <Icon.Share className="size-4" />
            Export as Markdown
          </ActionBarPrimitive.ExportMarkdown>
        </ActionBarMorePrimitive.Content>
      </ActionBarMorePrimitive.Root>
    </ActionBarPrimitive.Root>
  )
}

const MessageFile: FileMessagePartComponent = (part) => {
  const image = part.mimeType.toLowerCase().startsWith('image/')
    ? getFileHref(part.data, part.mimeType, part.sourceType)
    : null
  if (!image) return <File {...part} />
  return (
    <Image
      type="image"
      image={image}
      status={part.status}
      {...(part.filename !== undefined && { filename: part.filename })}
    />
  )
}

const UserFilePart: FileMessagePartComponent = (part) => (
  <div data-slot="aui_user-message-file" className="py-1">
    <MessageFile {...part} />
  </div>
)

const UserImagePart: ImageMessagePartComponent = (part) => (
  <div data-slot="aui_user-message-image" className="py-1">
    <Image {...part} />
  </div>
)

const UserMessage: FC = () => {
  const material = useSurfaceMaterial('user-message')
  const contentRef = useRef<HTMLDivElement>(null)
  const surface = useKitSurface()
  // A message just sent from the composer flies up from where it was typed.
  useLayoutEffect(() => {
    const origin = takeLaunch()
    const content = contentRef.current
    if (!origin || !content) return
    // The message starts where the composer's text does, so it rises straight
    // up rather than swinging across.
    const { width } = content.getBoundingClientRect()
    const start = new DOMRect(origin.left, origin.top, width, origin.height)
    void flyFrom(content, start)
  }, [])

  return (
    // The person speaks from the right of the column, across from the agent,
    // on the composer's paper the message rose from: a soft fill with no
    // outline or drop shadow, as Claude's own turns sit, so the reply is the
    // heavier of the two. Keep these earlier turns at their real height:
    // replacing an estimated height while scrolling to response controls can
    // move those controls between pointerdown and click.
    <MessagePrimitive.Root
      data-slot="aui_user-message-root"
      {...surface}
      className="flex flex-col items-end gap-1 ps-[20%] pe-2"
      data-role="user"
    >
      <UserMessageAttachments />
      <div className="aui-user-message-content-wrapper flex max-w-full min-w-0 items-start gap-1">
        <div className="aui-user-action-bar-wrapper pt-1">
          <UserActionBar />
        </div>
        <div
          ref={contentRef}
          data-appearance-part="user-message"
          data-appearance-radius-role="user-message"
          data-surface-role="user-message"
          data-material={material}
          {...appearancePair('primary', 'user-message')}
          className={cn(
            'appearance-surface aui-user-message-content text-ink min-w-0 border px-3.5 py-2 whitespace-pre-wrap wrap-break-word empty:hidden',
            composerSurface(material),
            'border-transparent',
          )}
        >
          <MessagePrimitive.Parts
            components={{
              File: UserFilePart,
              Image: UserImagePart,
              Text: UserTextPart,
              Quote: QuoteBlock,
            }}
          />
        </div>
      </div>
      <BranchPicker data-slot="aui_user-branch-picker" className="px-1" />
    </MessagePrimitive.Root>
  )
}

/**
 * A review's answer has a card naming the review, so the line telling the
 * agent which one stays out of view. A long paste folds after its opening,
 * so the replies around it stay in reach.
 */
const UserTextPart: TextMessagePartComponent = (part) => {
  const answered = useAuiState((s) =>
    s.message.parts.some(
      (part) => part.type === 'data' && part.name === 'theorem-review_answer',
    ),
  )
  const text = answered ? answerBody(part.text) : part.text
  if (!text) return null
  return (
    <ChatCollapsibleMessage
      text={text}
      side="outgoing"
      showMoreLabel="Show more"
      showLessLabel="Show less"
      renderText={(shown) => <UserMarkdown text={shown} />}
    />
  )
}

const UserActionBar: FC = () => {
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="not-last"
      className="aui-user-action-bar-root flex flex-col items-end"
    >
      <ActionBarPrimitive.Edit
        render={
          <TooltipIconButton tooltip="Edit" className="aui-user-action-edit" />
        }
      >
        <Icon.Edit />
      </ActionBarPrimitive.Edit>
    </ActionBarPrimitive.Root>
  )
}

const EditComposer: FC = () => {
  const surface = useComposerSurface()
  const rootRef = useRef<HTMLFormElement>(null)
  useLiquidGlass(rootRef, surface === 'liquid' || surface === 'glass')
  return (
    // No content-visibility here, unlike the message rows: its paint
    // containment would clip the composer's shadow and glow, and only the
    // message being edited renders this.
    <MessagePrimitive.Root
      data-slot="aui_edit-composer-wrapper"
      className="flex flex-col px-2"
    >
      <div className="relative ms-auto w-full max-w-[70%]">
        {surface === 'paper' && (
          <div
            aria-hidden="true"
            className="lift-glow [--glow-radius:var(--composer-radius)]"
          />
        )}
        <ComposerPrimitive.TriggerPopoverRoot>
          <ComposerPrimitive.Root
            ref={rootRef}
            data-surface-role="composer"
            data-material={surface}
            className={cn(
              'appearance-surface aui-edit-composer-root flex w-full cursor-text flex-col rounded-(--composer-radius) border transition-[border-color] duration-100',
              composerSurface(surface === 'glass' ? 'liquid' : surface),
            )}
          >
            <ComposerToolTrigger />
            <ComposerEditor
              label="Edit message"
              className="appearance-reading-plane aui-edit-composer-input w-full"
              autoFocus
            />
            <div className="appearance-reading-plane aui-edit-composer-footer mx-2.5 mb-2.5 flex items-center gap-1.5 self-end">
              <ComposerPrimitive.Cancel
                render={
                  <Button variant="ghost" size="sm" className="h-8 px-3" />
                }
              >
                Cancel
              </ComposerPrimitive.Cancel>
              <ComposerPrimitive.Send
                render={
                  <Button
                    size="sm"
                    className="bg-redwood text-on-redwood hover:bg-redwood-hover h-8 px-3"
                  />
                }
              >
                Send
              </ComposerPrimitive.Send>
            </div>
          </ComposerPrimitive.Root>
        </ComposerPrimitive.TriggerPopoverRoot>
      </div>
    </MessagePrimitive.Root>
  )
}

const BranchPicker: FC<BranchPickerPrimitive.Root.Props> = ({
  className,
  ...rest
}) => {
  return (
    <BranchPickerPrimitive.Root
      hideWhenSingleBranch
      className={cn(
        'aui-branch-picker-root text-muted-foreground -ms-2 me-2 inline-flex items-center text-xs',
        className,
      )}
      {...rest}
    >
      <BranchPickerPrimitive.Previous
        render={<TooltipIconButton tooltip="Previous" />}
      >
        <Icon.Previous />
      </BranchPickerPrimitive.Previous>
      <span className="aui-branch-picker-state font-medium">
        <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
      </span>
      <BranchPickerPrimitive.Next render={<TooltipIconButton tooltip="Next" />}>
        <Icon.Next />
      </BranchPickerPrimitive.Next>
    </BranchPickerPrimitive.Root>
  )
}
