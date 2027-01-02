// SOURCING: coss ui Button, in the strip shape of ./layout-status. A strip in the surface rather than a dialog: nothing takes focus or an Enter press on its own, and every file stays usable beside it.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { PROBLEMS } from '@/lib/workbench/trust/folder-trust'
import type {
  FolderEntry,
  FolderTrust,
  FolderTrustSnapshot,
} from '@/lib/workbench/trust/folder-trust'

/** Which part of the workspace the strip stands over, so it can say what is missing there. */
export type TrustSurface =
  'workspace' | 'editor' | 'terminal' | 'review' | 'diagnostics' | 'debug'

const OFF: Record<TrustSurface, string> = {
  workspace:
    'Language help, run, tests, debug and source control are off. You can still open, read and edit, and use the terminal.',
  editor: 'Language help is off. You can still read and edit.',
  terminal:
    'The terminal still works. Language help, run, tests, debug and source control are off.',
  review: 'Source control is off, so changes may be missing here.',
  diagnostics:
    'Language help is off, so an empty list does not mean there are no problems.',
  debug: 'Debugging is off.',
}

const STILL_ON: Record<TrustSurface, string> = {
  workspace:
    'Language help, run, tests, debug and source control still work in this folder.',
  editor: 'Language help, reading and editing still work in this folder.',
  terminal: 'This folder and the terminal still work.',
  review: 'Source control still works in this folder.',
  diagnostics: 'Language help still works in this folder.',
  debug: 'Debugging still works in this folder.',
}

const WHY =
  'Language help, run, tests, debug and source control can run code that comes with a folder.'

const UNSAVED =
  'The restriction is in force, but it could not be saved and may not survive a restart.'

/** Why a folder that was not opened is asked about. */
const LISTED = new Map([
  ['submodule_parent', 'This repository keeps the Git data of a submodule.'],
  ['main_repository', 'A linked worktree belongs to this repository.'],
  ['git_directory', 'A folder\u2019s .git entry points to this Git directory.'],
  ['starts_here', 'Something you tried to start would run in this folder.'],
  [
    'enclosing_repository',
    'This repository is around another folder that needs trust.',
  ],
])
const LISTED_OTHERWISE = 'Theorem asks about this folder too.'

/** The reasons for which nothing in the opened folder starts until the listed one is trusted. */
const NEEDED = new Set([
  'main_repository',
  'git_directory',
  'submodule_parent',
  'enclosing_repository',
])

const PERSON =
  'The signed-in person has to decide this. Ask them to open this workspace and answer.'

/** One page can hold several strips, so a refused start is said once, from one region of the page's own. */
const ANNOUNCER = '[data-folder-trust-announcer]'
/** Last announced refusal count, tied to both the live region element and the workspace. */
const announced = new WeakMap<Element, WeakMap<FolderTrust, number>>()
/** Active strips per workspace, so unmounting a workspace's last strip clears its text. */
const stripsByTrust = new WeakMap<FolderTrust, number>()
let lastAnnouncedBy: FolderTrust | undefined
let pendingAnnouncement: ReturnType<typeof setTimeout> | undefined
let strips = 0

function cancelPendingAnnouncement() {
  if (pendingAnnouncement === undefined) return
  clearTimeout(pendingAnnouncement)
  pendingAnnouncement = undefined
}

function clearAnnouncer(owner?: FolderTrust) {
  if (owner !== undefined && lastAnnouncedBy !== owner) return
  cancelPendingAnnouncement()
  lastAnnouncedBy = undefined
  const region = document.querySelector(ANNOUNCER)
  if (region) region.textContent = ''
}

function announcer(): Element {
  let region = document.querySelector(ANNOUNCER)
  if (!region) {
    region = document.createElement('p')
    region.setAttribute('data-folder-trust-announcer', '')
    region.setAttribute('role', 'status')
    region.className = 'sr-only'
    document.body.append(region)
  }
  return region
}

function announcedCount(region: Element, trust: FolderTrust): number {
  return announced.get(region)?.get(trust) ?? 0
}

function markAnnounced(region: Element, trust: FolderTrust, count: number) {
  let forRegion = announced.get(region)
  if (!forRegion) {
    forRegion = new WeakMap()
    announced.set(region, forRegion)
  }
  forRegion.set(trust, count)
}

