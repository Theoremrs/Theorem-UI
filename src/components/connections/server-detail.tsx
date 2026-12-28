// SOURCING: ui/dialog over Base UI Dialog, coss ui Switch, Input and Badge, lib/theorem/connections' queries and mutations; the tool list is the server's own, as Theorem discovered it
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Input } from '@/components/coss/input'
import { Switch } from '@/components/coss/switch'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { VisibleText } from '@/components/ui/visible-text'
import { describeError } from '@/lib/theorem/client'
import { useMcpMutations, useMcpServers } from '@/lib/theorem/connections'
import type { McpServer } from '@/lib/theorem/connections'
import { visibleText } from '@/lib/theorem/visible-text'
import { EffectBadge, StatusBadge, addressOf, ago } from './parts'
import { matching } from './search'
import {
  ConnectButton,
  ServerNotice,
  TestOutcome,
  TokenReplace,
} from './server-actions'

/** Past this many tools the list gets a search box. */
const SEARCHABLE = 8

/** Drawn character threshold past which a description gets an inline expand toggle. */
const LONG_DESCRIPTION_CHARS = 160

function ExpandableDescription({
  text,
  label,
}: {
  text: string
  label: string
}) {
  const [expanded, setExpanded] = useState(false)
  const spelled = visibleText(text)
  const spelledLabel = visibleText(label)
  const isLong =
    spelled.length > LONG_DESCRIPTION_CHARS || spelled.split('\n').length > 2
  if (!isLong) {
    return (
      <span className="text-xs break-words whitespace-pre-wrap text-ink-muted">
        <VisibleText text={text} />
      </span>
    )
  }
  return (
    <div className="flex flex-col items-start gap-0.5">
      <span
        className={
          expanded
            ? 'text-xs break-words whitespace-pre-wrap text-ink-muted'
            : 'line-clamp-2 text-xs break-words whitespace-pre-wrap text-ink-muted'
        }
      >
        <VisibleText text={text} />
      </span>
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={
          expanded
            ? `Show less for ${spelledLabel}`
            : `Show full description for ${spelledLabel}`
        }
        onClick={() => setExpanded((now) => !now)}
        className="text-xs font-medium text-link underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
      >
        {expanded ? 'Show less' : 'Show full description'}
      </button>
    </div>
  )
}

