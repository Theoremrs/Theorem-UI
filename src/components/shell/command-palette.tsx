// SOURCING: the Notes command registry (components/notes/commands: the Notes commands group, with their shortcuts) and Theorem's Files search through lib/theorem/notes-index/search (the Notes group), as the other groups read their lists; assistant-ui's command-palette element (assistant-ui/elements/command-palette) in coss ui's command dialog backdrop and viewport over a Base UI Dialog, Base UI's glass for menus (glass/menu-glass), @tanstack/react-router (navigation), lib/theorem/models (catalog and pick), lib/theorem/catalog (plugins and skills), lib/theorem/organization (threads across every project)
import { Dialog } from '@base-ui/react/dialog'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType, SVGProps } from 'react'
import { create } from 'zustand'
import {
  CommandPalette as PaletteSurface,
  paletteMatches,
} from '@/components/assistant-ui/elements/command-palette'
import type { PaletteCommand } from '@/components/assistant-ui/elements/command-palette'
import {
  CommandDialog,
  CommandDialogBackdrop,
  CommandDialogPortal,
  CommandDialogViewport,
} from '@/components/coss/command'
import { useMenuGlass } from '@/components/glass/menu-glass'
import { Icon } from '@/components/icons'
import { useCdfPortalAttributes } from '@/components/ui/cdf-profile-scope'
import { appearancePair } from '@/lib/appearance-policy'
import { SETTINGS_GROUPS } from '@/components/settings/sections'
import { useCatalogEntries } from '@/lib/theorem/catalog'
import {
  modelCatalogIssue,
  useModelCatalog,
  usePickedModels,
} from '@/lib/theorem/models'
import {
  attentionLabel,
  primaryProjectId,
  useOrganization,
} from '@/lib/theorem/organization'
import { cn } from '@/lib/utils'
import { useActivityView } from '@/lib/workbench/activity/arrangement'
import { useAgentProfileDialog } from '@/components/agent/agent-profile-dialog'
import { useOrganizationAgentsDialog } from '@/components/agent/agents-dialog-store'
import { useCustomizeUi } from '@/components/appearance/customize-store'
import { useAppearance } from '@/lib/appearance'
import { useShell } from './shell-state'
import {
  displayKey,
  useBoundCommands,
} from '@/components/notes/commands/registry'
import { useAnchors } from '@/components/notes/commands/anchors'
import { installDefaultNotesCommands } from '@/components/notes/commands/defaults'
import {
  mediaObjectRef,
  useMediaPageRequest,
} from '@/components/notes/media/media-page-request'
import { QueryParts } from '@/components/notes/media/query-parts'
import { useOpenObject } from '@/components/objects/object-actions'
import { useNotesWorkspace } from '@/components/notes/notes-workspace-state'
import { useMediaHits } from '@/lib/theorem/notes-index/media'
import { useNoteHits } from '@/lib/theorem/notes-index/search'
import type { NoteHitBlock } from '@/lib/theorem/notes-index/search'
import {
  createNote,
  noteLibraryKey,
  primeNote,
  titledBlocks,
} from '@/lib/theorem/notes'
import {
  projectOfPatch,
  usePatchList,
} from '@/components/patch/patch-sidebar-rows'

installDefaultNotesCommands()

type Entry = {
  id: string
  label: string
  /** Shown faint after the label: a model's vendor, a skill's plugin. */
  hint?: string
  /** Extra words the search matches but the row does not show. */
  keywords?: string
  Mark: ComponentType<SVGProps<SVGSVGElement>>
  /** A check after the label, for the picked model. */
  active?: boolean
  run: () => void
}

type Group = { label: string; items: Entry[] }

export const useCommandPalette = create<{
  open: boolean
  /** What had focus when the palette opened, so a command can hand focus back to it. */
  origin: HTMLElement | null
  /** A command's step that waits until the dialog has closed. */
  afterClose: (() => void) | null
  setOpen: (open: boolean) => void
}>()((set) => ({
  open: false,
  origin: null,
  afterClose: null,
  setOpen: (open) =>
    set(
      open
        ? {
            open,
            origin:
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null,
          }
        : { open },
    ),
}))

