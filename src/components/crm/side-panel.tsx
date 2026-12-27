// SOURCING: the CRM's record preview (./record-preview), the Index's side panel: the same header, close control, Escape and width; lucide-react marks
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface Opener {
  node: HTMLElement
  /** Finds it again when what held it was closed and has been reopened. */
  name: string | null
}

function focused(): Opener | undefined {
  const node = document.activeElement
  if (!(node instanceof HTMLElement) || node === document.body) return undefined
  return { node, name: node.getAttribute('aria-label') }
}

/**
 * Focuses a control that may not be drawn or shown yet, trying again for a
 * moment unless the person has moved on from where they were.
 */
function focusWhenShown(
  find: () => HTMLElement | null | undefined,
  from: Element | null,
  tries = 10,
) {
  const node = find()
  node?.focus()
  if (node && document.activeElement === node) return
  const still = [from, document.body].includes(document.activeElement)
  if (tries > 0 && still)
    setTimeout(() => focusWhenShown(find, from, tries - 1), 50)
}

function giveBack(opener: Opener | undefined) {
  if (!opener) return
  focusWhenShown(
    () =>
      opener.node.isConnected
        ? opener.node
        : [...document.querySelectorAll<HTMLElement>('[aria-label]')].find(
            (node) => node.getAttribute('aria-label') === opener.name,
          ),
    document.body,
  )
}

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
  // Read while rendering: a preview this panel replaces is still there.
  const [opener] = useState(focused)
  // Opening takes the focus; closing gives it back to where it came from.
  useEffect(() => {
    const node = panel.current!
    // The dock mounts a panel before it shows it.
    focusWhenShown(
      () =>
        node.isConnected
          ? node.querySelector<HTMLElement>(
              '[data-autofocus], [data-index-close]',
            )
          : null,
      document.activeElement,
    )
    return () =>
      queueMicrotask(() => {
        if (!node.isConnected) giveBack(opener)
      })
  }, [opener])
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
