import {
  Bold,
  Check,
  ChevronDown,
  ChevronUp,
  Code,
  EllipsisVertical,
  GripVertical,
  Heading,
  Italic,
  Link,
  List,
  Pilcrow,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Trash,
  Underline,
  Undo2,
  Unlink,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'

export type EditorcnIcons = Readonly<Record<string, ReactNode>>

const icon = (Glyph: LucideIcon) => (
  <Glyph aria-hidden="true" focusable="false" className="ec-icon" />
)

/** Default Lucide icons, keyed by descriptor and overridable through Editorcn. */
export const DEFAULT_ICONS: EditorcnIcons = {
  bold: icon(Bold),
  italic: icon(Italic),
  underline: icon(Underline),
  strike: icon(Strikethrough),
  code: icon(Code),
  link: icon(Link),
  unlink: icon(Unlink),
  clear: icon(RemoveFormatting),
  undo: icon(Undo2),
  redo: icon(Redo2),
  paragraph: icon(Pilcrow),
  heading: icon(Heading),
  quote: icon(Quote),
  list: icon(List),
  'move-up': icon(ChevronUp),
  'move-down': icon(ChevronDown),
  delete: icon(Trash),
  plus: icon(Plus),
  grip: icon(GripVertical),
  'chevron-down': icon(ChevronDown),
  more: icon(EllipsisVertical),
  check: icon(Check),
}
