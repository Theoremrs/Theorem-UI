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
  // Closing gives the cursor back to the field or row the panel came from.
  useEffect(() => {
    const opener = document.activeElement
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected)
        queueMicrotask(() => opener.focus())
    }
  }, [])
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
