// SOURCING: the Explore pane's own list section and row styling (explore/link-lists ListSection), tanstack-router Link to the chat thread as the Conversation block opens one (kinds/embed-block), lib/theorem/notes-index/ai (the conversation rows of /backlinks). Theorem's backlinks service owns which threads used a note; nothing is inferred here.
import { Link } from '@tanstack/react-router'
import { Icon } from '@/components/icons'
import { SessionGlyph } from '@/components/organize/glyphs'
import { ListSection } from '../explore/link-lists'
import { useConversations } from '@/lib/theorem/notes-index/ai'

/**
 * The conversations that used a note, each opening its thread. Draws nothing
 * for a note no conversation has used.
 */
export function ConversationBacklinks({ path }: { path: string | undefined }) {
  const conversations = useConversations(path)
  const rows = conversations.data ?? []
  if (!rows.length) return null
  return (
    <ListSection title="Conversations">
      <ul className="flex flex-col" data-list="conversations">
        {rows.map((row) => (
          <li key={row.threadId}>
            <Link
              to="/c/$threadId"
              params={{ threadId: row.threadId }}
              data-conversation={row.threadId}
              className="flex min-h-[38px] w-full items-center gap-2.5 rounded-md px-1 py-1 text-start outline-hidden hover:bg-(--notes-row) focus-visible:outline-2 focus-visible:outline-focus"
            >
              <SessionGlyph
                threadId={row.threadId}
                className="size-4 shrink-0 text-(--notes-muted)"
              />
              <span className="min-w-0 flex-1 truncate font-(family-name:--font-notes-display) text-[13px] leading-4 font-semibold text-(--notes-body)">
                {row.title}
              </span>
              <Icon.ChevronRight
                aria-hidden
                className="size-[15px] shrink-0 text-(--notes-muted)"
              />
            </Link>
          </li>
        ))}
      </ul>
    </ListSection>
  )
}
