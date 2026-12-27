// SOURCING: the CRM table frame (crm/table-frame, TanStack Table V9), as every other Index list is drawn; Theorem's own search over everything filed (queries useBinding); lucide-react marks
import { FileText, Folder, Shapes } from 'lucide-react'
import { useState } from 'react'
import { useMemoryNavigate } from '@/components/crm/navigation'
import { ListTable } from '@/components/crm/table-frame'
import type { ListColumn } from '@/components/crm/table-frame'
import { InlineBanner } from '@/components/crm/twenty/inline-banner'
import { SkeletonLine } from '@/components/crm/twenty/skeleton-line'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import type { IndexItem } from './contract'
import { useBinding } from './queries'

const LIMIT = 100

/** Everything filed, newest first: the Index's home as one more table. */
export function Everything({
  openId,
  onOpen,
  onSearch,
  collectionName,
}: {
  openId: string | undefined
  onOpen: (documentId: string) => void
  /** A search worth remembering: it has rested. */
  onSearch: (q: string) => void
  collectionName: (collectionId: string) => string | undefined
}) {
  const [text, setText] = useState('')
  const q = text.trim()
  const found = useBinding({
    kind: 'items',
    query: { sort: 'updated', limit: LIMIT, ...(q ? { q } : {}) },
  })
  const items = found.data?.kind === 'items' ? found.data.items : []
  const { ask } = useMemoryNavigate()
  const filedIn = (item: IndexItem) =>
    item.collectionIds
      .map((id) => collectionName(id))
      .filter(Boolean)
      .join(', ')

  const columns: ListColumn<IndexItem>[] = [
    {
      key: 'title',
      label: 'Title',
      icon: FileText,
      width: 360,
      sort: (item) => item.title,
      cell: (item) => (
        <button
          type="button"
          onClick={() => onOpen(item.documentId)}
          className="max-w-full truncate rounded-sm text-start font-medium text-ink outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus"
        >
          {item.title}
        </button>
      ),
    },
    {
      key: 'kind',
      label: 'Kind',
      icon: Shapes,
      width: 130,
      stays: true,
      sort: (item) => item.documentKind,
      cell: (item) => (
        <span className="truncate text-ink-muted">{item.documentKind}</span>
      ),
    },
    {
      key: 'collections',
      label: 'Collections',
      icon: Folder,
      width: 260,
      sort: filedIn,
      cell: (item) => (
        <span className="block truncate text-ink-muted">{filedIn(item)}</span>
      ),
    },
  ]

  if (found.isPending)
    return (
      <div className="px-3 py-3">
        <SkeletonLine label="Loading everything" />
      </div>
    )
  return (
    <div className="flex h-full min-h-0 flex-col">
      {Boolean(found.error) && (
        <div className="px-3 py-1">
          <InlineBanner tone="error">{describeError(found.error)}</InlineBanner>
        </div>
      )}
      <ListTable
        label="items"
        rows={items}
        rowId={(item) => item.documentId}
        rowLabel={(item) => item.title}
        columns={columns}
        openId={openId}
        onOpen={(item) => onOpen(item.documentId)}
        search={{
          text,
          onText: (next) => {
            setText(next)
            onSearch(next)
          },
        }}
        actions={
          <Button size="xs" variant="ghost" onClick={() => ask('')}>
            Ask about your history
          </Button>
        }
        empty={
          <p className="px-3 py-3 text-ink-muted">
            {q ? 'Nothing matches.' : 'Nothing has been filed yet.'}
          </p>
        }
      />
    </div>
  )
}
