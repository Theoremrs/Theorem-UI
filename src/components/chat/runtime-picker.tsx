// SOURCING: coss ui Menu over Base UI Menu (MenuRadioGroup / MenuRadioItem for the one choice, as the effort menu beside it; opening it changes nothing until an item is chosen), lib/theorem/agent-runtime (the runtime each conversation chose and what this host can run, from GET /api/chat/v1/acp/agents)
import { useAuiState } from '@assistant-ui/react'
import { useState } from 'react'
import type { FC } from 'react'
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@/components/coss/menu'
import { Icon } from '@/components/icons'
import {
  RUNTIME_CHOICES,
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
