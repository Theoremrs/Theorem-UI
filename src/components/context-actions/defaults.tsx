// SOURCING: the context-action registry (./context-actions) filled with what Theorem UI already does: a page's editor for formatting (notes/page/page-editors), the clipboard, useOpenObject for Open, useUpdateRecord with the class's board field for Move (the same update a board drag makes), and the canvas composer (canvas/composer-state) with CANVAS_ACTIONS for the Theorem group. Each default is a contribution like any other; nothing reads them by name.
import {
  ArrowRightLeft,
  ArrowUpRight,
  Bold,
  CheckSquare,
  Columns2,
  Copy,
  Eye,
  FileSymlink,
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
import { useNoteView } from '@/components/notes/note-view'
import {
  pageEditorIn,
  runPageAction,
} from '@/components/notes/page/page-editors'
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
const pageEditor = (t: ContextTarget) => pageEditorIn(t.toolsKey)

const mark = (
  id: 'bold' | 'italic',
  label: string,
  icon: ContextAction['icon'],
  order: number,
): ContextAction => ({
  id: `edit.${id}`,
  group: 'edit',
  label,
  icon,
  order,
  applies: (t) =>
    t.origin === 'page' &&
    !!t.quote &&
    !!pageEditor(t)?.controller.getState().editable,
  run: ({ target }) =>
    void runPageAction(pageEditor(target), `mark:${id}`, target.selection),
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
    id: 'edit.convertToTask',
    group: 'edit',
    label: 'Convert to task',
    icon: CheckSquare,
    order: 42,
    applies: (t) =>
      t.origin === 'page' &&
      !!pageEditor(t)?.controller.getState().editable,
    run: ({ target }) =>
      void runPageAction(
        pageEditor(target),
        'structure:convert-to-task',
        target.selection,
      ),
  },
  {
    id: 'edit.turnIntoPage',
    group: 'edit',
    label: 'Turn into Page',
    icon: FileSymlink,
    order: 45,
    applies: (t) =>
      t.origin === 'page' &&
      !!pageEditor(t)?.controller.getState().editable,
    run: ({ target }) =>
      void runPageAction(
        pageEditor(target),
        'structure:turn-into-page',
        target.selection,
      ),
  },
  {
    id: 'edit.moveBlocks',
    group: 'edit',
    label: 'Move to…',
    icon: ArrowRightLeft,
    order: 46,
    applies: (t) =>
      t.origin === 'page' &&
      !!pageEditor(t)?.controller.getState().editable,
    run: ({ target }) =>
      void runPageAction(
        pageEditor(target),
        'structure:move-to-note',
        target.selection,
      ),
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
      void copyText(referenceAt(documentId, pageEditor(target)))
    },
  },
  {
    id: 'connect.copy-block-link',
    group: 'connect',
    label: 'Copy block link',
    icon: Link2,
    order: 45,
    applies: (t) =>
      t.origin === 'page' && !!pageEditor(t) && t.sources.length === 1,
    run: ({ target }) =>
      void copyText(
        blockReferenceAt(target.sources[0]!.documentId, pageEditor(target)!),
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