/** A path as it is, with the characters that could hide or reorder part of it written out. */
export const visiblePath = (path: string) =>
  path.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`,
  )

const slashed = (value: string) =>
  value.replaceAll('\\', '/').replace(/\/+$/, '') + '/'

/** Whether `path` holds the opened folder. */
const isAround = (path: string, opened: string) =>
  slashed(path) !== slashed(opened) && slashed(opened).startsWith(slashed(path))

const isInside = (path: string, opened: string) => isAround(opened, path)

function placeOf(entry: FolderEntry, opened: string): string {
  if (entry.path === opened) return 'This folder'
  if (isAround(entry.path, opened))
    return entry.reason === 'starts_here'
      ? 'A folder around this one'
      : 'The repository around this folder'
  if (isInside(entry.path, opened)) return 'A folder inside this one'
  return 'Another folder'
}

const STATE_WORDS = {
  unasked: 'Not answered',
  trusted: 'Trusted',
  restricted: 'Restricted',
} as const

type Ready = Extract<FolderTrustSnapshot, { status: 'ready' }>

const aroundOf = (state: Ready) =>
  state.asked.filter((entry) => isAround(entry.path, state.folder.path))

/** The opened folder, then what is around it, then the rest. */
const entriesOf = (state: Ready): FolderEntry[] => [
  state.folder,
  ...aroundOf(state),
  ...state.asked.filter((entry) => !isAround(entry.path, state.folder.path)),
]

function headingOf(state: Ready): string {
  if (state.folder.trust === 'unasked') return 'Do you trust this folder?'
  if (state.folder.trust === 'restricted') return 'This folder is restricted.'
  const around = aroundOf(state)
  const unaskedAround = around.filter((entry) => entry.trust === 'unasked')
  if (unaskedAround.length > 0)
    return unaskedAround.some((entry) => entry.reason !== 'starts_here')
      ? 'The repository around this folder needs your answer.'
      : 'A folder around this one needs your answer.'
  const restrictedAround = around.filter(
    (entry) => entry.trust === 'restricted',
  )
  if (restrictedAround.length > 0)
    return restrictedAround.some((entry) => entry.reason !== 'starts_here')
      ? 'The repository around this folder is restricted.'
      : 'A folder around this one is restricted.'
  if (state.asked.some((entry) => entry.trust === 'unasked'))
    return 'Another folder needs your answer.'
  if (state.asked.some((entry) => entry.trust === 'restricted'))
    return 'Another folder is restricted.'
  return 'This folder is trusted.'
}

const owners = new WeakMap<FolderTrust, number>()
let owned = 0
const ownerKey = (trust: FolderTrust) => {
  if (!owners.has(trust)) owners.set(trust, ++owned)
  return owners.get(trust)
}

interface NoticeProps {
  surface: TrustSurface
  tone?: 'sheet' | 'term'
}

/**
 * The workspace's folder-trust strip. It shows nothing on a host with no folder trust, and nothing
 * reads as trusted until the host has said so. Another workspace's owner starts a fresh strip.
 */
export function FolderTrustNotice({
  trust,
  ...props
}: NoticeProps & { trust: FolderTrust | undefined }) {
  return trust ? (
    <Notice key={ownerKey(trust)} trust={trust} {...props} />
  ) : null
}

function Notice({
  trust,
  surface,
  tone = 'sheet',
}: NoticeProps & { trust: FolderTrust }) {
  const state = useSyncExternalStore(
    trust.subscribe,
    trust.snapshot,
    trust.snapshot,
  )
  const id = useId()
  /** What the person chose to see; undefined leaves it to the surface. */
  const [chosen, setChosen] = useState<boolean>()
  const [problem, setProblem] = useState<{ text: string; carry?: boolean }>()
  const [said, setSaid] = useState('')
  const [focus, setFocus] = useState<{ on: 'question' | 'toggle' }>()
  const root = useRef<HTMLDivElement>(null)
  const question = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  // Switching to a different folder (or unbinding/unsupported) resets strip-local UI state,
  // while a transient failed read of the same folder preserves it.
  const [shownFolder, setShownFolder] = useState<string | undefined>(
    state.status === 'ready' ? state.folder.path : undefined,
  )
  if (state.status === 'ready') {
    if (state.folder.path !== shownFolder) {
      setShownFolder(state.folder.path)
      if (shownFolder !== undefined) {
        if (problem?.carry) {
          setProblem({ text: problem.text })
        } else {
          setChosen(state.raised ? true : undefined)
          setProblem(undefined)
          setSaid('')
        }
      }
    }
  } else if (state.status === 'none' || state.status === 'unsupported') {
    if (shownFolder !== undefined) {
      setShownFolder(undefined)
      setChosen(undefined)
      setProblem(undefined)
      setSaid('')
    }
  }

  // A refused start opens the question for the folder it named.
  const [seen, setSeen] = useState(0)
  const count = state.raised?.count ?? 0
  if (count !== seen) {
    setSeen(count)
    if (state.raised) setChosen(true)
  }

  const announcerActive =
    (state.status !== 'loading' && state.status !== 'unsupported') ||
    state.raised !== undefined

  // The region is on the page once folder trust is active, before there is anything to put in it.
  useEffect(() => {
    if (!announcerActive) return
    announcer()
    strips += 1
    stripsByTrust.set(trust, (stripsByTrust.get(trust) ?? 0) + 1)
    return () => {
      strips -= 1
      const remaining = (stripsByTrust.get(trust) ?? 1) - 1
      if (remaining <= 0) {
        stripsByTrust.delete(trust)
        const region = document.querySelector(ANNOUNCER)
        if (region) announced.get(region)?.delete(trust)
        clearAnnouncer(trust)
      } else {
        stripsByTrust.set(trust, remaining)
      }
      if (!strips) {
        cancelPendingAnnouncement()
        document.querySelector(ANNOUNCER)?.remove()
        lastAnnouncedBy = undefined
      }
    }
  }, [trust, announcerActive])
  const refusedPath = state.raised?.path
  useEffect(() => {
    if (!announcerActive) return
    if (refusedPath === undefined) {
      // Clear once the refusal is resolved so a later refusal for the same path still transitions.
      clearAnnouncer(trust)
      return
    }
    const region = announcer()
    if (announcedCount(region, trust) >= count) return
    markAnnounced(region, trust, count)
    lastAnnouncedBy = trust
    cancelPendingAnnouncement()
    const message = `Not started. Answer for ${visiblePath(refusedPath)} to turn this on.`
    if (region.textContent === message) {
      region.textContent = ''
      pendingAnnouncement = setTimeout(() => {
        pendingAnnouncement = undefined
        if (lastAnnouncedBy === trust && region.isConnected)
          region.textContent = message
      }, 0)
    } else {
      region.textContent = message
    }
  }, [trust, announcerActive, count, refusedPath])

  useEffect(() => {
    if (focus?.on === 'question') question.current?.focus()
    else if (focus?.on === 'toggle') toggle.current?.focus()
  }, [focus])

  const strip = cn(
    'shrink-0 border-b',
    tone === 'term'
      ? 'border-term-line bg-term px-2 py-1 font-mono text-xs text-term-muted'
      : 'border-separator bg-sheet px-3 py-1.5 text-sm text-ink-muted',
  )
  const strong = tone === 'term' ? 'text-term-bright' : 'text-ink'
  const action = cn(
    'aria-disabled:opacity-50',
    tone === 'term' &&
      'border-term-line bg-term text-term-ink hover:bg-term-raised hover:text-term-bright dark:border-term-line dark:bg-term dark:hover:bg-term-raised',
  )

  if (state.status === 'loading' || state.status === 'unsupported') return null
  // Said once, over the whole workspace; a panel's own rows say why they are empty.
  if (state.status === 'none')
    return surface === 'workspace' ? (
      <div data-folder-trust="none" className={strip}>
        <span role="status">
          No folder is bound to this workspace yet, so there is nothing to
          trust.
        </span>
      </div>
    ) : null
  if (state.status === 'failed')
    return (
      <div
        data-folder-trust="failed"
        className={cn(strip, 'flex flex-wrap items-center gap-2')}
      >
        <span role="status">
          Theorem could not check whether this folder is trusted.
        </span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          className={action}
          onClick={() => void trust.refresh()}
        >
          Try again
        </Button>
      </div>
    )

  const entries = entriesOf(state)
  const held = entries.some((entry) => entry.trust !== 'trusted')
  const unanswered = entries.some((entry) => entry.trust === 'unasked')
  const open = chosen ?? (surface === 'workspace' && unanswered)
  const saving = state.saving !== undefined
  const untrustedAsked = state.asked.filter(
    (entry) => entry.trust !== 'trusted',
  )
  // When the host reports `blocksFolder`, it decides whether an entry blocks starts in this folder.
  // On older hosts without it: keep cautious wording for around and elsewhere dependencies, and stay
  // neutral (never claiming tools still work) for everything else.
  const entryBlocks = (entry: FolderEntry): boolean => {
    if (typeof entry.blocksFolder === 'boolean') return entry.blocksFolder
    return (
      isAround(entry.path, state.folder.path) ||
      (!isInside(entry.path, state.folder.path) &&
        NEEDED.has(entry.reason ?? ''))
    )
  }
  const entryOnlyThere = (entry: FolderEntry): boolean =>
    entry.blocksFolder === false
  const needed = untrustedAsked.filter(entryBlocks)
  const blocked = state.folder.trust !== 'trusted' || needed.length > 0
  const nonAroundNeeded = needed.some(
    (entry) => !isAround(entry.path, state.folder.path),
  )
  const repoNeeded = needed.some((entry) => entry.reason !== 'starts_here')
  const alsoNeeded =
    state.folder.trust !== 'trusted' && needed.length > 0
      ? needed.length === 1
        ? ` ${
            nonAroundNeeded
              ? repoNeeded
                ? 'A repository it depends on'
                : 'Another folder it depends on'
              : repoNeeded
                ? 'The repository around it'
                : 'A folder around it'
          } needs an answer too.`
        : ` ${
            nonAroundNeeded
              ? repoNeeded
                ? 'Repositories it depends on'
                : 'Other folders it depends on'
              : repoNeeded
                ? 'The repositories around it'
                : 'Folders around it'
          } need answers too.`
      : ''
  const onlyThere = untrustedAsked.every(entryOnlyThere)
  const hasDependency = untrustedAsked.some((entry) =>
    NEEDED.has(entry.reason ?? ''),
  )
  const scopeOff = hasDependency
    ? untrustedAsked.length === 1
      ? 'What would run in or depend on that folder stays off until it is trusted.'
      : 'What would run in or depend on those folders stays off until they are trusted.'
    : untrustedAsked.length === 1
      ? 'What would run from there stays off until it is trusted.'
      : 'What would run from those folders stays off until they are trusted.'
  const neutral =
    untrustedAsked.length === 1
      ? surface === 'diagnostics'
        ? 'Some things may stay off until it is trusted, so an empty list may not mean there are no problems.'
        : 'Some things may stay off until it is trusted.'
      : surface === 'diagnostics'
        ? 'Some things may stay off until they are trusted, so an empty list may not mean there are no problems.'
        : 'Some things may stay off until they are trusted.'

  const notSaved = (entry: FolderEntry) =>
    entry.trust === 'restricted' && Boolean(state.unsaved?.includes(entry.path))

  // Nothing to say or change: everything is trusted and this caller decides nothing.
  if (!held && !state.canDecide && !said) return null

  const close = () => {
    setChosen(false)
    setProblem((current) => (current?.carry ? { text: current.text } : current))
    setFocus({ on: 'toggle' })
  }

  async function answer(path: string, trusted: boolean) {
    if (saving) return
    setProblem(undefined)
    setSaid('Saving your answer.')
    const result = await trust.answer(path, trusted)
    // Only a focus still here is moved: a person who went on to a file stays there.
    const active = document.activeElement
    const here =
      active === null ||
      active === document.body ||
      Boolean(root.current?.contains(active))
    const now = trust.snapshot()
    const ready = now.status === 'ready' ? now : undefined
    if (!result.saved) {
      setProblem(
        result.problem
          ? { text: result.problem, carry: result.problem === PROBLEMS.changed }
          : undefined,
      )
      // The buttons go when this caller may not decide, so say who can.
      const refused =
        ready && !ready.canDecide ? `Nothing was saved. ${PERSON}` : ''
      setSaid(
        now.unsaved?.includes(path) ? UNSAVED : (result.problem ?? refused),
      )
      setChosen(true)
      if (here) setFocus({ on: 'question' })
      return
    }
    const entry = ready && entriesOf(ready).find((item) => item.path === path)
    const savedState = entry
      ? STATE_WORDS[entry.trust].toLowerCase()
      : trusted
        ? 'trusted'
        : 'restricted'
    setSaid(`Saved. ${visiblePath(path)} is ${savedState}.`)
    const more = Boolean(
      ready?.canDecide &&
      entriesOf(ready).some((item) => item.trust === 'unasked'),
    )
    setChosen(more)
    if (here) setFocus({ on: more ? 'question' : 'toggle' })
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    close()
  }

  return (
    <div
      ref={root}
      data-folder-trust={state.folder.trust}
      className={cn(strip, open && 'max-h-[70%] overflow-y-auto')}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 flex-1 basis-40">
          <span id={`${id}-heading`} className={cn('font-medium', strong)}>
            {headingOf(state)}
          </span>{' '}
          {blocked
            ? `${OFF[surface]}${alsoNeeded}`
            : !held
              ? null
              : onlyThere
                ? `${STILL_ON[surface]} ${scopeOff}`
                : neutral}
          {entries.some(notSaved) ? ` ${UNSAVED}` : null}
        </span>
        <Button
          ref={toggle}
          type="button"
          size="xs"
          variant="outline"
          className={action}
          aria-expanded={open}
          aria-controls={open ? `${id}-question` : undefined}
          onClick={() => {
            if (open) return close()
            setChosen(true)
            setFocus({ on: 'question' })
          }}
        >
          {open ? 'Hide' : unanswered ? 'Review trust' : 'Change trust'}
        </Button>
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
      {open && (
        <div
          ref={question}
          id={`${id}-question`}
          role="group"
          aria-labelledby={`${id}-heading`}
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className="mt-1.5 flex flex-col gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-focus"
        >
          <p>{WHY}</p>
          {needed.length > 0 && (
            <p>
              Nothing starts until this folder and every repository it depends
              on, including any around it, are trusted. Each has its own answer.
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {entries.map((entry, index) => {
              const path = `${id}-path-${index}`
              // The opened folder needs no reason; it comes first.
              const listed =
                index === 0
                  ? undefined
                  : (LISTED.get(entry.reason ?? '') ?? LISTED_OTHERWISE)
              const why = listed ? `${id}-why-${index}` : undefined
              const described = why ? `${path} ${why}` : path
              return (
                <li key={entry.path} data-folder-path={entry.path}>
                  <p>
                    {placeOf(entry, state.folder.path)}:{' '}
                    {STATE_WORDS[entry.trust].toLowerCase()}
                  </p>
                  <code
                    id={path}
                    dir="ltr"
                    className={cn(
                      'block font-mono whitespace-pre-wrap break-all',
                      strong,
                    )}
                  >
                    {visiblePath(entry.path)}
                  </code>
                  {listed && <p id={why}>{listed}</p>}
                  {state.canDecide && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {entry.trust !== 'restricted' && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className={action}
                          aria-describedby={described}
                          disabled={saving}
                          focusableWhenDisabled
                          onClick={() => void answer(entry.path, false)}
                        >
                          {entry.trust === 'unasked'
                            ? 'Keep it restricted'
                            : 'Restrict this folder'}
                        </Button>
                      )}
                      {notSaved(entry) && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className={action}
                          aria-describedby={described}
                          disabled={saving}
                          focusableWhenDisabled
                          onClick={() => void answer(entry.path, false)}
                        >
                          Save again
                        </Button>
                      )}
                      {entry.trust !== 'trusted' && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className={action}
                          aria-describedby={described}
                          disabled={saving}
                          focusableWhenDisabled
                          onClick={() => void answer(entry.path, true)}
                        >
                          Trust this folder
                        </Button>
                      )}
                      {state.saving === entry.path && <span>Saving…</span>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          <p>
            {state.canDecide
              ? 'An answer covers that path only, not the folders around or inside it.'
              : PERSON}
          </p>
          {problem && <p className={strong}>{problem.text}</p>}
        </div>
      )}
    </div>
  )
}