/** One server in full: how it is doing, how it signs in, and each tool it offers. */
export function ServerDetail({
  id,
  onOpenChange,
}: {
  /** The open server's id; undefined keeps the dialog closed. */
  id: string | undefined
  onOpenChange: (open: boolean) => void
}) {
  const { data: servers } = useMcpServers()
  const server = servers?.find((entry) => entry.id === id)
  return (
    <Dialog open={Boolean(server)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        {server && <Body server={server} />}
      </DialogContent>
    </Dialog>
  )
}

function Body({ server }: { server: McpServer }) {
  const { test, setToolEnabled, connect } = useMcpMutations()
  const [query, setQuery] = useState('')
  const tools = matching(
    server.tools,
    query,
    (tool) => tool.name,
    (tool) => tool.title ?? '',
  )
  const checked = ago(server.health.checkedAt)
  const discovered = ago(server.discoveredAt)

  return (
    <div className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle className="flex items-start gap-2 pe-8">
          <span className="min-w-0 break-words whitespace-pre-wrap">
            <VisibleText text={server.label} />
          </span>
          <StatusBadge status={server.status} health={server.health} />
        </DialogTitle>
        <DialogDescription className="break-all font-mono text-xs">
          <VisibleText text={addressOf(server)} />
        </DialogDescription>
      </DialogHeader>

      <ServerNotice server={server} />

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Connection</h3>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={test.isPending}
            onClick={() => test.mutate(server.id)}
          >
            {test.isPending ? 'Testing...' : 'Test connection'}
          </Button>
          <span className="text-xs text-ink-muted">
            {[
              checked && `Checked ${checked}`,
              discovered && `Tools last discovered ${discovered}`,
            ]
              .filter(Boolean)
              .join('. ') || 'Not checked yet'}
          </span>
        </div>
        <TestOutcome
          pending={test.isPending}
          result={test.data}
          error={test.error}
        />
        {server.health.detail && server.status === 'connected' && (
          <p className="text-xs break-words whitespace-pre-wrap text-ink-muted">
            <VisibleText text={server.health.detail} />
          </p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Sign-in</h3>
        {server.auth.type === 'none' && (
          <p className="text-sm text-ink-muted">
            This server does not ask for sign-in.
          </p>
        )}
        {server.auth.type === 'bearer' && (
          <>
            <p className="text-sm text-ink-muted">
              {server.auth.configured
                ? 'A bearer token is saved. It is never shown; replace it below if it stops working.'
                : 'This server uses a bearer token, and none is saved.'}
            </p>
            <TokenReplace server={server} />
          </>
        )}
        {server.auth.type === 'oauth' && (
          <div className="flex items-center gap-3">
            <p className="flex-1 text-sm text-ink-muted">
              {server.auth.configured
                ? 'Signed in with the server.'
                : 'Not signed in yet.'}
            </p>
            <ConnectButton server={server} connect={connect} />
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">
          Tools{server.tools.length > 0 ? ` (${server.tools.length})` : ''}
        </h3>
        {server.tools.length > SEARCHABLE && (
          <Input
            type="search"
            aria-label="Search tools"
            placeholder="Search tools"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {server.toolsTruncated && (
          <p className="text-xs text-ink-muted">
            This server lists more tools than Theorem keeps. The first{' '}
            {server.tools.length} are here; the rest are not offered to your
            agent.
          </p>
        )}
        {server.tools.length === 0 ? (
          <p className="text-sm text-ink-muted">
            No tools found yet. Test the connection to look again.
          </p>
        ) : tools.length === 0 ? (
          <p className="text-sm text-ink-muted">No tool matches that.</p>
        ) : (
          <ul className="flex max-h-72 flex-col divide-y divide-separator overflow-y-auto rounded-lg border border-separator">
            {tools.map((tool) => (
              <li key={tool.name} className="flex items-start gap-3 px-3 py-2">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm break-words whitespace-pre-wrap">
                    <VisibleText text={tool.title ?? tool.name} />
                  </span>
                  {tool.title && tool.title !== tool.name && (
                    <span className="font-mono text-xs break-all text-ink-faint">
                      <VisibleText text={tool.name} />
                    </span>
                  )}
                  {tool.description && (
                    <ExpandableDescription
                      text={tool.description}
                      label={tool.title ?? tool.name}
                    />
                  )}
                </div>
                <EffectBadge effect={tool.effect} />
                <Switch
                  aria-label={`Allow ${visibleText(tool.title ?? tool.name)}`}
                  checked={tool.enabled}
                  onCheckedChange={(enabled) =>
                    setToolEnabled.mutate({
                      id: server.id,
                      tool: tool.name,
                      enabled,
                    })
                  }
                />
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-ink-faint">
          A tool marked Write changes something on the server, so your agent
          asks you first. Switching a tool off removes it from every
          conversation.
        </p>
        {setToolEnabled.error && (
          <p role="alert" className="text-xs text-error-ink">
            {describeError(setToolEnabled.error)}
          </p>
        )}
      </section>

      {server.skills && server.skills.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            Skills ({server.skills.length})
          </h3>
          <ul className="flex max-h-72 flex-col divide-y divide-separator overflow-y-auto rounded-lg border border-separator">
            {server.skills.map((skill) => (
              <li key={skill.uri} className="flex items-start gap-3 px-3 py-2">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm break-words whitespace-pre-wrap">
                    <VisibleText text={skill.name} />
                  </span>
                  {skill.description && (
                    <ExpandableDescription
                      text={skill.description}
                      label={skill.name}
                    />
                  )}
                </div>
                {skill.dynamic && <Badge variant="outline">Dynamic</Badge>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-faint">
            This server serves these workflow skills beside its tools. They
            appear in the composer's Skills menu; picking one loads its
            instructions from this server.
          </p>
        </section>
      )}
    </div>
  )
}
