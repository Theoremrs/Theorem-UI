// SOURCING: the CRM's record preview (./record-preview), the Index's side panel: the same header, close control, Escape and width; lucide-react marks
import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** What the working pane shows for an item that is not a record or a document. */
export function SidePanel({
  kind,
  label,
  onClose,
  actions,
  className,
  children,
}: {
  /** The kind of thing, over the header: "Belief". */
  kind: string
  /** The panel's name to a screen reader. */
  label: string
  onClose: () => void
  actions?: ReactNode
  className?: string
  children: ReactNode
}) {
  const panel = useRef<HTMLElement>(null)
  // Escape closes the panel, unless an editor inside it took the key.
  useEffect(() => {
    const node = panel.current
    if (!node) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]'))
        return
      onClose()
    }
    node.addEventListener('keydown', onKey)
    return () => node.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <aside
      ref={panel}
      aria-label={label}
      className={cn('flex h-full w-full flex-col bg-background', className)}
    >
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-separator ps-3 pe-2">
        <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">
          {kind}
        </span>
        {actions}
        <Button
          size="icon-xs"
          variant="ghost"
          data-index-close
          aria-label="Close preview"
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {children}
      </div>
    </aside>
  )
}

/** Twenty's record fields: a muted label with its icon, then the value. */
export function FieldRows({
  rows,
}: {
  rows: readonly {
    label: string
    icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
    value: ReactNode
  }[]
}) {
  return (
    <dl className="flex flex-col">
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex min-h-7 items-start gap-2 py-1 text-[13px]"
        >
          <dt className="flex w-32 shrink-0 items-center gap-1.5 text-ink-muted">
            <row.icon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{row.label}</span>
          </dt>
          <dd className="min-w-0 flex-1 text-ink">{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}
