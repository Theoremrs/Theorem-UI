import type {
  MessagePrimitive,
  ToolCallMessagePartComponent,
} from '@assistant-ui/react'
import { createContext } from 'react'
import type { ComponentType, PropsWithChildren, ReactNode } from 'react'

export type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart

/**
 * Optional component overrides for the thread. `AssistantMessage` replaces
 * the whole message; the remaining slots override how the
 * assistant message renders tool calls and part groups. Tool UIs registered
 * by name (toolkit `render`, `useAssistantDataUI`) take precedence over
 * `ToolFallback`. Reasoning and grouped tool calls draw on the sheet the
 * activity line opens (`Activity`), not in the reply.
 * When `TaskGroup` is set, tool calls that carry a nested
 * conversation and have no registered UI render through it instead of the
 * tool group; without it they render like any other tool call.
 */
export type ThreadComponents = {
  AssistantMessage?: ComponentType | undefined
  ToolFallback?: ToolCallMessagePartComponent | undefined
  ToolGroup?:
    | ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>>
    | undefined
  ReasoningGroup?:
    | ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>>
    | undefined
  TaskGroup?: ComponentType<{ group: ThreadGroupPart }> | undefined
  MessageMetadata?: ComponentType<{
    speaker?: string | undefined
    work?: ReactNode
  }>
  MessageActions?: ComponentType
}

export const EMPTY_COMPONENTS: ThreadComponents = {}

export const ThreadComponentsContext =
  createContext<ThreadComponents>(EMPTY_COMPONENTS)
