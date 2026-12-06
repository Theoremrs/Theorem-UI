// SOURCING: lib/workbench/search/everywhere (the SDK's Search Everywhere service: providers, generations, cancellation, budgets, scope, open), its text provider over the runtime's search owner and the maintained provider over the dependency-watch owner (./prepared-evidence's source); coss ui command (CommandDialog, Command over Base UI Autocomplete) for the dialog and the listbox, as the command palette uses them; @tanstack/react-hotkeys (useHotkeys for the chord, useHotkeyRecorder to remap it, formatForDisplay) with zustand persist for the remapped chord, as the Notes shortcuts keep theirs; the Follow bridge's requestReveal to open a file in the shared Editor. Hand-rolled only here: the per-provider status lines under the input, which the service reports and no upstream picker draws.
import {
  formatForDisplay,
  useHotkeyRecorder,
  useHotkeys,
} from '@tanstack/react-hotkeys'
import type { RegisterableHotkey } from '@tanstack/react-hotkeys'
import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { usePreparedIntelligence } from '@/components/code/prepared-evidence'
import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
} from '@/components/coss/command'
import { useFollow } from '@/components/ide/follow'
import { useActiveProject } from '@/components/shell/projects'
import { Button } from '@/components/ui/button'
import { createEverywhere } from '@/lib/workbench/search/everywhere'
import type {
  Everywhere,
  EverywhereItem,
  EverywhereProvider,
  EverywhereState,
  OpenOutcome,
} from '@/lib/workbench/search/everywhere'
import { maintainedProvider } from '@/lib/workbench/search/maintained'
import { textProvider } from '@/lib/workbench/search/providers'
import type { Search } from '@/lib/workbench/search/search'
import { useWorkspaceRuntime } from '@/lib/workbench/workspace-runtime'

/** The chord that opens Search Everywhere until the person remaps it. ⌘K is the command palette's. */
export const DEFAULT_SEARCH_CHORD = 'Mod+Shift+E'

export const useSearchEverywhere = create<{
  open: boolean
  setOpen: (open: boolean) => void
}>()((set) => ({ open: false, setOpen: (open) => set({ open }) }))

/** The remapped chord, per device; `null` unbinds it (the rail entry still opens the picker). */
export const useSearchChord = create<{
  chord: string | null | undefined
  rebind: (chord: string | null) => void
  reset: () => void
}>()(
  persist(
    (set) => ({
      chord: undefined,
      rebind: (chord) => set({ chord }),
      reset: () => set({ chord: undefined }),
    }),
    { name: 'theorem-ui:search-everywhere-chord' },
  ),
)

export const currentChord = (chord: string | null | undefined) =>
  chord === undefined ? DEFAULT_SEARCH_CHORD : chord

/** Binds the chord while /code is shown. */
export function SearchEverywhereChord() {
  const chord = currentChord(useSearchChord((s) => s.chord))
  useHotkeys(
    chord
      ? [
          {
            hotkey: chord as RegisterableHotkey,
            callback: (event: KeyboardEvent) => {
              event.preventDefault()
              const store = useSearchEverywhere.getState()
              store.setOpen(!store.open)
            },
          },
        ]
      : [],
    { ignoreInputs: false, preventDefault: false },
  )
  return null
}

/**
 * The providers for one workspace: the search owner's text hits and the maintained results the dependency-watch
 * owner has committed. Each fails on its own (IDE-015).
 */
export function useEverywhereProviders(
  search:
    Pick<Search, 'workspaceId' | 'query' | 'cancel' | 'onPage'> | undefined,
) {
  const intelligence = usePreparedIntelligence()
  return useMemo<EverywhereProvider[]>(
    () => [
      ...(search ? [textProvider({ search })] : []),
      maintainedProvider({
        read: (signal) =>
          intelligence.readWatches(signal, intelligence.explicit()),
      }),
    ],
    [search, intelligence],
  )
}