/** ⌘K or Ctrl+K anywhere opens the palette. */
function useHotkey() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        const { open, setOpen } = useCommandPalette.getState()
        setOpen(!open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** Whether a note is opened beside by the press that runs a row: Mod+Enter, or Mod-click. */
export type TakeBeside = () => boolean

/** The fragment a note opens at for its first matched block: its `^id`, or its heading. */
const blockFragment = (block?: NoteHitBlock) =>
  block?.blockId ? `^${block.blockId}` : block?.heading

function useGroups(
  close: () => void,
  query: string,
  takeBeside: TakeBeside,
): Group[] {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const hits = useNoteHits(query).data
  const mediaHits = useMediaHits(query).data
  const openObject = useOpenObject()
  const bound = useBoundCommands()
  const workspaceOpen = useNotesWorkspace((s) => !!s.api)
  const { data: catalog = [], list } = useModelCatalog()
  const defaultName = catalog.find((m) => m.ref === list?.defaultRef)?.name
  const { starred, selected, select } = usePickedModels()
  const { plugins, skills } = useCatalogEntries()
  const { data: organization } = useOrganization()
  // The canvases Spaces lists (components/patch); earlier program canvases are retired.
  const { data: canvases = [] } = usePatchList()
  const activityHosted = useActivityView((s) => s.hosts > 0)

  return useMemo(() => {
    const go = (to: string) => () => {
      close()
      void navigate({ to })
    }
    const pick = (ref: string | undefined) => () => {
      select(ref)
      close()
    }
    // Starred models first, then every other model Theorem serves.
    const starredSet = new Set(starred)
    const models = [
      ...starred.flatMap((ref) => catalog.filter((m) => m.ref === ref)),
      ...catalog.filter((m) => !starredSet.has(m.ref)),
    ]
    const projectTitle = new Map(
      organization?.projects.map((p) => [p.projectId, p.title]),
    )
    const threads = [...(organization?.threads ?? [])].sort(
      (a, b) =>
        (b.lastMessageAtMs ?? b.createdAtMs) -
        (a.lastMessageAtMs ?? a.createdAtMs),
    )
    const needle = query.trim()
    const openNote = (documentId: string, fragment?: string) => () => {
      const aside = takeBeside()
      close()
      if (fragment) useAnchors.getState().request(documentId, fragment)
      if (aside && useNotesWorkspace.getState().openBeside(documentId)) return
      void navigate({ to: '/notes/$documentId', params: { documentId } })
    }
    // The last search's hits stay as placeholder data; an empty search has none.
    const notes: Entry[] = (needle ? (hits ?? []) : []).map((hit) => ({
      id: `note:${hit.documentId}`,
      label: hit.title,
      hint: hit.matched === 'alias' ? 'alias' : undefined,
      // The match was made by Theorem, on titles and aliases the row does not show.
      keywords: needle,
      Mark: Icon.Article,
      run: openNote(hit.documentId, blockFragment(hit.blocks?.[0])),
    }))
    if (
      needle &&
      !hits?.some((hit) => hit.title.toLowerCase() === needle.toLowerCase())
    )
      notes.push({
        id: 'note:create',
        label: `Create ${needle}`,
        keywords: needle,
        Mark: Icon.NewNote,
        run: () => {
          const aside = takeBeside()
          close()
          void createNote(titledBlocks(needle)).then((note) => {
            primeNote(queryClient, note)
            void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
            if (
              !aside ||
              !useNotesWorkspace.getState().openBeside(note.documentId)
            )
              void navigate({
                to: '/notes/$documentId',
                params: { documentId: note.documentId },
              })
          })
        },
      })
    // A hit inside media opens the object's page, a PDF at the hit's page.
    const media: Entry[] = (needle ? (mediaHits ?? []) : []).map((hit) => ({
      id: `media:${hit.path}:${hit.page ?? ''}`,
      label: hit.title,
      hint: hit.page ? `p. ${hit.page}` : undefined,
      keywords: needle,
      Mark: Icon.Article,
      run: () => {
        close()
        void mediaObjectRef(hit.path).then((ref) => {
          if (!ref) return
          if (hit.page) useMediaPageRequest.getState().ask(hit.path, hit.page)
          openObject(ref)
        })
      },
    }))
    const notesCommands: Entry[] = workspaceOpen
      ? bound.map(({ command, key }) => ({
          id: `notes-command:${command.id}`,
          label: command.label,
          hint: displayKey(key),
          keywords: `${command.keywords ?? ''} notes`,
          Mark: Icon.Article,
          run: () => {
            close()
            // After the palette has closed, so the command acts on the note beneath it.
            setTimeout(() => command.run({ queryClient }))
          },
        }))
      : []
    const spacesEntries: Entry[] = (organization?.projects ?? [])
      .filter((p) => !p.isInbox)
      .map((space) => ({
        id: `space:${space.projectId}`,
        label: space.title,
        hint: 'Space',
        keywords: `space ${space.title}`,
        Mark: Icon.Spaces,
        run: () => {
          close()
          useShell.getState().setProjectId(space.projectId)
          useShell.getState().setOrganizeOpen(`space-tree:${space.projectId}`, true)
          void navigate({ to: '/spaces', search: { space: space.projectId } })
        },
      }))
    const knownSpaces = new Set(projectTitle.keys())
    const canvasEntries: Entry[] = canvases.map((canvas) => {
      const owningSpaceId = projectOfPatch(canvas, knownSpaces)
      const owningSpaceTitle = owningSpaceId
        ? projectTitle.get(owningSpaceId)
        : undefined
      return {
        id: `canvas:${canvas.id}`,
        label: canvas.title || 'Untitled canvas',
        hint: owningSpaceTitle ?? 'Free canvas',
        keywords: `canvas space ${owningSpaceTitle ?? ''}`,
        Mark: Icon.Canvas,
        run: () => {
          close()
          if (owningSpaceId) useShell.getState().setProjectId(owningSpaceId)
          void navigate({
            to: '/spaces',
            search: owningSpaceId
              ? { patch: canvas.id, space: owningSpaceId }
              : { patch: canvas.id },
          })
        },
      }
    })
    const groups: Group[] = [
      { label: 'Canvases', items: canvasEntries },
      { label: 'Spaces', items: spacesEntries },
      { label: 'Notes', items: notes },
      { label: 'Media', items: media },
      { label: 'Notes commands', items: notesCommands },
      {
        label: 'Threads',
        items: threads.map((thread) => {
          const home = primaryProjectId(thread)
          const [reason] = thread.attention.reasons
          return {
            id: `thread:${thread.threadId}`,
            label: thread.title || 'New chat',
            hint: projectTitle.get(home),
            keywords: [
              thread.summary?.text,
              thread.attention.running && 'running',
              reason && `attention ${attentionLabel(reason)}`,
              thread.later && 'later',
            ]
              .filter(Boolean)
              .join(' '),
            Mark: Icon.Conversation,
            run: () => {
              close()
              useShell.getState().setProjectId(home)
              void navigate({
                to: '/c/$threadId',
                params: { threadId: thread.threadId },
              })
            },
          }
        }),
      },
      {
        label: 'Go to',
        items: [
          { id: 'new-chat', label: 'New chat', Mark: Icon.NewChat, run: go('/') },
          // Offered only where a view can show it: not in Settings, the Vault or a full workspace.
          ...(activityHosted
            ? [
          {
            id: 'agent-activity',
            label: 'Agent activity',
            keywords: 'agents runs work running waiting drawer workspace',
            Mark: Icon.Agent,
            run: () => {
              // Opened once the dialog has finished closing and handed focus back, so the
              // view's own focus move is the last one. Close returns focus to what the palette had.
              const origin = useCommandPalette.getState().origin
              useCommandPalette.setState({
                afterClose: () => {
                  const view = useActivityView.getState()
                  if (view.open) view.close()
                  else view.openView({ origin })
                },
              })
              close()
            },
          },
              ]
            : []),
          {
            id: 'agent-profile',
            label: 'Agent profile',
            keywords: 'agent name character representation theo personality',
            Mark: Icon.Agent,
            run: () => {
              useCommandPalette.setState({
                afterClose: () =>
                  useAgentProfileDialog.getState().setOpen(true),
              })
              close()
            },
          },
          {
            id: 'organization-agents',
            label: 'Agents',
            keywords:
              'agents organization import export package knowledge provider evaluate several',
            Mark: Icon.Agent,
            run: () => {
              useCommandPalette.setState({
                afterClose: () =>
                  useOrganizationAgentsDialog.getState().setOpen(true),
              })
              close()
            },
          },
          ...SETTINGS_GROUPS.flatMap(({ sections }) =>
            sections.map(({ path, label, Mark }) => ({
              id: path,
              label: `Settings: ${label}`,
              Mark,
              run: go(path),
            })),
          ),
        ],
      },
      {
        label: 'Appearance',
        items: [
          {
            id: 'appearance:customize-this',
            label: 'Customize this',
            hint: 'Focused element',
            keywords:
              'customize this appearance inspector corners squircle font glass liquid gradient',
            Mark: Icon.Layout,
            run: () => {
              const origin = useCommandPalette.getState().origin
              useCommandPalette.setState({
                afterClose: () =>
                  useCustomizeUi.getState().openCustomizeForElement(origin, {
                    returnFocus: origin,
                    tab: 'controls',
                  }),
              })
              close()
            },
          },
          {
            id: 'appearance:customize-composer',
            label: 'Customize composer & draft',
            keywords:
              'composer draft squircle round square radius glass liquid lines budget manrope',
            Mark: Icon.Layout,
            run: () => {
              const origin = useCommandPalette.getState().origin
              useCommandPalette.setState({
                afterClose: () =>
                  useCustomizeUi
                    .getState()
                    .openCustomizeForTargetId('composer', {
                      returnFocus: origin,
                      tab: 'controls',
                    }),
              })
              close()
            },
          },
          {
            id: 'appearance:customize-typography',
            label: 'Customize typography & fonts',
            keywords:
              'fonts typography ibm plex sans manrope inter paper mono measure rhythm detach link',
            Mark: Icon.Article,
            run: () => {
              const origin = useCommandPalette.getState().origin
              useCommandPalette.setState({
                afterClose: () =>
                  useCustomizeUi
                    .getState()
                    .openCustomizeForTargetId('assistant-response', {
                      returnFocus: origin,
                      tab: 'controls',
                      group: 'type',
                    }),
              })
              close()
            },
          },
          {
            id: 'appearance:inspect',
            label: 'Inspect appearance property',
            keywords:
              'inspect appearance provenance inherited resolved font italic capability',
            Mark: Icon.Layout,
            run: () => {
              const origin = useCommandPalette.getState().origin
              useCommandPalette.setState({
                afterClose: () =>
                  useCustomizeUi.getState().openCustomizeForElement(origin, {
                    returnFocus: origin,
                    tab: 'inspect',
                  }),
              })
              close()
            },
          },
          {
            id: 'appearance:safe-mode',
            label: 'Toggle Safe Appearance Mode',
            hint: 'Ctrl+Shift+Alt+R',
            keywords: 'safe appearance recovery reset broken css',
            Mark: Icon.Layout,
            run: () => {
              const cur = useAppearance.getState().safeMode
              useAppearance.getState().setSafeAppearanceMode(!cur)
              close()
            },
          },
        ],
      },
      {
        label: 'Models',
        items: [
          {
            id: 'model:default',
            label: 'Default model',
            hint: defaultName,
            keywords: 'default model',
            Mark: Icon.Model,
            active: !selected,
            run: pick(undefined),
          },
          ...models.map((model) => ({
            id: `model:${model.ref}`,
            label: model.name,
            hint: model.vendor,
            keywords: model.ref,
            Mark: starredSet.has(model.ref) ? Icon.Star : Icon.Model,
            active: selected === model.ref,
            run: pick(model.ref),
          })),
        ],
      },
      {
        label: 'Plugins',
        items: plugins.map((plugin) => ({
          id: `plugin:${plugin.id}`,
          label: plugin.name,
          hint: plugin.description,
          Mark: Icon.Plugin,
          run: go('/settings/plugins'),
        })),
      },
      {
        label: 'Skills',
        items: skills.map((skill) => ({
          id: `skill:${skill.id}`,
          label: skill.name,
          hint: skill.plugin,
          keywords: skill.description,
          Mark: Icon.Article,
          run: go('/settings/plugins'),
        })),
      },
    ]
    return groups.filter((group) => group.items.length)
  }, [
    catalog,
    defaultName,
    starred,
    selected,
    select,
    plugins,
    skills,
    organization,
    canvases,
    activityHosted,
    navigate,
    close,
    hits,
    mediaHits,
    openObject,
    query,
    takeBeside,
    bound,
    workspaceOpen,
    queryClient,
  ])
}

/** The ⌘K palette: places, models, plugins and skills, filtered as the person types. */
export function CommandPalette() {
  useHotkey()
  const open = useCommandPalette((s) => s.open)
  const setOpen = useCommandPalette((s) => s.setOpen)
  const { dataAttributes, scopeStyle } = useCdfPortalAttributes()
  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen) return
        const { afterClose } = useCommandPalette.getState()
        useCommandPalette.setState({ afterClose: null })
        afterClose?.()
      }}
    >
      <CommandDialogPortal>
        <CommandDialogBackdrop />
        <CommandDialogViewport>
          <Dialog.Popup
            aria-label="Command palette"
            {...dataAttributes}
            {...appearancePair('primary', 'popover')}
            style={scopeStyle}
            className="w-full max-w-xl overscroll-contain outline-none transition-[scale,opacity] duration-(--duration-snap) ease-snap data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0"
          >
            {open && <Palette close={() => setOpen(false)} />}
          </Dialog.Popup>
        </CommandDialogViewport>
      </CommandDialogPortal>
    </CommandDialog>
  )
}

