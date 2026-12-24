// SOURCING: coss ui Button, in the strip shape of ./layout-status. A strip in the surface rather than a dialog: nothing takes focus or an Enter press on its own, and every file stays usable beside it.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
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
    'Language help, run, tests, debug and source control are off. You can still open, read and edit.',
  editor: 'Language help is off. You can still read and edit.',
  terminal: 'Language help, run, tests, debug and source control are off.',
  review: 'Source control is off, so changes may be missing here.',
  diagnostics:
    'Language help is off, so an empty list does not mean there are no problems.',
  debug: 'Debugging is off.',
}

const WHY =
  'Language help, run, tests, debug and source control can run code that comes with a folder.'

/** A path as it is, with the characters that could hide or reorder part of it written out. */
export const visiblePath = (path: string) =>
  path.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`,
  )

function placeOf(path: string, opened: string): string {
  const slashed = (value: string) =>
    value.replaceAll('\\', '/').replace(/\/+$/, '') + '/'
  if (path === opened) return 'This folder'
  if (slashed(opened).startsWith(slashed(path)))
    return 'The repository around this folder'
  if (slashed(path).startsWith(slashed(opened)))
    return 'A repository inside this folder'
  return 'Another folder'
}

const STATE_WORDS = {
  unasked: 'Not answered',
  trusted: 'Trusted',
  restricted: 'Restricted',
} as const

type Ready = Extract<FolderTrustSnapshot, { status: 'ready' }>

const entriesOf = (state: Ready): FolderEntry[] => [
  state.folder,
  ...state.asked,
]

function headingOf(state: Ready): string {
  if (state.folder.trust === 'unasked') return 'Do you trust this folder?'
  if (state.folder.trust === 'restricted') return 'This folder is restricted.'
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
  const [problem, setProblem] = useState<string>()
  const [said, setSaid] = useState('')
  const [focus, setFocus] = useState<{ on: 'question' | 'toggle' }>()
  const root = useRef<HTMLDivElement>(null)
  const question = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  // A refused start opens the question for the folder it named.
  const [seen, setSeen] = useState(0)
  const count = state.raised?.count ?? 0
  if (count !== seen) {
    setSeen(count)
    if (state.raised) {
      setChosen(true)
      setSaid(
        `Not started. Answer for ${visiblePath(state.raised.path)} to turn this on.`,
      )
    }
  }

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
  const around = entries.some(
    (entry) =>
      entry.trust !== 'trusted' &&
      placeOf(entry.path, state.folder.path) ===
        'The repository around this folder',
  )

  const close = () => {
    setChosen(false)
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
      setProblem(result.problem)
      setSaid(result.problem ?? '')
      setChosen(true)
      if (here) setFocus({ on: 'question' })
      return
    }
    const entry = ready && entriesOf(ready).find((item) => item.path === path)
    setSaid(
      entry
        ? `Saved. ${visiblePath(path)} is ${STATE_WORDS[entry.trust].toLowerCase()}.`
        : 'Saved.',
    )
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
        <span role="status" className="min-w-0 flex-1 basis-40">
          <span id={`${id}-heading`} className={cn('font-medium', strong)}>
            {headingOf(state)}
          </span>{' '}
          {held ? OFF[surface] : null}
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
          {around && (
            <p>
              Some of these also need the repository around this folder to be
              trusted. It has its own answer.
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {entries.map((entry, index) => {
              const path = `${id}-path-${index}`
              return (
                <li key={entry.path} data-folder-path={entry.path}>
                  <p>
                    {placeOf(entry.path, state.folder.path)}:{' '}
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
                  {state.canDecide && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {entry.trust !== 'restricted' && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className={action}
                          aria-describedby={path}
                          disabled={saving}
                          focusableWhenDisabled
                          onClick={() => void answer(entry.path, false)}
                        >
                          {entry.trust === 'unasked'
                            ? 'Keep it restricted'
                            : 'Restrict this folder'}
                        </Button>
                      )}
                      {entry.trust !== 'trusted' && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className={action}
                          aria-describedby={path}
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
              : 'The signed-in person has to decide this. Ask them to open this workspace and answer.'}
          </p>
          {problem && <p className={strong}>{problem}</p>}
        </div>
      )}
    </div>
  )
}
