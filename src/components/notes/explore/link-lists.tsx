// SOURCING: tanstack-router Link to the chat thread as the Conversation block opens one (kinds/embed-block) for a conversation's row; the Explore pane's own list rows (notes-explore: a 38px row, a tone mark, a display-font title over a muted line), filled from the Files index through lib/theorem/notes-index (links, backlinks, mentions, suggestions: Theorem's resolver and link service decide what links where; nothing is inferred in the browser), the one-hop graph (./local-graph) for the relation and collection edges the index does not hold, and useOpenObject to open a row. lucide-react for the two decision glyphs, as the rest of Notes uses it.
import { Link } from '@tanstack/react-router'
import { Check, ChevronRight, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { SessionGlyph } from '@/components/organize/glyphs'
import { ToneMark } from '@/components/objects/class-icon'
import { useOpenObject } from '@/components/objects/object-actions'
import type { ObjectEntry } from '@/lib/objects/library'
import { describeError } from '@/lib/theorem/client'
import {
  linkNameOf,
  useBacklinkSources,
  useDecideSuggestion,
  useLinkMention,
  useLinks,
  useMentions,
  useSuggestions,
} from '@/lib/theorem/notes-index/links'
import type {
  ConversationBacklink,
  Mention,
  NoteLink,
} from '@/lib/theorem/notes-index/links'
import {
  documentIdOfEntryId,
  useNotePaths,
  useNotesVault,
} from '@/lib/theorem/notes-index/paths'
import type { PathIndex } from '@/lib/theorem/notes-index/paths'
import { cn } from '@/lib/utils'
import type { ToolSubject } from '../notes-tools'
import { connectedEntries, useLocalGraph } from './local-graph'

const ROW =
  'flex min-h-[38px] w-full items-center gap-2.5 rounded-md px-1 py-1 text-start outline-hidden hover:bg-(--notes-row) focus-visible:outline-2 focus-visible:outline-focus'
const TITLE =
  'truncate font-(family-name:--font-notes-display) text-[13px] leading-4 font-semibold text-(--notes-body)'
const SUB = 'truncate text-[11px] leading-[14px] text-(--notes-muted)'
const STATUS = 'text-xs text-(--notes-muted)'
const ACTION =
  'shrink-0 rounded px-1.5 py-0.5 text-xs text-(--notes-agent) outline-hidden hover:bg-(--notes-row) focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-45'

/** The vault path of the note a subject is, once the index has it. */
export function useSubjectPath(subject: ToolSubject) {
  const vault = useNotesVault()
  const paths = useNotePaths(vault)
  const path =
    subject.kind === 'note'
      ? paths.byDocument.get(subject.key)?.path
      : undefined
  return { vault, paths, path }
}

const documentOf = (paths: PathIndex, path: string | null, entryId?: string) =>
  (path ? paths.byPath.get(path)?.documentId : undefined) ??
  (entryId ? documentIdOfEntryId(entryId) : undefined)

/** A list's heading, as Explore draws one, with an action beside it. */
export function ListSection({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between pt-5 pb-1.5">
        <h3 className="font-(family-name:--font-notes-display) text-sm leading-[18px] font-bold text-(--notes-body)">
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function Problem({ error }: { error: unknown }) {
  return (
    <p role="alert" className="truncate text-xs text-error-ink">
      {describeError(error)}
    </p>
  )
}

/** The text around a link with the link itself marked. */
function Context({ context }: { context: NonNullable<NoteLink['context']> }) {
  const { text, start, end } = context
  return (
    <span className={SUB}>
      {text.slice(0, start).trimStart()}
      <mark className="bg-transparent font-semibold text-(--notes-body)">
        {text.slice(start, end)}
      </mark>
      {text.slice(end)}
    </span>
  )
}

const Chevron = () => (
  <ChevronRight
    aria-hidden="true"
    className="size-[15px] shrink-0 text-(--notes-muted)"
  />
)

/** One object row, as Explore has always drawn them. */
export function EntryRow({ entry }: { entry: ObjectEntry }) {
  const open = useOpenObject()
  return (
    <li>
      <button
        type="button"
        data-object-ref={entry.ref}
        onClick={(event) => open(entry, event.metaKey || event.ctrlKey)}
        className={ROW}
      >
        <ToneMark cls={entry.cls} size="md" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={TITLE}>{entry.title}</span>
          <span className={SUB}>{entry.cls.label}</span>
        </span>
        <Chevron />
      </button>
    </li>
  )
}

/** A chat thread that used the note, opening its thread. */
function ConversationRow({
  conversation,
}: {
  conversation: ConversationBacklink
}) {
  return (
    <li>
      <Link
        to="/c/$threadId"
        params={{ threadId: conversation.threadId }}
        data-conversation={conversation.threadId}
        className={ROW}
      >
        <SessionGlyph
          threadId={conversation.threadId}
          className="size-4 shrink-0 text-(--notes-muted)"
        />
        <span className={cn(TITLE, 'min-w-0 flex-1')}>
          {conversation.title}
        </span>
        <Chevron />
      </Link>
    </li>
  )
}

/**
 * Who links here, and the conversations that used the note: the Files index's backlinks, each with the line around the
 * link, then what the index does not hold (relation fields, collections).
 */
export function BacklinksList({ subject }: { subject: ToolSubject }) {
  const open = useOpenObject()
  const { paths, path } = useSubjectPath(subject)
  const backlinks = useBacklinkSources(path)
  const { graph } = useLocalGraph(subject.key)
  const rows = backlinks.data ?? []
  const documents = new Set(
    rows.flatMap(
      (link) =>
        (!link.conversation &&
          documentOf(paths, link.from, link.fromEntryId)) ||
        [],
    ),
  )
  const others = connectedEntries(graph, subject.key, 'backlinks').filter(
    (entry) => !documents.has(entry.ref),
  )
  if (backlinks.error != null) return <Problem error={backlinks.error} />
  if (backlinks.isPending && path)
    return (
      <p role="status" className={STATUS}>
        Loading…
      </p>
    )
  if (!rows.length && !others.length)
    return (
      <p role="status" className={STATUS}>
        Nothing links here yet.
      </p>
    )
  return (
    <ul className="flex flex-col" data-list="backlinks">
      {rows.map((link, i) => {
        if (link.conversation)
          return (
            <ConversationRow
              key={`conversation:${link.conversation.threadId}`}
              conversation={link.conversation}
            />
          )
        const id = documentOf(paths, link.from, link.fromEntryId)
        return (
          <li key={`${link.from}:${link.line}:${i}`}>
            <button
              type="button"
              data-link-from={link.from}
              disabled={!id}
              onClick={(event) =>
                id && open(id, event.metaKey || event.ctrlKey)
              }
              className={ROW}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={TITLE}>{linkNameOf(link.from)}</span>
                {link.context && <Context context={link.context} />}
              </span>
              {link.property && (
                <span className={cn(SUB, 'shrink-0')}>{link.property}</span>
              )}
              <Chevron />
            </button>
          </li>
        )
      })}
      {others.map((entry) => (
        <EntryRow key={entry.ref} entry={entry} />
      ))}
    </ul>
  )
}

/** What this note links to, a link to nothing dimmed and a missing heading or block marked. */
export function OutgoingList({ subject }: { subject: ToolSubject }) {
  const open = useOpenObject()
  const { paths, path } = useSubjectPath(subject)
  const links = useLinks(path)
  const rows = [...(links.data ?? [])].sort((a, b) => a.line - b.line)
  if (links.error != null) return <Problem error={links.error} />
  if (links.isPending && path)
    return (
      <p role="status" className={STATUS}>
        Loading…
      </p>
    )
  if (!rows.length)
    return (
      <p role="status" className={STATUS}>
        Nothing linked from here yet.
      </p>
    )
  return (
    <ul className="flex flex-col" data-list="outgoing">
      {rows.map((link, i) => {
        const id = documentOf(paths, link.resolved, link.resolvedEntryId)
        const unresolved = link.resolved === null && !link.resolvedEntryId
        const fragment = link.heading ?? (link.block ? `^${link.block}` : '')
        const broken = !unresolved && link.fragmentExists === false
        const name = unresolved ? link.target : linkNameOf(link.resolved ?? '')
        return (
          <li key={`${link.target}:${link.line}:${i}`}>
            <button
              type="button"
              data-link-target={link.target}
              data-unresolved={unresolved || undefined}
              data-fragment-missing={broken || undefined}
              disabled={unresolved || !id}
              onClick={(event) =>
                id && open(id, event.metaKey || event.ctrlKey)
              }
              className={cn(ROW, unresolved && 'opacity-50')}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={TITLE}>
                  {name}
                  {fragment && (
                    <span
                      className={cn(
                        'font-normal',
                        broken
                          ? 'text-error-ink line-through'
                          : 'text-(--notes-muted)',
                      )}
                    >
                      {` #${fragment}`}
                    </span>
                  )}
                </span>
                {link.context && <Context context={link.context} />}
              </span>
              {link.property && (
                <span className={cn(SUB, 'shrink-0')}>{link.property}</span>
              )}
              <Chevron />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** The text a mention matched, marked within its line. */
function Occurrence({ mention }: { mention: Mention }) {
  const { text, start, end } = mention
  return <Context context={{ text, start, end }} />
}

/** Other notes that name this one in plain text; Link turns the name into a wikilink. */
export function MentionsList({ subject }: { subject: ToolSubject }) {
  const { vault, path } = useSubjectPath(subject)
  const mentions = useMentions(path)
  const link = useLinkMention(vault)
  const rows = mentions.data ?? []
  if (mentions.error != null) return <Problem error={mentions.error} />
  if (!rows.length)
    return mentions.isPending && path ? (
      <p role="status" className={STATUS}>
        Loading…
      </p>
    ) : (
      <p role="status" className={STATUS}>
        No unlinked mentions.
      </p>
    )
  return (
    <>
      <ul className="flex flex-col" data-list="mentions">
        {rows.map((mention) => (
          <li key={`${mention.path}:${mention.line}:${mention.start}`}>
            <div className={ROW}>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={TITLE}>{mention.title}</span>
                <Occurrence mention={mention} />
              </span>
              <button
                type="button"
                aria-label={`Link ${mention.value} in ${mention.title}`}
                disabled={link.isPending || !path}
                onClick={() =>
                  path && link.mutate({ mention, targetPath: path })
                }
                className={ACTION}
              >
                Link
              </button>
            </div>
          </li>
        ))}
      </ul>
      {link.error != null && <Problem error={link.error} />}
    </>
  )
}

/**
 * Notes Theorem suggests for this one, to accept as a link or reject, then the
 * objects the graph already connects it to.
 */
export function RelatedList({ subject }: { subject: ToolSubject }) {
  const open = useOpenObject()
  const { vault, paths, path } = useSubjectPath(subject)
  const suggestions = useSuggestions(vault, path)
  const decide = useDecideSuggestion(vault)
  const { graph } = useLocalGraph(subject.key)
  const suggested =
    suggestions.data?.status === 'ready'
      ? suggestions.data.page.suggestions
      : []
  const documents = new Set(
    suggested.flatMap((s) => paths.byPath.get(s.targetPath)?.documentId ?? []),
  )
  const connected = connectedEntries(
    graph,
    subject.key,
    'related',
    true,
  ).filter((entry) => !documents.has(entry.ref))
  if (graph.error != null && !suggested.length)
    return <Problem error={graph.error} />
  if (
    (graph.isPending || suggestions.isPending) &&
    !connected.length &&
    !suggested.length
  )
    return (
      <p role="status" className={STATUS}>
        Loading…
      </p>
    )
  if (!connected.length && !suggested.length)
    return (
      <p role="status" className={STATUS}>
        Nothing connected yet.
      </p>
    )
  return (
    <>
      <ul className="flex flex-col" data-list="related">
        {suggested.map((suggestion) => {
          const id = paths.byPath.get(suggestion.targetPath)?.documentId
          return (
            <li key={suggestion.candidateId}>
              <div className={ROW} data-candidate={suggestion.candidateId}>
                <button
                  type="button"
                  disabled={!id}
                  onClick={(event) =>
                    id && open(id, event.metaKey || event.ctrlKey)
                  }
                  className="flex min-w-0 flex-1 flex-col text-start outline-hidden focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <span className={TITLE}>{suggestion.targetTitle}</span>
                  <span className={SUB}>
                    {suggestion.span?.text ?? suggestion.reason}
                  </span>
                </button>
                {(['accept', 'reject'] as const).map((decision) => (
                  <button
                    key={decision}
                    type="button"
                    aria-label={`${decision === 'accept' ? 'Accept' : 'Reject'} ${suggestion.targetTitle}`}
                    data-decision={decision}
                    disabled={decide.isPending}
                    onClick={() =>
                      decide.mutate({
                        candidateId: suggestion.candidateId,
                        decision,
                      })
                    }
                    className={ACTION}
                  >
                    {decision === 'accept' ? (
                      <Check aria-hidden="true" className="size-3.5" />
                    ) : (
                      <X aria-hidden="true" className="size-3.5" />
                    )}
                  </button>
                ))}
              </div>
            </li>
          )
        })}
        {connected.map((entry) => (
          <EntryRow key={entry.ref} entry={entry} />
        ))}
      </ul>
      {decide.error != null && <Problem error={decide.error} />}
    </>
  )
}
