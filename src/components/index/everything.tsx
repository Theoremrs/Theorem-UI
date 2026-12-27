// SOURCING: the CRM table frame (crm/table-frame, TanStack Table V9), as every other Index list is drawn; Theorem's own search over everything filed (queries useBinding) and the CRM's reading of every record (crm/context); lucide-react marks
import { FileText, Folder, Shapes } from 'lucide-react'
import { useState } from 'react'
import { CrmBoundary, useCrmScope } from '@/components/crm/context'
import { useMemoryNavigate } from '@/components/crm/navigation'
import { ListTable } from '@/components/crm/table-frame'
import type { ListColumn } from '@/components/crm/table-frame'
import { InlineBanner } from '@/components/crm/twenty/inline-banner'
import { SkeletonLine } from '@/components/crm/twenty/skeleton-line'
import { recordItemId, recordTitle } from '@/components/records/model'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { useBinding } from './queries'

const LIMIT = 100

/** A filed document or a record, as the one table draws either. */
interface Row {
  /** The Index item that opens it. */
  id: string
  title: string
  kind: string
  filedIn: string
}

interface EverythingProps {
  openId: string | undefined
  onOpen: (itemId: string) => void
  /** A search worth remembering: it has rested. */
  onSearch: (q: string) => void
  collectionName: (collectionId: string) => string | undefined
}

/** The Index's home as one more table: what is filed, then every record. */
export function Everything(props: EverythingProps) {
  return (
    <CrmBoundary>
      <FiledAndRecords {...props} />
    </CrmBoundary>
  )
}

/** Filed documents, newest first, searched by Theorem. */
function useFiled(
  q: string,
  collectionName: EverythingProps['collectionName'],
) {
  const found = useBinding({
    kind: 'items',
    query: { sort: 'updated', limit: LIMIT, ...(q ? { q } : {}) },
  })
  const items = found.data?.kind === 'items' ? found.data.items : []
  return {
    rows: items.map((item): Row => ({
      id: item.documentId,
      title: item.title,
      kind: item.documentKind,
      filedIn: item.collectionIds
        .map((id) => collectionName(id))
        .filter(Boolean)
        .join(', '),
    })),
    pending: found.isPending,
    /** More is filed than the newest ones read here. */
    more: found.data?.kind === 'items' && found.data.total > items.length,
    problem: found.error ? describeError(found.error) : undefined,
  }
}

/** Every record this sign-in may read, type by type, searched by name. */
function useEveryRecord(q: string) {
  const { types, recordsOf, statusOf, modelRead, model } = useCrmScope()
  const wanted = q.toLowerCase()
  const unread = types.filter((type) => statusOf(type) === 'failed')
  return {
    rows: types.flatMap((type) =>
      recordsOf(type).flatMap((record): Row[] => {
        const title = recordTitle(type, record)
        if (!title.toLowerCase().includes(wanted)) return []
        return [
          {
            id: recordItemId(type, record.id),
            title,
            kind: type.label_singular,
            filedIn: '',
          },
        ]
      }),
    ),
    pending:
      (!model && !modelRead.failed) ||
      types.some((type) => statusOf(type) === 'pending'),
    problem: modelRead.failed
      ? 'Your records could not be read.'
      : unread.length
        ? `Could not read: ${unread.map((type) => type.label_plural).join(', ')}.`
        : undefined,
  }
}

const COLUMNS = (onOpen: (id: string) => void): ListColumn<Row>[] => [
  {
    key: 'title',
    label: 'Title',
    icon: FileText,
    width: 360,
    sort: (row) => row.title,
    cell: (row) => (
      <button
        type="button"
        onClick={() => onOpen(row.id)}
        className="max-w-full truncate rounded-sm text-start font-medium text-ink outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus"
      >
        {row.title}
      </button>
    ),
  },
  {
    key: 'kind',
    label: 'Kind',
    icon: Shapes,
    width: 130,
    stays: true,
    sort: (row) => row.kind,
    cell: (row) => <span className="truncate text-ink-muted">{row.kind}</span>,
  },
  {
    key: 'collections',
    label: 'Collections',
    icon: Folder,
    width: 260,
    sort: (row) => row.filedIn,
    cell: (row) => (
      <span className="block truncate text-ink-muted">{row.filedIn}</span>
    ),
  },
]

function FiledAndRecords({
  openId,
  onOpen,
  onSearch,
  collectionName,
}: EverythingProps) {
  const [text, setText] = useState('')
  const q = text.trim()
  const filed = useFiled(q, collectionName)
  const records = useEveryRecord(q)
  const { ask } = useMemoryNavigate()
  const shown = new Set(filed.rows.map((row) => row.id))
  const rows = [
    ...filed.rows,
    ...records.rows.filter((row) => !shown.has(row.id)),
  ]
  const pending = filed.pending || records.pending

  // While typing, the table stays: its search box has the keyboard.
  if (!q && !rows.length && pending)
    return (
      <div className="px-3 py-3">
        <SkeletonLine label="Loading everything" />
      </div>
    )
  return (
    <div className="flex h-full min-h-0 flex-col">
      {[filed.problem, records.problem].map(
        (problem) =>
          problem && (
            <div key={problem} className="px-3 py-1">
              <InlineBanner tone="error">{problem}</InlineBanner>
            </div>
          ),
      )}
      <ListTable
        label="items"
        rows={rows}
        more={filed.more}
        rowId={(row) => row.id}
        rowLabel={(row) => row.title}
        columns={COLUMNS(onOpen)}
        openId={openId}
        onOpen={(row) => onOpen(row.id)}
        search={{
          text,
          onText: (next) => {
            setText(next)
            onSearch(next)
          },
        }}
        actions={
          <Button
            size="xs"
            variant="ghost"
            aria-label="Ask about your history"
            onClick={() => ask(q)}
          >
            <span className="md:hidden">Ask</span>
            <span className="max-md:hidden">Ask about your history</span>
          </Button>
        }
        empty={
          !pending && (
            <p className="px-3 py-3 text-ink-muted">
              {q ? 'Nothing matches.' : 'Nothing here yet.'}
            </p>
          )
        }
      />
    </div>
  )
}
