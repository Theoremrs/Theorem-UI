// SOURCING: the context-action registry (./context-actions) filled with what Theorem UI already does: a page's note tools for formatting (notes/note-tools), the clipboard, useOpenObject for Open, useUpdateRecord with the class's board field for Move (the same update a board drag makes), and the canvas composer (canvas/composer-state) with CANVAS_ACTIONS for the Theorem group. Each default is a contribution like any other; nothing reads them by name.
import {
  ArrowUpRight,
  Bold,
  Columns2,
  Copy,
  Eye,
  Italic,
  Link2,
  Lightbulb,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  Telescope,
} from 'lucide-react'
import { useCustomizeUi } from '@/components/appearance/customize-store'
import { useContextMenu } from './context-actions'
import { useComposer } from '@/components/canvas/composer-state'
import { MenuRadioGroup, MenuRadioItem } from '@/components/coss/menu'
import {
  blockReferenceAt,
  copyText,
  referenceAt,
} from '@/components/notes/commands/references'
import {
  useEditorViews,
  viewOfPane,
} from '@/components/notes/editor-plugins/editor-views'
import { useNoteTools } from '@/components/notes/note-tools'
import type { NoteMark } from '@/components/notes/note-tools'
import { useNoteView } from '@/components/notes/note-view'
import { useUpdateRecord } from '@/components/records/queries'
import { boardField } from '@/lib/objects/classes'
import { registerContextAction } from './context-actions'
import type {
  ContextAction,
  ContextActionEnv,
  ContextTarget,
} from './context-actions'

const hasContext = (t: ContextTarget) =>
  t.sources.length > 0 || t.records.length > 0

const toolsOf = (t: ContextTarget) =>
  t.toolsKey ? useNoteTools.getState().tools[t.toolsKey] : undefined

/** Opens the composer on exactly the target's documents and records. */
function compose({ target, anchor }: ContextActionEnv, start?: string) {
  useComposer.getState().open({
    anchor,
    sources: target.sources,
    records: target.records,
    at: target.at,
    start,
  })
}

/** The editor of the pane a page action was opened in. */
const pageView = (t: ContextTarget) =>
  viewOfPane(useEditorViews.getState().views, t.toolsKey)

const mark = (
  id: NoteMark,
  label: string,
  icon: ContextAction['icon'],
  order: number,
): ContextAction => ({
  id: `edit.${id}`,
  group: 'edit',
  label,
  icon,
  order,
  applies: (t) => t.origin === 'page' && !!t.quote && !!toolsOf(t),
  run: ({ target }) => toolsOf(target)?.toggleMark(id),
})

const theorem = (
  id: string,
  label: string,
  icon: ContextAction['icon'],
  order: number,
): ContextAction => ({
  id: `theorem.${id}`,
  group: 'theorem',
  label,
  icon,
  order,
  applies: hasContext,
  run: (env) => compose(env, id),
})

