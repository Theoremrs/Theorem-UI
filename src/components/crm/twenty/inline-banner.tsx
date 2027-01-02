// SOURCING: Twenty UI's InlineBanner (packages/twenty-ui/src/components/feedback/InlineBanner, MIT), ported: the embedded, full-width banner with its icon slot, text that takes the room left and an action at the end, 4 px corners and 8 px gaps; re-expressed with Tailwind classes. Twenty's blue and red variants become Theorem's neutral, attention and error tones.
//
// Ported from twenty-ui at commit f0215aa82385773aac1f1de9bf6d0565d2572192.
// Copyright (c) 2023-present Twenty.com, PBC. MIT License; the full text is
// in ./LICENSE-twenty.md.
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const TONE = {
  neutral: 'bg-selected text-ink',
  attention: 'bg-ochre-container text-ochre-ink',
  error: 'bg-error-container text-error-ink',
}

export function InlineBanner({
  children,
  icon,
  action,
  tone = 'neutral',
}: {
  children: ReactNode
  icon?: ReactNode
  action?: ReactNode
  tone?: keyof typeof TONE
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-3 py-2 text-[13px]',
        TONE[tone],
      )}
    >
      {icon && (
        <span aria-hidden className="flex shrink-0 [&>svg]:size-4">
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
      {action}
    </div>
  )
}
