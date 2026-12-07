// SOURCING: the Explore pane's own frame (notes-explore: a scrolling column) around one of its lists (./link-lists), so Backlinks, Outgoing and Unlinked mentions are panes of their own in the tools group and sections of Explore, drawn by the same components, following the focused note as every tool does (notes-tool-defaults passes each pane the subject in focus).
import type { ReactNode } from 'react'
import type { ToolSubject } from '../notes-tools'
import { BacklinksList, MentionsList, OutgoingList } from './link-lists'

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

export const BacklinksPane = ({ subject }: { subject: ToolSubject }) => (
  <Pane title="Backlinks">
    <BacklinksList subject={subject} />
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
