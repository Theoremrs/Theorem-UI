// SOURCING: the Explore pane's own frame (notes-explore: a scrolling column) around one of its lists (./link-lists), so Backlinks, Outgoing and Unlinked mentions are panes of their own in the tools group and sections of Explore, drawn by the same components, following the focused note as every tool does (notes-tool-defaults passes each pane the subject in focus).
import type { ReactNode } from 'react'
import type { ToolSubject } from '../notes-tools'
import { ConversationBacklinks } from '../ai/conversation-backlinks'
import {
  BacklinksList,
  MentionsList,
  OutgoingList,
  useSubjectPath,
} from './link-lists'

function Pane({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto px-6 pt-16 pb-6 font-(family-name:--font-notes-body)"
    >
      {children}
    </section>
  )
}

/** Who links here, then the conversations that used the note: Explore's Backlinks and the Backlinks pane both draw this. */
export function BacklinksView({ subject }: { subject: ToolSubject }) {
  const { path } = useSubjectPath(subject)
  return (
    <>
      <BacklinksList subject={subject} />
      <ConversationBacklinks path={path} />
    </>
  )
}

export const BacklinksPane = ({ subject }: { subject: ToolSubject }) => (
  <Pane title="Backlinks">
    <BacklinksView subject={subject} />
  </Pane>
)

export const OutgoingPane = ({ subject }: { subject: ToolSubject }) => (
  <Pane title="Outgoing">
    <OutgoingList subject={subject} />
  </Pane>
)

export const MentionsPane = ({ subject }: { subject: ToolSubject }) => (
  <Pane title="Unlinked mentions">
    <MentionsList subject={subject} />
  </Pane>
)