type Group = { value: string; items: EverywhereItem[] }

const groupsOf = (items: EverywhereItem[]): Group[] => {
  const groups = new Map<string, EverywhereItem[]>()
  for (const item of items)
    groups.set(item.category, [...(groups.get(item.category) ?? []), item])
  return [...groups].map(([value, members]) => ({ value, items: members }))
}

const keyOf = (item: EverywhereItem) => `${item.providerId}:${item.key}`

function statusLine(
  provider: EverywhereState['providers'][number],
  count: number,
) {
  switch (provider.state) {
    case 'loading':
      return 'searching…'
    case 'failed':
      return `failed: ${provider.failure?.reason ?? 'unknown'}`
    case 'timed_out':
      return 'timed out; results so far are shown'
    case 'partial':
      return `${count} shown, more not loaded`
    case 'done':
      return `${count} result${count === 1 ? '' : 's'}`
  }
}

/**
 * Search Everywhere for /code: one query across the providers, grouped by category, every provider's state shown
 * where its results would be, so one failing leaves the others usable and says why (IDE-015). Opening a file
 * reveals it in the shared Editor; opening evidence links its source; nothing runs from here.
 */
export function SearchEverywhere({
  workspaceId,
  projectId,
  providers,
  initialQuery = '',
}: {
  workspaceId: string
  projectId?: string
  providers: EverywhereProvider[]
  initialQuery?: string
}) {
  const open = useSearchEverywhere((s) => s.open)
  const setOpen = useSearchEverywhere((s) => s.setOpen)
  const [everywhere, setEverywhere] = useState<Everywhere>()
  const [state, setState] = useState<EverywhereState>()
  const [query, setQuery] = useState(initialQuery)
  const [notice, setNotice] = useState<string>()

  // One service per workspace and provider set, disposed (its queries cancelled) when either changes.
  useEffect(() => {
    const service = createEverywhere({ providers, scope: { workspaceId } })
    let live = true
    // As useWorkspaceRuntime hands over its runtime: after the effect, so the render that made it is not redone.
    queueMicrotask(() => {
      if (!live) return
      setEverywhere(service)
      setState(service.state())
    })
    const off = service.subscribe(setState)
    return () => {
      live = false
      off()
      service.dispose()
    }
  }, [providers, workspaceId])

  useEffect(() => {
    if (open && everywhere) void everywhere.setQuery(query)
  }, [everywhere, open, query])

  const items = state?.items ?? []

  const counts = new Map<string, number>()
  for (const item of items)
    counts.set(item.providerId, (counts.get(item.providerId) ?? 0) + 1)

  const reveal = (outcome: OpenOutcome) => {
    switch (outcome.type) {
      case 'navigate':
      case 'stale_location': {
        const line =
          outcome.type === 'navigate' ? outcome.location?.line : undefined
        void useFollow.getState().requestReveal({
          kind: 'file',
          workspaceId,
          ...(projectId ? { projectId } : {}),
          path: outcome.path ?? outcome.resourceId,
          ...(line ? { startLine: line, endLine: line } : {}),
        })
        setOpen(false)
        return
      }
      case 'source':
        window.open(outcome.url, '_blank', 'noopener,noreferrer')
        return
      case 'view':
        setNotice(`${outcome.viewId} is not a view /code opens`)
        return
      case 'gone':
        setNotice(outcome.note)
        return
      case 'refused':
        setNotice(outcome.reason)
    }
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        setNotice(undefined)
        setOpen(next)
      }}
    >
      <CommandDialogPopup
        aria-label="Search Everywhere"
        data-search-everywhere=""
      >
        <Command
          mode="none"
          items={groupsOf(items)}
          itemToStringValue={(item: unknown) => (item as EverywhereItem).title}
          value={query}
          onValueChange={(value, details) => {
            if (
              details.reason !== 'input-change' &&
              details.reason !== 'input-clear'
            )
              return
            setNotice(undefined)
            setQuery(value)
          }}
        >
          <CommandInput
            placeholder="Search files, text and maintained results"
            aria-label="Search Everywhere"
          />
          <ul
            aria-label="Providers"
            className="flex flex-col gap-0.5 px-5 pb-2 text-xs text-muted-foreground"
          >
            {(state?.providers ?? []).map((provider) => (
              <li
                key={provider.id}
                data-provider={provider.id}
                data-provider-state={provider.state}
                {...(provider.state === 'failed' ? { role: 'alert' } : {})}
                className={
                  provider.state === 'failed' ? 'text-redwood' : undefined
                }
              >
                <span className="font-medium">{provider.category}</span>:{' '}
                {statusLine(provider, counts.get(provider.id) ?? 0)}
                {provider.withheld > 0
                  ? `; ${provider.withheld} outside this workspace withheld`
                  : ''}
              </li>
            ))}
          </ul>
          <CommandPanel>
            <CommandList className="max-h-80">
              {(group: Group) => (
                <CommandGroup key={group.value} items={group.items}>
                  <CommandGroupLabel className="px-2 pt-2 pb-1 text-xs text-muted-foreground">
                    {group.value}
                  </CommandGroupLabel>
                  <CommandCollection>
                    {(item: EverywhereItem) => (
                      <CommandItem
                        key={keyOf(item)}
                        value={item}
                        data-result={keyOf(item)}
                        data-result-kind={item.kind}
                        onClick={() =>
                          void everywhere?.open(keyOf(item)).then(reveal)
                        }
                        className="flex flex-col items-start gap-0"
                      >
                        <span className="w-full truncate">{item.title}</span>
                        {item.detail ? (
                          <span className="w-full truncate text-xs text-muted-foreground">
                            {item.detail}
                          </span>
                        ) : null}
                      </CommandItem>
                    )}
                  </CommandCollection>
                </CommandGroup>
              )}
            </CommandList>
            <CommandEmpty>
              {state?.loading
                ? 'Searching…'
                : query
                  ? 'Nothing matches.'
                  : 'Type to search.'}
            </CommandEmpty>
          </CommandPanel>
          <CommandFooter>
            <span role="status" data-search-notice="">
              {notice ?? ''}
            </span>
            <ChordControl />
          </CommandFooter>
        </Command>
      </CommandDialogPopup>
    </CommandDialog>
  )
}

