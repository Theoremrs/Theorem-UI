// SOURCING: assistant-ui's command-palette element (assistant-ui/elements/command-palette) in coss ui's command dialog backdrop and viewport over a Base UI Dialog, Base UI's glass for menus (glass/menu-glass), @tanstack/react-router (navigation), lib/theorem/models (catalog and pick), lib/theorem/catalog (plugins and skills), lib/theorem/organization (threads across every project)
import { Dialog } from '@base-ui/react/dialog'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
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
import { SETTINGS_GROUPS } from '@/components/settings/sections'
import {
  DOCUMENT_HOST_PROFILE,
  packageKey,
  primarySurfaces,
  resolveRegistration,
} from '@/lib/blocks/primary-surface-host'
import type {
  HostProfile,
  PrimarySurfaceProps,
  PrimarySurfaces,
} from '@/lib/blocks/primary-surface-host'
import { useCatalogEntries } from '@/lib/theorem/catalog'
import { modelCatalogIssue, useModelCatalog, usePickedModels } from '@/lib/theorem/models'
import {
  attentionLabel,
  primaryProjectId,
  useOrganization,
} from '@/lib/theorem/organization'
import { usePrimarySurfacePreferences } from '@/lib/theorem/primary-surface-preferences'
import { cn } from '@/lib/utils'
import { useActivityView } from '@/lib/workbench/activity/arrangement'
import { useAgentProfileDialog } from '@/components/agent/agent-profile-dialog'
import { useOrganizationAgentsDialog } from '@/components/agent/agents-dialog-store'
import {
  getPrimarySurfaceMeta,
  usePrimarySurfaceCatalogRevision,
} from './generated-primary-surface'
import { useSessionIdentity } from './projects'
import { useShell } from './shell-state'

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

type PaletteSurfaceOptions = {
  projectId?: string
  registry: PrimarySurfaces<ComponentType<PrimarySurfaceProps>>
  profile: HostProfile
}

function useGroups(close: () => void, surface: PaletteSurfaceOptions): Group[] {
  const navigate = useNavigate()
  const { data: catalog = [], list } = useModelCatalog()
  const defaultName = catalog.find((m) => m.ref === list?.defaultRef)?.name
  const { starred, selected, select } = usePickedModels()
  const { plugins, skills } = useCatalogEntries()
  const { data: organization } = useOrganization()
  const activityHosted = useActivityView((s) => s.hosts > 0)
  const identity = useSessionIdentity()
  const shellProjectId = useShell((s) => s.projectId)
  const activeProjectId = surface.projectId ?? shellProjectId
  const registryRevision = useSyncExternalStore(
    surface.registry.subscribe,
    surface.registry.revision,
  )
  const catalogRevision = usePrimarySurfaceCatalogRevision()

  return useMemo(() => {
    void registryRevision
    void catalogRevision
    const go = (to: string) => () => {
      close()
      void navigate({ to })
    }
    const pick = (ref: string | undefined) => () => {
      select(ref)
      close()
    }
    const shellRegistrations = surface.registry
      .registrations()
      .filter((reg) => reg.role === 'shell')
    const fallbackReg = surface.registry.fallbackFor('shell')
    const currentPlacement = surface.registry.defaultFor(
      'shell',
      'project',
      surface.profile,
    )
    const activeSurfaceKey = currentPlacement?.ok
      ? packageKey(currentPlacement.surface.package)
      : undefined
    const primarySurfaceItems: Entry[] =
      shellRegistrations.length > 1
        ? shellRegistrations
            .filter(
              (reg) =>
                (fallbackReg !== undefined &&
                  packageKey(reg.package) === packageKey(fallbackReg.package)) ||
                resolveRegistration(reg, surface.profile, 'project').ok,
            )
            .map((reg) => {
              const key = packageKey(reg.package)
              const isFallback =
                fallbackReg !== undefined &&
                key === packageKey(fallbackReg.package)
              const meta = getPrimarySurfaceMeta(reg.package)
              return {
                id: `surface:${key}`,
                label: isFallback
                  ? 'Return to shipping shell'
                  : (meta?.title ?? reg.package.id),
                hint: isFallback ? 'Default' : `v${reg.package.version}`,
                keywords: `surface primary shell ${reg.package.id} ${key}`,
                Mark: Icon.Apps,
                active: activeSurfaceKey === key,
                run: () => {
                  close()
                  const scope =
                    identity && activeProjectId
                      ? {
                          tenantId: identity.tenantId,
                          principalId: identity.principalId,
                          projectId: activeProjectId,
                          role: 'shell' as const,
                        }
                      : undefined
                  if (isFallback) {
                    surface.registry.clearSelection('shell')
                    if (scope) {
                      usePrimarySurfacePreferences
                        .getState()
                        .clearSelection(scope)
                    }
                    return
                  }
                  const placed = surface.registry.select(
                    reg.package,
                    'project',
                    surface.profile,
                  )
                  if (placed.ok && scope) {
                    usePrimarySurfacePreferences.getState().setSelection(scope, {
                      packageId: reg.package.id,
                      version: reg.package.version,
                      ...(meta?.documentId !== undefined && {
                        documentId: meta.documentId,
                      }),
                    })
                  }
                },
              }
            })
        : []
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
    const groups: Group[] = [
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
        label: 'Primary surfaces',
        items: primarySurfaceItems,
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
    activityHosted,
    navigate,
    close,
    identity,
    activeProjectId,
    surface.registry,
    surface.profile,
    registryRevision,
    catalogRevision,
  ])
}

/** The ⌘K palette: places, models, plugins, skills and primary surfaces, filtered as the person types. */
export function CommandPalette({
  projectId,
  registry = primarySurfaces,
  profile = DOCUMENT_HOST_PROFILE,
}: {
  projectId?: string
  registry?: PrimarySurfaces<ComponentType<PrimarySurfaceProps>>
  profile?: HostProfile
} = {}) {
  useHotkey()
  const open = useCommandPalette((s) => s.open)
  const setOpen = useCommandPalette((s) => s.setOpen)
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
            className="w-full max-w-xl outline-none transition-[scale,opacity] duration-(--duration-snap) ease-snap data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0"
          >
            {open && (
              <Palette
                close={() => setOpen(false)}
                surface={{ projectId, registry, profile }}
              />
            )}
          </Dialog.Popup>
        </CommandDialogViewport>
      </CommandDialogPortal>
    </CommandDialog>
  )
}

/** The palette's contents, mounted while it is open so each opening starts empty. */
function Palette({
  close,
  surface,
}: {
  close: () => void
  surface: PaletteSurfaceOptions
}) {
  const { list, error } = useModelCatalog()
  const issue = modelCatalogIssue(list, error)
  const groups = useGroups(close, surface)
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
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState('')
  // The first command the query keeps is the one Enter runs until the arrows move.
  const shown = paletteMatches(commands, query)
  const active = shown.some((c) => c.id === activeId)
    ? activeId
    : (shown[0]?.id ?? '')

  return (
    <div ref={glass.attach} className={cn('rounded-[20px]', glass.className)}>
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
        placeholder="Search threads, models, plugins, skills and settings"
        className={cn('max-w-none', glass.className && 'bg-transparent dark:bg-transparent')}
      />
      {issue && (
        <p role="alert" className="px-3.5 pb-3 text-xs text-ink-muted">
          {issue}
        </p>
      )}
    </div>
  )
}
