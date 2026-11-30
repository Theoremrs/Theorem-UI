// SOURCING: the Explore pane's own frame (notes-explore: a display-font title over a scrolling column) around one of its lists (./link-lists), so Backlinks and Outgoing are panes of their own in the tools group, following the focused note as every tool does (notes-tools passes each pane the subject in focus).
import type { ReactNode } from 'react'
import type { ToolSubject } from '../notes-tools'
import { ConversationBacklinks } from '../ai/conversation-backlinks'
import { BacklinksList, OutgoingList, useSubjectPath } from './link-lists'

function Pane({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto px-6 pt-16 pb-6 font-(family-name:--font-notes-body)">
      <h2 className="font-(family-name:--font-notes-display) text-[22px] leading-7 font-bold text-(--notes-ink)">
        {title}
      </h2>
      {children}
    </div>
  )
}

export function BacklinksPane({ subject }: { subject: ToolSubject }) {
  const { path } = useSubjectPath(subject)
  return (
    <Pane title="Backlinks">
      <BacklinksList subject={subject} />
      <ConversationBacklinks path={path} />
    </Pane>
  )
}

export const OutgoingPane = ({ subject }: { subject: ToolSubject }) => (
  <Pane title="Outgoing">
    <OutgoingList subject={subject} />
  </Pane>
)
