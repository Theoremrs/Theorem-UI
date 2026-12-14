// Inline top breadcrumb header for Spaces, matching Chat's ThreadHeader rhythm.
// The open canvas edits its own title (components/patch/patch-surface) and moves
// between Spaces from the sidebar. Earlier program canvases, whose title, Space and
// save state this header used to show, are retired.
import { useNavigate } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
} from '@/components/coss/breadcrumb'

export function SpacesHeader({ actions }: { actions?: ReactNode }) {
  const navigate = useNavigate()

  return (
    <header
      data-slot="spaces-breadcrumb-header"
      className="appearance-thread-header flex shrink-0 items-center gap-1 ps-2.5 pe-2 tracking-[-0.005em]"
    >
      <Breadcrumb aria-label="Spaces location" className="min-w-0">
        <BreadcrumbList className="flex-nowrap gap-1 text-[0.8125rem] leading-4 text-ink-muted sm:gap-1">
          <BreadcrumbItem className="shrink-0">
            <button
              type="button"
              onClick={() => void navigate({ to: '/spaces', search: {} })}
              className="rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              Spaces
            </button>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="ms-auto flex shrink-0 items-center gap-1.5">{actions}</div>
    </header>
  )
}
