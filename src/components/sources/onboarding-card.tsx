// SOURCING: hand-roll — the stacked-card onboarding of the owner's second reference (the open step as a card with icon, title and one line of help; later steps peeking behind it, each narrower). No library models a peeking step stack, and Twenty's page code is not copied; lucide-react marks
import { DatabaseZap, Eye, FolderInput, ShieldCheck } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'

interface Step {
  icon: LucideIcon
  title: string
}

export const STEPS = {
  bring: { icon: FolderInput, title: 'What to bring' },
  place: { icon: ShieldCheck, title: 'Where it is kept and what is allowed' },
  read: { icon: Eye, title: 'What will be read' },
  arrive: { icon: DatabaseZap, title: 'Watch it arrive' },
} satisfies Record<string, Step>

export function OnboardingCard({
  icon: Icon,
  title,
  help,
  later = [],
  onSkip,
  actions,
  children,
}: Step & {
  help: string
  /** The steps still to come, nearest first. */
  later?: readonly Step[]
  onSkip?: () => void
  /** What moves the step on, at the right of its header. */
  actions?: ReactNode
  children: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  // The last step's Next went with it: the new step's name takes the focus.
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus()
  }, [])
  return (
    <div className="mx-auto flex w-full max-w-[622px] flex-col items-center px-3 py-3 sm:py-8">
      {[...later].reverse().map((step, at) => (
        <div
          key={step.title}
          aria-hidden
          className="-mb-2 flex h-9 items-start justify-center gap-2 rounded-t-lg border border-b-0 border-separator bg-raised pt-1.5 text-xs text-ink-muted"
          style={{ width: `${92 - (later.length - 1 - at) * 8}%` }}
        >
          <step.icon className="size-3.5" />
          {step.title}
        </div>
      ))}
      <section
        aria-label={title}
        className="relative flex w-full flex-col rounded-[16px] border border-separator bg-background shadow-sm"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-separator px-4 py-3">
          <Icon aria-hidden className="size-4 shrink-0 text-ink-muted" />
          <h2
            ref={heading}
            tabIndex={-1}
            className="min-w-32 flex-1 text-base font-medium text-ink outline-none"
          >
            {title}
          </h2>
          {actions}
          <p className="w-full text-[13px] text-ink-muted">{help}</p>
        </div>
        <div className="flex flex-col gap-2 p-3">{children}</div>
      </section>
      {onSkip && (
        <Button size="xs" variant="ghost" className="mt-2" onClick={onSkip}>
          Skip for now
        </Button>
      )}
    </div>
  )
}