/** A board record's column, chosen from a list: the keyboard and touch way to do what a drag does. */
function MoveItems({
  env,
  close,
}: {
  env: ContextActionEnv
  close: () => void
}) {
  const entry = env.target.entry!
  const field = boardField(entry.cls.type)!
  const update = useUpdateRecord(entry.cls.type)
  const variants =
    field.field_type.kind === 'enum' ? field.field_type.variants : []
  const current = entry.record?.values[field.key]
  return (
    <MenuRadioGroup
      value={typeof current === 'string' ? current : ''}
      onValueChange={(value: string) => {
        if (!entry.record || value === current) return
        update.mutate({ id: entry.record.id, patch: { [field.key]: value } })
        close()
      }}
    >
      {variants.map((variant) => (
        <MenuRadioItem key={variant} value={variant}>
          {variant}
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  )
}

export const DEFAULT_CONTEXT_ACTIONS: readonly ContextAction[] = [
  mark('bold', 'Bold', Bold, 10),
  mark('italic', 'Italic', Italic, 20),
  mark('link', 'Link', Link2, 30),
  {
    id: 'edit.copy',
    group: 'edit',
    label: 'Copy',
    icon: Copy,
    order: 40,
    applies: (t) => !!t.quote,
    run: ({ target }) => void navigator.clipboard.writeText(target.quote!),
  },
  {
    id: 'edit.move',
    group: 'edit',
    label: 'Move to',
    icon: Columns2,
    order: 50,
    applies: (t) =>
      !!t.entry?.record &&
      !t.entry.cls.native &&
      !!boardField(t.entry.cls.type),
    submenu: MoveItems,
  },
  {
    id: 'connect.open',
    group: 'connect',
    label: 'Open',
    icon: ArrowUpRight,
    order: 10,
    applies: (t) => !!t.entry,
    run: ({ target, openObject }) => openObject(target.entry!, false),
  },
  {
    id: 'connect.beside',
    group: 'connect',
    label: 'Open beside',
    icon: Columns2,
    order: 20,
    applies: (t) => !!t.entry,
    run: ({ target, openObject }) => openObject(target.entry!, true),
  },
  {
    id: 'connect.open-note',
    group: 'connect',
    label: 'Open note',
    icon: ArrowUpRight,
    order: 30,
    applies: (t) => t.origin === 'canvas' && t.sources.length === 1,
    run: ({ target }) =>
      useNoteView.getState().open(target.sources[0]!.documentId),
  },
  {
    id: 'connect.copy-reference',
    group: 'connect',
    label: 'Copy reference',
    icon: Link2,
    order: 40,
    applies: (t) =>
      !!t.entry || (t.origin === 'page' && t.sources.length === 1),
    // A note's reference is its anchored URL: the heading the cursor is under.
    run: ({ target }) => {
      const documentId =
        target.entry?.documentId ?? target.sources[0]?.documentId
      if (!documentId) return void copyText(target.entry!.ref)
      void copyText(referenceAt(documentId, pageView(target)))
    },
  },
  {
    id: 'connect.copy-block-link',
    group: 'connect',
    label: 'Copy block link',
    icon: Link2,
    order: 45,
    applies: (t) =>
      t.origin === 'page' && !!pageView(t) && t.sources.length === 1,
    run: ({ target }) =>
      void copyText(
        blockReferenceAt(target.sources[0]!.documentId, pageView(target)!),
      ),
  },
  {
    id: 'theorem.ask',
    group: 'theorem',
    label: 'Ask Theorem…',
    icon: Sparkles,
    order: 10,
    // The canvas itself asks with no context, as its right-click always has.
    applies: (t) => hasContext(t) || t.origin === 'canvas',
    run: (env) => compose(env),
  },
  theorem('explain', 'Explain', Lightbulb, 20),
  theorem('evidence', 'Find evidence', ScanSearch, 30),
  theorem('connections', 'Find connections', Telescope, 40),
  theorem('improve', 'Suggest improvements', Sparkles, 50),
  {
    id: 'appearance.customize-this',
    group: 'appearance',
    label: 'Customize this…',
    icon: SlidersHorizontal,
    order: 10,
    applies: () => true,
    run: ({ target }) => {
      const restore = useContextMenu.getState().restore
      useCustomizeUi
        .getState()
        .openCustomizeForElement(target.domElement ?? restore, {
          returnFocus: restore,
          tab: 'controls',
        })
    },
  },
  {
    id: 'appearance.inspect',
    group: 'appearance',
    label: 'Inspect appearance…',
    icon: Eye,
    order: 20,
    applies: () => true,
    run: ({ target }) => {
      const restore = useContextMenu.getState().restore
      useCustomizeUi
        .getState()
        .openCustomizeForElement(target.domElement ?? restore, {
          returnFocus: restore,
          tab: 'inspect',
        })
    },
  },
]

let installed = false

/** Installs the defaults once; a later install of the same id replaces one. */
export function installDefaultContextActions() {
  if (installed) return
  installed = true
  for (const action of DEFAULT_CONTEXT_ACTIONS) registerContextAction(action)
}
