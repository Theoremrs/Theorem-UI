// SOURCING: coss ui Menu over Base UI Menu and coss Popover + Input (the folder a runtime's sessions run in, sent as the session's cwd) (MenuRadioGroup / MenuRadioItem for the one choice, as the effort menu beside it; opening it changes nothing until an item is chosen), lib/theorem/agent-runtime (the runtime each conversation chose and what this host can run, from GET /api/chat/v1/acp/agents)
import { useAuiState } from '@assistant-ui/react'
import { useId, useState } from 'react'
import type { FC, FormEvent, ReactNode } from 'react'
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@/components/coss/menu'
import { Input } from '@/components/coss/input'
import { Popover, PopoverPopup, PopoverTrigger } from '@/components/coss/popover'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/icons'
import {
  RUNTIME_CHOICES,
  chosenRuntime,
  chosenRuntimeEntry,
  runtimeLabel,
  runtimeReadiness,
  useChosenRuntime,
  useRuntimeReadiness,
} from '@/lib/theorem/agent-runtime'
import type { RuntimeChoice } from '@/lib/theorem/agent-runtime'
import { cn } from '@/lib/utils'

/** The conversation's key and its local one, as the recipient picker reads them. */
export function useRuntimeKeys() {
  const local = useAuiState((s) => s.threadListItem.id)
  const conversation = useAuiState((s) => s.threadListItem.remoteId ?? s.threadListItem.id)
  return { local, conversation }
}

/**
 * Where the conversation's turns run: Theorem, or Claude Code or Codex on this
 * host. It is not the recipient (which Theorem agent is addressed). Opening it
 * only reads what the host offers; nothing starts until a message is sent.
 */
export const RuntimePicker: FC = () => {
  const { local, conversation } = useRuntimeKeys()
  const [open, setOpen] = useState(false)
  const { runtime, agents, readiness } = useRuntimeReadiness(conversation, local, open)
  const choose = useChosenRuntime((s) => s.choose)
  const unavailable = readiness.state === 'unavailable'
  const label = runtimeLabel(runtime)
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        aria-label={`Runtime: ${label}${unavailable ? `, unavailable: ${readiness.reason}` : ''}`}
        data-runtime-picker-trigger=""
        className={cn(
          'flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-ink-muted transition-colors duration-100 outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus data-popup-open:bg-hover data-popup-open:text-ink',
          unavailable && 'text-error-ink',
        )}
      >
        <span>{label}</span>
        <Icon.UpDown className="size-3.5 shrink-0" />
      </MenuTrigger>
      <MenuPopup side="bottom" align="end" className="w-64">
        <MenuGroup>
          <MenuGroupLabel>Run this conversation on</MenuGroupLabel>
          <MenuRadioGroup
            value={runtime}
            onValueChange={(value: string) => choose(conversation, value as RuntimeChoice)}
          >
            {RUNTIME_CHOICES.map((choice) => {
              const ready = runtimeReadiness(agents, choice.id)
              // A runtime that cannot be sent to cannot be picked, but the person is told why.
              const blocked = ready.state === 'unavailable'
              return (
                <MenuRadioItem key={choice.id} value={choice.id} disabled={blocked && choice.id !== runtime}>
                  <span className="flex min-w-0 flex-col">
                    {choice.label}
                    {ready.state === 'unavailable' && (
                      <span className="text-xs text-ink-muted">{ready.reason}</span>
                    )}
                    {ready.state === 'checking' && (
                      <span className="text-xs text-ink-muted">Checking this host</span>
                    )}
                    {ready.state === 'ready' && choice.id !== 'theorem' && (
                      <span className="text-xs text-ink-muted">Ready on this host</span>
                    )}
                  </span>
                </MenuRadioItem>
              )
            })}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  )
}

const lastSegment = (path: string) => path.replace(/\/+$/, '').split('/').pop() || path

/**
 * The folder Claude Code or Codex works in for this conversation, sent as the
 * session's `cwd` when its first session starts. Only a local host accepts a
 * folder, and only inside the roots it allows; the server says so when it
 * refuses. Once a session exists its folder is fixed, so it is shown, not edited.
 */
export const RuntimeFolder: FC = () => {
  const { local, conversation } = useRuntimeKeys()
  const runtime = useChosenRuntime((s) => chosenRuntime(s, conversation, local))
  const chosen = useChosenRuntime((s) => chosenRuntimeEntry(s, conversation, local))
  const setFolder = useChosenRuntime((s) => s.setFolder)
  const [open, setOpen] = useState(false)
  if (runtime === 'theorem') return null
  const folder = chosen?.folder
  const fixed = Object.keys(chosen?.sessions ?? {}).length > 0
  const save = (value: string) => {
    setFolder(conversation, value, local)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={folder ? `Folder: ${folder}` : 'Folder: default'}
        data-runtime-folder-trigger=""
        className="flex h-8 max-w-40 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-ink-muted transition-colors duration-100 outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus data-popup-open:bg-hover data-popup-open:text-ink"
      >
        <span className="truncate">{folder ? lastSegment(folder) : 'Default folder'}</span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" className="w-80">
        <FolderForm key={String(open)} runtime={runtime} folder={folder} fixed={fixed} onSave={save} />
      </PopoverPopup>
    </Popover>
  )
}

function FolderForm(props: { runtime: RuntimeChoice; folder: string | undefined; fixed: boolean; onSave: (value: string) => void }) {
  const inputId = useId()
  const [draft, setDraft] = useState(props.folder ?? '')
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    props.onSave(draft)
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor={inputId} className="text-sm text-ink">
        Folder {runtimeLabel(props.runtime)} works in
      </label>
      <Input
        id={inputId}
        name="runtime-folder"
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
        placeholder="/absolute/path/on/this/host"
        readOnly={props.fixed}
        autoComplete="off"
        spellCheck={false}
      />
      <p className="text-xs text-ink-muted">
        {props.fixed
          ? 'This conversation already has a session, and a session keeps its folder.'
          : 'Leave it empty to use Theorem’s workspace. Only a local host accepts a folder.'}
      </p>
      {!props.fixed && (
        <Button type="submit" size="sm" className="self-end">
          Save
        </Button>
      )}
    </form>
  )
}

/**
 * Shows its children only while the conversation runs on Theorem: an agent
 * runtime's session owns its model, its web access and what it asks before
 * doing, and the server refuses a turn that names a model or web research.
 */
export const OnlyOnTheorem: FC<{ children: ReactNode }> = ({ children }) => {
  const { local, conversation } = useRuntimeKeys()
  const runtime = useChosenRuntime((s) => chosenRuntime(s, conversation, local))
  return runtime === 'theorem' ? children : null
}
