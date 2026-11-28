// SOURCING: lucide-react (the glyphs a class can wear; already the app's stand-in set beside the owned Noun marks), the Theorem tone tokens (teal, ochre, redwood, action, insight containers) for the tinted tile, after Capacities' Object Types list where each type is a coloured icon tile beside its name; the flat mark (the tone's ink on no tile) after the owner's Capacities sidebar captures, where a nav row's glyph carries the colour alone
import {
  BookOpen,
  Box,
  Briefcase,
  Building2,
  Calendar,
  CircleDot,
  Code2,
  FileText,
  Flag,
  FlaskConical,
  Globe,
  GraduationCap,
  Heart,
  Image,
  Lightbulb,
  Library,
  Link2,
  ListChecks,
  MapPin,
  MessagesSquare,
  Music,
  NotebookPen,
  Package,
  Quote,
  Rocket,
  Shapes,
  Sparkles,
  Tag,
  Target,
  Users,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ClassTone, ObjectClass } from '@/lib/objects/classes'
import { cn } from '@/lib/utils'

/** The glyphs a class can choose, by the name its extension stores. */
export const CLASS_ICONS: Record<string, LucideIcon> = {
  'file-text': FileText,
  code: Code2,
  notebook: NotebookPen,
  library: Library,
  box: Box,
  book: BookOpen,
  users: Users,
  briefcase: Briefcase,
  building: Building2,
  calendar: Calendar,
  flag: Flag,
  lab: FlaskConical,
  globe: Globe,
  school: GraduationCap,
  heart: Heart,
  image: Image,
  idea: Lightbulb,
  link: Link2,
  tasks: ListChecks,
  place: MapPin,
  chat: MessagesSquare,
  music: Music,
  package: Package,
  quote: Quote,
  rocket: Rocket,
  shapes: Shapes,
  sparkles: Sparkles,
  tag: Tag,
  target: Target,
  dot: CircleDot,
}

export const TONE_TILE: Record<ClassTone, string> = {
  teal: 'bg-teal-container text-teal-ink',
  ochre: 'bg-ochre-container text-ochre-ink',
  redwood: 'bg-redwood-container text-redwood-ink',
  action: 'bg-action-container text-action-ink',
  insight: 'bg-insight-container text-insight-ink',
  neutral: 'bg-pill text-ink-muted',
}

export const TONE_INK: Record<ClassTone, string> = {
  teal: 'text-teal-ink',
  ochre: 'text-ochre-ink',
  redwood: 'text-redwood-ink',
  action: 'text-action-ink',
  insight: 'text-insight-ink',
  neutral: 'text-ink-muted',
}

export function ClassGlyph({
  icon,
  className,
  strokeWidth,
}: {
  icon: string
  className?: string
  strokeWidth?: number
}) {
  const Glyph = CLASS_ICONS[icon] ?? Box
  return (
    <Glyph aria-hidden="true" className={className} strokeWidth={strokeWidth} />
  )
}

/** A class tone as Paper paints a glyph and its tinted tile (styles.css `--notes-tone-*`). */
export const toneInk = (tone: ClassTone) => `var(--notes-tone-${tone})`
/** A class tone as Paper paints a solid mark, the graph's (styles.css `--notes-fill-*`). */
export const toneFill = (tone: ClassTone) => `var(--notes-fill-${tone})`

const MARK = {
  /** Navigation rows: a 17px tile at 12.5% of the tone, a 12px glyph. */
  sm: {
    box: 'size-[17px] rounded-[4px]',
    glyph: 'size-3',
    stroke: 1.3,
    alpha: 12.5,
  },
  /** Explore's rows: a 24px tile at 9.4% of the tone, a 15px glyph. */
  md: {
    box: 'size-6 rounded-[5px]',
    glyph: 'size-[15px]',
    stroke: 1.4,
    alpha: 9.4,
  },
} as const

/** A class's glyph in its tone on a faint tile of the same tone, as the Paper reference marks objects. */
export function ToneMark({
  cls,
  size = 'sm',
  className,
}: {
  cls: Pick<ObjectClass, 'icon' | 'tone'>
  size?: keyof typeof MARK
  className?: string
}) {
  const mark = MARK[size]
  const ink = toneInk(cls.tone)
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center',
        mark.box,
        className,
      )}
      style={{
        color: ink,
        background: `color-mix(in srgb, ${ink} ${mark.alpha}%, transparent)`,
      }}
    >
      <ClassGlyph
        icon={cls.icon}
        className={mark.glyph}
        strokeWidth={mark.stroke}
      />
    </span>
  )
}

/** A class's icon on its tinted tile; `flat`, its glyph in the tone's ink alone, as a navigator row wears it. */
export function ClassIcon({
  cls,
  size = 'sm',
  flat = false,
  className,
}: {
  cls: Pick<ObjectClass, 'icon' | 'tone'>
  size?: 'sm' | 'md' | 'lg'
  flat?: boolean
  className?: string
}) {
  if (flat)
    return (
      <span
        aria-hidden="true"
        className={cn(
          'inline-flex size-[18px] shrink-0 items-center justify-center',
          TONE_INK[cls.tone],
          className,
        )}
      >
        <ClassGlyph icon={cls.icon} className="size-4" />
      </span>
    )
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-[5px]',
        TONE_TILE[cls.tone],
        size === 'sm' && 'size-[18px]',
        size === 'md' && 'size-6 rounded-md',
        size === 'lg' && 'size-9 rounded-lg',
        className,
      )}
    >
      <ClassGlyph
        icon={cls.icon}
        className={cn(
          size === 'sm' && 'size-3',
          size === 'md' && 'size-3.5',
          size === 'lg' && 'size-5',
        )}
      />
    </span>
  )
}