/** The palette's contents, mounted while it is open so each opening starts empty. */
function Palette({ close }: { close: () => void }) {
  const { list, error } = useModelCatalog()
  const issue = modelCatalogIssue(list, error)
  const [query, setQuery] = useState('')
  const beside = useRef(false)
  const takeBeside = useCallback(() => {
    const aside = beside.current
    beside.current = false
    return aside
  }, [])
  const groups = useGroups(close, query, takeBeside)
  const glass = useMenuGlass('navigation')
  const { commands, runs } = useMemo(() => {
    const runs = new Map<string, () => void>()
    const commands: PaletteCommand[] = groups.flatMap((group) =>
      group.items.map((entry) => {
        runs.set(entry.id, entry.run)
        return {
          id: entry.id,
          label: entry.label,
          group: group.label,
          hint: entry.hint,
          keywords: entry.keywords,
          active: entry.active,
          icon: <entry.Mark className="size-4 shrink-0 text-ink-muted" />,
        }
      }),
    )
    return { commands, runs }
  }, [groups])
  const [activeId, setActiveId] = useState('')
  // The first command the query keeps is the one Enter runs until the arrows move.
  const shown = paletteMatches(commands, query)
  const active = shown.some((c) => c.id === activeId)
    ? activeId
    : (shown[0]?.id ?? '')

  return (
    <div
      ref={glass.attach}
      className={cn('rounded-[20px]', glass.className)}
      // Mod+Enter or Mod-click runs a note row beside the focused pane.
      onKeyDownCapture={(event) => {
        if (event.key === 'Enter')
          beside.current = event.metaKey || event.ctrlKey
      }}
      onClickCapture={(event) => {
        beside.current = event.metaKey || event.ctrlKey
      }}
    >
      <QueryParts query={query} />
      <PaletteSurface
        commands={commands}
        query={query}
        activeId={active}
        onQueryChange={(next) => {
          setQuery(next)
          setActiveId('')
        }}
        onActiveChange={setActiveId}
        onRun={(id) => runs.get(id)?.()}
        placeholder="Search canvases, spaces, notes, threads, models and settings"
        className={cn(
          'max-w-none',
          glass.className && 'bg-transparent dark:bg-transparent',
        )}
      />
      {issue && (
        <p role="alert" className="px-3.5 pb-3 text-xs text-ink-muted">
          {issue}
        </p>
      )}
    </div>
  )
}
