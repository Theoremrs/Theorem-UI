// SOURCING: SPEC §4 epistemic badges (./belief-model EPISTEMIC_BADGE_META) drawn with the ported Twenty Tag and lucide-react marks
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock,
  EyeOff,
  HelpCircle,
  User,
  XCircle,
} from 'lucide-react'
import type { EpistemicBadge } from '@/lib/theorem/memory'
import { EPISTEMIC_BADGE_META } from './belief-model'
import type { EpistemicIconKind } from './belief-model'
import { Tag } from './twenty/tag'
import type { TagTone } from './twenty/tag'

const BADGE_ICON: Record<EpistemicIconKind, typeof User> = {
  user: User,
  check: CheckCircle2,
  help: HelpCircle,
  alert: AlertTriangle,
  x: XCircle,
  dashed: CircleDashed,
  eye_off: EyeOff,
  clock: Clock,
}

const BADGE_TONE: Record<
  (typeof EPISTEMIC_BADGE_META)[EpistemicBadge]['variant'],
  TagTone
> = {
  info: 'teal',
  success: 'teal',
  secondary: 'neutral',
  warning: 'ochre',
  error: 'error',
  outline: 'plain',
}

export function EpistemicStatusBadge({ badge }: { badge: EpistemicBadge }) {
  const meta = EPISTEMIC_BADGE_META[badge]
  const IconComp = BADGE_ICON[meta.icon]
  return (
    <Tag tone={BADGE_TONE[meta.variant]} startIcon={<IconComp />}>
      {meta.label}
    </Tag>
  )
}