/** The chord that opens the picker, and remapping it: record a new one, clear it, or go back to the default. */
function ChordControl() {
  const chord = useSearchChord((s) => s.chord)
  const { rebind, reset } = useSearchChord.getState()
  const recorder = useHotkeyRecorder({
    onRecord: (hotkey) => rebind(hotkey),
    onClear: () => rebind(null),
  })
  const shown = currentChord(chord)
  return (
    <span className="flex items-center gap-1">
      <Button
        variant="outline"
        size="xs"
        aria-label="Shortcut for Search Everywhere"
        data-search-chord={shown ?? ''}
        onClick={recorder.startRecording}
      >
        {recorder.isRecording
          ? 'Press keys'
          : shown
            ? formatForDisplay(shown)
            : 'None'}
      </Button>
      <Button variant="ghost" size="xs" onClick={reset}>
        Reset
      </Button>
    </span>
  )
}

/**
 * Search Everywhere as /code mounts it: the chord, and the picker over the active project's shared workspace
 * runtime (the same one every Code panel acquires).
 */
export function CodeSearchEverywhere() {
  const { project } = useActiveProject()
  const { runtime } = useWorkspaceRuntime(project?.projectId)
  const providers = useEverywhereProviders(runtime?.search)
  return (
    <>
      <SearchEverywhereChord />
      {runtime ? (
        <SearchEverywhere
          workspaceId={runtime.workspaceId}
          projectId={runtime.projectId}
          providers={providers}
        />
      ) : null}
    </>
  )
}
