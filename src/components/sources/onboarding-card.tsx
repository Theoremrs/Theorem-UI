// SOURCING: hand-roll — the stacked-card onboarding of the owner's second reference (the open step as a card with icon, title and one line of help; later steps peeking behind it, each narrower). No library models a peeking step stack, and Twenty's page code is not copied; lucide-react marks
import { DatabaseZap, Eye, FolderInput, ShieldCheck } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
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
  children,
}: Step & {
  help: string
  /** The steps still to come, nearest first. */
  later?: readonly Step[]
  onSkip?: () => void
  children: ReactNode
}) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center px-4 py-8">
      {[...later].reverse().map((step, at) => (
        <div
          key={step.title}
          aria-hidden
          className="-mb-2 flex h-11 items-start justify-center gap-2 rounded-t-lg border border-b-0 border-separator bg-raised pt-2.5 text-xs text-ink-muted"
          style={{ width: `${92 - (later.length - 1 - at) * 8}%` }}
        >
          <step.icon className="size-3.5" />
          {step.title}
        </div>
      ))}
      <section
        aria-label={title}
        className="relative flex w-full flex-col rounded-lg border border-separator bg-background shadow-sm"
      >
        <div className="flex flex-col items-center gap-1 border-b border-separator px-5 py-5 text-center">
          <Icon aria-hidden className="size-5 text-ink-muted" />
          <h2 className="text-base font-medium text-ink">{title}</h2>
          <p className="text-[13px] text-ink-muted">{help}</p>
        </div>
        <div className="flex flex-col gap-3 p-5">{children}</div>
      </section>
      {onSkip && (
        <Button size="xs" variant="ghost" className="mt-2" onClick={onSkip}>
          Skip for now
        </Button>
      )}
    </div>
  )
}
