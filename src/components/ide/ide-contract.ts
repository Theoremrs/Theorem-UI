// SOURCING: none — native Theorem Terminal IDE shell contract types (decoupled from retired Theia extension).
import type { TheoremContextReference, TheoremLocation } from '@theoremharness/sdk'

export const IDE_TOKENS = [
  'sheet-from',
  'sheet-to',
  'ink',
  'ink-muted',
  'ink-faint',
  'line-control',
  'line-separator',
  'popover',
  'surface-hover',
  'surface-selected',
  'focus',
  'redwood',
  'redwood-hover',
  'on-redwood',
  'error-ink',
  'error-container',
  'attention',
  'ochre-ink',
  'ochre-container',
  'teal-ink',
  'teal-container',
  'term-bg',
  'term-ink',
  'term-bright',
] as const
export type IdeToken = (typeof IDE_TOKENS)[number]

export interface IdeTheme {
  dark: boolean
  palette?: string
  tokens: Partial<Record<IdeToken, string>>
}

export type IdeFileLocation = TheoremLocation & {
  resource: Extract<TheoremLocation['resource'], { kind: 'file' }>
}

export type IdeFileReference = Omit<TheoremContextReference, 'location'> & {
  location: IdeFileLocation
}

export interface RevealOptions {
  preserveFocus?: boolean
  preview?: boolean
}

export interface DelegationChanges {
  runId: string
  delegationId: string
  path?: string
}

export interface ChatApproval {
  runId: string
  approvalId: string
  toolCallId: string
  summary: string
  approved?: boolean
  settled?: { reason?: string }
  options: { optionId: string; name: string; kind: string }[]
}

export type ChatPart =
  | { type: 'text' | 'reasoning'; text: string }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      argsText: string
      result?: unknown
      isError?: boolean
      approval?: ChatApproval
    }
  | { type: 'data'; name: string; data: unknown }

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  parts: ChatPart[]
  running: boolean
  stopped?: boolean
  error?: string
}

export interface ChatThreadUpdate {
  key: string
  threadId: string | null
  title?: string
  order: string[]
  changed: ChatMessage[]
}

export interface ApprovalDecision {
  approval: ChatApproval
  allow: boolean
}

export interface IdeConnection {
  workspace: 'opening' | 'open' | 'failed'
  live: 'connecting' | 'open' | 'reconnecting' | 'resyncing' | 'closed'
  error?: string
  retryInMs?: number
}

export interface StatusBarItem {
  id: string
  label: (string | { icon: string; spin?: boolean })[]
  tooltip?: string
  name?: string
  clickable: boolean
  active?: boolean
  tone?: 'error' | 'warning' | 'prominent'
}

export interface StatusBarItems {
  left: StatusBarItem[]
  right: StatusBarItem[]
}

export interface IdeFileEntry {
  name: string
  path: string
  folder: boolean
}

export type IdeFrameMethods = {
  reveal(location: TheoremLocation, options?: RevealOptions): Promise<boolean>
  setTheme(theme: IdeTheme): void
  executeCommand(id: string, args?: unknown[]): Promise<unknown>
  setSidebar(open: boolean): void
  setFollowing(following: boolean): void
  setFollowedRuns(runIds: string[]): void
  openChanges(target: DelegationChanges): Promise<boolean>
  setThread(update: ChatThreadUpdate): void
  closeChatView(): Promise<void>
  retryConnection(): void
  runStatusBarItem(id: string): Promise<void>
  listFiles(path: string): Promise<IdeFileEntry[]>
  createFile(path: string, folder?: boolean): Promise<void>
  moveFile(from: string, to: string): Promise<void>
  deleteFiles(paths: string[]): Promise<void>
}
