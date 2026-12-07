// SOURCING: Base UI Menu through coss ui (Move to, In folders, Trash and Restore, the way the project switcher picks one of several), ui/button, @tanstack/react-router (a promoted note opens at its own route), the note library's mutations (Theorem Documents v2: retire, restore, promote), the note folders (Theorem's document collections: the filing correction, and one receipted membership per folder)
import { Menu } from '@base-ui/react/menu'
import { useNavigate } from '@tanstack/react-router'
import { Download, Folder, FolderPlus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import {
  Menu as PaneMenu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from '@/components/coss/menu'
import { ChromeMenuPopup, menuItem } from '@/components/shell/chrome-menu'
import { Button, buttonVariants } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  useFiledFolder,
  useMembership,
  useMoveNote,
  useNoteFolders,
} from '@/lib/theorem/note-folders'
import {
  noteEntry,
  useNoteLifecycle,
  usePromoteNote,
} from '@/lib/theorem/note-library'
import type { Note } from '@/lib/theorem/notes'
import {
  DeleteForeverButton,
  DeleteForeverDialog,
} from '@/components/notes/history/confirm-removal'
import { noteFilesPath } from '@/components/notes/io/export-actions'
import { useMarkdownExport } from '@/lib/theorem/notes-index/io'

const TOP_LEVEL = ''

/**
 * What `Move to` shows when nothing names one folder: a note in several folders
 * with no filing receipt read yet. It matches no item, so none is ticked, rather
 * than one folder being picked for the person.
 */
const NO_PRIMARY = 'no-primary'

/**
 * Where `Move to` says the note is filed: the shelf its filing receipt names,
 * and only a single membership when no receipt has been read. `homeId` is the
 * top level, which `Move to` calls "No folder".
 */
const filedValue = (
  held: readonly string[],
  filed: string | undefined,
  homeId: string | undefined,
) => {
  if (filed !== undefined) return filed === homeId ? TOP_LEVEL : filed
  return held.length === 1 ? (held[0] ?? NO_PRIMARY) : NO_PRIMARY
}

/**
 * A pane's menu in the notes workspace, behind the chevron beside its
 * title: where the note is filed, the Trash, and closing the pane. Agent
 * memory is never trashed through the document product, so its menu only
 * closes. A failed change says so beside the title.
 */
export function NoteMenu({
  note,
  onClose,
  onTrashed,
}: {
  note: Note
  onClose: () => void
  /** The note went to the Trash; its pane closes. */
  onTrashed: () => void
}) {
  const lifecycle = useNoteLifecycle()
  const folders = useNoteFolders()
  const move = useMoveNote()
  const member = useMembership()
  const [confirming, setConfirming] = useState(false)
  const exporting = useMarkdownExport()
  const owned = noteEntry(note).source !== 'encoded'
  const action = note.retired ? 'restore' : 'retire'
  const filing = owned && !note.retired ? folders.data : undefined
  const filed = useFiledFolder(
    owned && !note.retired ? note.documentId : undefined,
  )
  const held = filing?.foldersOf.get(note.documentId) ?? []
  const current = filing
    ? filedValue(held, filed.data, filing.homeId)
    : TOP_LEVEL
  const error = lifecycle.error ?? move.error ?? member.error ?? exporting.error
  return (
    <>
      <PaneMenu>
        <MenuTrigger
          data-tab-menu=""
          aria-label={`${note.title || 'Note'} options`}
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-ink-muted outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus data-popup-open:bg-hover data-popup-open:text-ink"
        >
          <Icon.ChevronDown className="size-3.5" />
        </MenuTrigger>
        <MenuPopup side="bottom" align="start" className="min-w-48">
          {filing && filing.folders.length > 0 && (
            <MenuSub>
              <MenuSubTrigger disabled={move.isPending}>
                <Folder aria-hidden="true" />
                Move to
              </MenuSubTrigger>
              <MenuSubPopup className="min-w-44">
                <MenuRadioGroup
                  value={current}
                  onValueChange={(value: string) => {
                    if (value === current || value === NO_PRIMARY) return
                    move.mutate({
                      documentId: note.documentId,
                      to: value === TOP_LEVEL ? null : value,
                      from: filed.data ?? null,
                    })
                  }}
                >
                  <MenuRadioItem value={TOP_LEVEL}>No folder</MenuRadioItem>
                  {filing.folders.map((folder) => (
                    <MenuRadioItem
                      key={folder.collectionId}
                      value={folder.collectionId}
                    >
                      {folder.name}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
          )}
          {filing && filing.folders.length > 0 && (
            <MenuSub>
              <MenuSubTrigger disabled={member.isPending}>
                <FolderPlus aria-hidden="true" />
                In folders
              </MenuSubTrigger>
              <MenuSubPopup className="min-w-44">
                {filing.folders.map((folder) => {
                  const is = held.includes(folder.collectionId)
                  const isFiled = filed.data === folder.collectionId
                  return (
                    <MenuCheckboxItem
                      key={folder.collectionId}
                      checked={is}
                      disabled={member.isPending || isFiled}
                      title={
                        isFiled
                          ? 'Filed here: Move to moves it elsewhere'
                          : undefined
                      }
                      onCheckedChange={(checked) =>
                        member.mutate({
                          documentId: note.documentId,
                          collectionId: folder.collectionId,
                          member: checked,
                        })
                      }
                    >
                      {folder.name}
                      {isFiled && (
                        <span className="sr-only"> (filed here)</span>
                      )}
                    </MenuCheckboxItem>
                  )
                })}
              </MenuSubPopup>
            </MenuSub>
          )}
          {owned && (
            <MenuItem
              disabled={lifecycle.isPending}
              onClick={() =>
                lifecycle.mutate(
                  { action, documentId: note.documentId },
                  {
                    onSuccess: () => {
                      if (action === 'retire') onTrashed()
                    },
                  },
                )
              }
            >
              {note.retired ? <Icon.Undo /> : <Icon.Delete />}
              {note.retired ? 'Restore' : 'Move to Trash'}
            </MenuItem>
          )}
          {owned && note.retired && (
            <MenuItem onClick={() => setConfirming(true)}>
              <Trash2 />
              Delete forever
            </MenuItem>
          )}
          {owned && !note.retired && (
            <MenuItem
              onClick={() =>
                void noteFilesPath(note.documentId, note.title).then((path) =>
                  exporting.mutate({
                    scope: { paths: [path] },
                    filename: `${note.title.trim() || 'note'}.zip`,
                  }),
                )
              }
            >
              <Download />
              Export as Markdown
            </MenuItem>
          )}
          {owned && <MenuSeparator />}
          <MenuItem onClick={onClose}>
            <Icon.Close />
            Close pane
          </MenuItem>
        </MenuPopup>
      </PaneMenu>
      <DeleteForeverDialog
        documentId={note.documentId}
        title={noteEntry(note).title}
        open={confirming}
        onOpenChange={setConfirming}
        onDeleted={onTrashed}
      />
      {error && (
        <span role="alert" className="max-w-48 truncate text-xs text-error-ink">
          {describeError(error, 'document')}
        </span>
      )}
    </>
  )
}

/** Trash or Restore. Agent memory is never trashed through the document product. */
export function NoteActions({ note }: { note: Note }) {
  const navigate = useNavigate()
  const lifecycle = useNoteLifecycle()
  if (noteEntry(note).source === 'encoded') return null
  const action = note.retired ? 'restore' : 'retire'
  return (
    <>
      {!note.retired && <MoveToFolder documentId={note.documentId} />}
      {lifecycle.error && (
        <span role="alert" className="truncate text-xs text-error-ink">
          {describeError(lifecycle.error, 'document')}
        </span>
      )}
      <Button
        variant="ghost"
        size="xs"
        disabled={lifecycle.isPending}
        onClick={() =>
          lifecycle.mutate(
            { action, documentId: note.documentId },
            {
              onSuccess: () => {
                if (action === 'retire') void navigate({ to: '/notes' })
              },
            },
          )
        }
      >
        {note.retired ? (
          <>
            <Icon.Undo />
            Restore
          </>
        ) : (
          <>
            <Icon.Delete />
            Move to Trash
          </>
        )}
      </Button>
      {note.retired && (
        <DeleteForeverButton
          documentId={note.documentId}
          title={noteEntry(note).title}
          onDeleted={() => void navigate({ to: '/notes' })}
        />
      )}
    </>
  )
}

/** Move the open note into a folder or out to the top level, without dragging. */
function MoveToFolder({ documentId }: { documentId: string }) {
  const folders = useNoteFolders()
  const filed = useFiledFolder(documentId)
  const move = useMoveNote()
  const member = useMembership()
  if (!folders.data?.folders.length) return null
  const held = folders.data.foldersOf.get(documentId) ?? []
  const current = filedValue(held, filed.data, folders.data.homeId)
  const error = move.error ?? member.error
  const options = [
    { value: TOP_LEVEL, name: 'No folder' },
    ...folders.data.folders.map((folder) => ({
      value: folder.collectionId,
      name: folder.name,
    })),
  ]
  return (
    <>
      {error && (
        <span role="alert" className="truncate text-xs text-error-ink">
          {describeError(error, 'document')}
        </span>
      )}
      <Menu.Root>
        <Menu.Trigger
          className={buttonVariants({ variant: 'ghost', size: 'xs' })}
          disabled={move.isPending}
        >
          <Folder aria-hidden="true" />
          Move to
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            side="bottom"
            align="end"
            sideOffset={4}
            className="z-50"
          >
            <ChromeMenuPopup className="min-w-44">
              <Menu.RadioGroup
                value={current}
                onValueChange={(value) => {
                  if (value === current || value === NO_PRIMARY) return
                  move.mutate({
                    documentId,
                    to: value === TOP_LEVEL ? null : String(value),
                    from: filed.data ?? null,
                  })
                }}
              >
                {options.map((option) => (
                  <Menu.RadioItem
                    key={option.value || 'top-level'}
                    value={option.value}
                    closeOnClick
                    className={`${menuItem} data-checked:font-medium`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {option.name}
                    </span>
                    <Menu.RadioItemIndicator>
                      <Icon.Check className="size-3.5" />
                    </Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
              {/* The note's own folders, one check each: this is the explicit
                  membership, and it moves nothing. */}
              <Menu.Separator className="my-1 h-px bg-separator" />
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger
                  className={menuItem}
                  disabled={member.isPending}
                >
                  <FolderPlus aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">In folders</span>
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner
                    side="inline-end"
                    sideOffset={-4}
                    className="z-50"
                  >
                    <ChromeMenuPopup className="min-w-44">
                      {folders.data.folders.map((folder) => {
                        const is = held.includes(folder.collectionId)
                        const isFiled = filed.data === folder.collectionId
                        return (
                          <Menu.CheckboxItem
                            key={folder.collectionId}
                            checked={is}
                            disabled={member.isPending || isFiled}
                            label={`In the folder ${folder.name}`}
                            title={
                              isFiled
                                ? 'Filed here: Move to moves it elsewhere'
                                : undefined
                            }
                            className={menuItem}
                            onCheckedChange={(checked) =>
                              member.mutate({
                                documentId,
                                collectionId: folder.collectionId,
                                member: checked,
                              })
                            }
                          >
                            <Menu.CheckboxItemIndicator className="flex size-4 items-center justify-center">
                              <Icon.Check className="size-3.5" />
                            </Menu.CheckboxItemIndicator>
                            <span className="min-w-0 flex-1 truncate">
                              {folder.name}
                              {isFiled && (
                                <span className="sr-only"> (filed here)</span>
                              )}
                            </span>
                          </Menu.CheckboxItem>
                        )
                      })}
                    </ChromeMenuPopup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
            </ChromeMenuPopup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </>
  )
}

/**
 * Whether Notes mode says more than the editor's own read-only notice: the
 * note is in the Trash, or an agent wrote it and it can be made editable.
 */
export const hasOwnNotice = (note: Note) =>
  note.retired || Boolean(noteEntry(note).promotion)

export function ReadOnlyNotice({ note }: { note: Note }) {
  const navigate = useNavigate()
  const promote = usePromoteNote()
  const { promotion } = noteEntry(note)
  if (note.retired || !promotion)
    return <span>In the Trash. Restore it to edit it.</span>
  return (
    <>
      <span className="me-auto">
        An agent wrote this from its memory. Make an editable copy to change it.
      </span>
      {promote.error && (
        <span role="alert" className="text-error-ink">
          {describeError(promote.error, 'document')}
        </span>
      )}
      <Button
        variant="outline"
        size="xs"
        disabled={promote.isPending}
        onClick={() =>
          promote.mutate(
            { ...promotion, title: note.title },
            {
              onSuccess: ({ promotedDocument }) =>
                void navigate({
                  to: '/notes/$documentId',
                  params: { documentId: promotedDocument.documentId },
                }),
            },
          )
        }
      >
        Make editable
      </Button>
    </>
  )
}
