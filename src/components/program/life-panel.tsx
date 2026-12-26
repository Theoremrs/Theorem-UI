// SOURCING: @tanstack/react-query over Theorem's life_*, jmap_* and connector doors, with coss ui
// Input, Textarea, Group and Badge and ui Button. The panel is the life agent's standing
// state: its addresses, what arrived and how the gate ranked it, what it sent, and which
// inboxes it may read. The agent's reach itself runs as standing programs on the canvas.
import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
import { Alert, AlertDescription } from '@/components/coss/alert'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Group } from '@/components/coss/group'
import { Input } from '@/components/coss/input'
import { Textarea } from '@/components/coss/textarea'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { bootstrap, mutate } from '@/lib/theorem/client'
import { callTool, isMissingTool } from '@/lib/theorem/native'
import { theoremJson } from '@/lib/theorem/passthrough'
import { Choice, Section, ToolError } from './section'

const lifeKey = (...parts: Array<string>) => ['life', ...parts]
/** A missing tool stays missing, so it is said at once. Other failures retry. */
const retry = (failures: number, error: Error) =>
  !isMissingTool(error) && failures < 3

/** One connection per host: the server replaces one saved under the same name. */
const connectionName = (hostBase: string) =>
  URL.canParse(hostBase) ? new URL(hostBase).hostname.replaceAll('.', '-') : ''

/** Clears what earlier calls answered. One still running keeps its outcome. */
const clear = (...calls: Array<{ isPending: boolean; reset: () => void }>) => {
  for (const call of calls) if (!call.isPending) call.reset()
}

type Alias = {
  address?: string
  alias: string
  counterparty: string
  status: string
}
type GateEntry = {
  row_id: string
  decided_at: string
  title?: string | null
  route: { class: string; kind: string; item_id: string; evidence: unknown }
}
type SendEntry = {
  row_id: string
  sent_at: string
  receipt: {
    to?: string
    subject?: string
    provider_message_id?: string
    template?: string
  }
}
type Grant = {
  source: string
  status: string
  scopes: Array<string>
  stored_at: string | null
  share_with_workspace?: boolean
}
type AgentIdentity = { agent_name: string; user_display_name: string }
type Connector = {
  provider: string
  status: string
  account: { label?: string } | null
}
/** An inbox the agent may read, and the account connector that reaches it. */
const INBOXES = [
  { source: 'gmail', provider: 'gmail' },
  { source: 'calendar', provider: 'google_calendar' },
] as const
type JmapConnection = {
  connection_id: string
  host_base: string
  mailbox_ids: Array<string>
  share_with_workspace?: boolean
  last_sync_at_ms?: number | null
  last_status?: string | null
}

/** What a stored mail account's status says to a person. */
const MAIL_STATUS: Record<string, string> = {
  connected: 'Connected, not synced yet',
  healthy: 'Working',
  auth_refused: 'The mail host refused the token',
  reconnect_required: 'Needs connecting again',
  disconnected: 'Disconnected',
}

/** The server syncs nothing without this yes, so it starts unticked. */
function ShareChoice({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-start gap-1.5">
      <Checkbox
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <span className="min-w-0 text-ink">
        Everyone in this workspace, and its agents, will be able to read what is
        synced.
      </span>
    </label>
  )
}

function useLifeMutation<TArgs, TData = unknown>(
  run: (args: TArgs) => Promise<TData>,
  keys: Array<ReadonlyArray<string>>,
  // Runs as of the latest render, where a mutate() callback keeps the one it saw.
  done?: () => void,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      for (const queryKey of keys) void client.invalidateQueries({ queryKey })
      done?.()
    },
  })
}

function Aliases({ userSlug }: { userSlug: string }) {
  const aliases = useQuery({
    queryKey: lifeKey('aliases'),
    retry,
    queryFn: () =>
      callTool<{ domain: string; aliases: Array<Alias> }>('life_aliases', {
        user_slug: userSlug,
      }),
  })
  const [counterparty, setCounterparty] = useState('')
  const mint = useLifeMutation(
    (name: string) =>
      callTool('life_mint_alias', {
        alias: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID().slice(0, 6)}`,
        user_slug: userSlug,
        counterparty: name,
        created_at: new Date().toISOString(),
      }),
    [lifeKey('aliases')],
  )
  const revoke = useLifeMutation(
    (alias: string) => callTool('life_revoke_alias', { alias }),
    [lifeKey('aliases')],
  )
  return (
    <Section title="Addresses">
      <ToolError error={aliases.error ?? mint.error} />
      <ToolError error={revoke.error} />
      <ul className="flex flex-col gap-1">
        {aliases.data?.aliases.map((alias) => (
          <li key={alias.alias} className="flex items-center gap-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ink">
                {alias.address ?? `${alias.alias}@${aliases.data.domain}`}
              </span>
              <span className="block truncate">
                {alias.counterparty}, {alias.status}
              </span>
            </span>
            {alias.status === 'active' && (
              <Button
                size="xs"
                variant="ghost"
                disabled={revoke.isPending}
                onClick={() => {
                  clear(mint)
                  revoke.mutate(alias.alias)
                }}
              >
                Revoke
              </Button>
            )}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          clear(revoke)
          mint.mutate(counterparty.trim())
          setCounterparty('')
        }}
      >
        <Group className="w-full">
          <Input
            aria-label="Who this address is for"
            size="sm"
            placeholder="Who this address is for"
            value={counterparty}
            onChange={(event) => setCounterparty(event.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            type="submit"
            disabled={!counterparty.trim() || mint.isPending}
          >
            Mint
          </Button>
        </Group>
      </form>
    </Section>
  )
}

function Arrivals() {
  const log = useQuery({
    queryKey: lifeKey('gate'),
    retry,
    queryFn: () =>
      callTool<{
        entries: Array<GateEntry>
        titles_unavailable_reason?: string
      }>('life_gate_log', { limit: 50 }),
  })
  return (
    <Section title="Arrivals">
      <ToolError error={log.error} />
      {log.data?.entries.length === 0 && <p>Nothing has arrived yet.</p>}
      {log.data?.titles_unavailable_reason && log.data.entries.length > 0 && (
        <p>
          Titles are hidden because everyone in this workspace can read this
          list.
        </p>
      )}
      <ul className="flex flex-col gap-1.5">
        {log.data?.entries.map((entry) => (
          <li key={entry.row_id}>
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-ink">
                {entry.title ?? entry.route.item_id}
              </span>
              <Badge size="sm" variant="outline">
                {entry.route.class}
              </Badge>
            </span>
            <span className="block truncate">
              {entry.route.kind}, {entry.decided_at}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

/** Who the agent says it is and who it speaks for, in everything it sends. */
function Identity() {
  const identity = useQuery({
    queryKey: lifeKey('identity'),
    retry,
    queryFn: () =>
      callTool<{ identity: AgentIdentity | null }>('life_agent_identity', {}),
  })
  const [draft, setDraft] = useState<Partial<AgentIdentity>>({})
  const current = identity.data?.identity
  const agentName = draft.agent_name ?? current?.agent_name ?? ''
  const displayName =
    draft.user_display_name ?? current?.user_display_name ?? ''
  const save = useLifeMutation(
    () =>
      callTool('life_set_agent_identity', {
        agent_name: agentName.trim(),
        user_display_name: displayName.trim(),
      }),
    [lifeKey('identity')],
  )
  const changed =
    agentName !== (current?.agent_name ?? '') ||
    displayName !== (current?.user_display_name ?? '')
  return (
    <Section title="Identity" Mark={Icon.Agent}>
      <ToolError error={identity.error ?? save.error} />
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate(undefined)
        }}
      >
        <Input
          aria-label="Agent name"
          size="sm"
          placeholder="Agent name"
          value={agentName}
          onChange={(event) =>
            setDraft((value) => ({ ...value, agent_name: event.target.value }))
          }
        />
        <Input
          aria-label="Your name"
          size="sm"
          placeholder="Your name"
          value={displayName}
          onChange={(event) =>
            setDraft((value) => ({
              ...value,
              user_display_name: event.target.value,
            }))
          }
        />
        <Button
          size="xs"
          type="submit"
          variant="outline"
          className="self-start"
          disabled={
            !agentName.trim() ||
            !displayName.trim() ||
            !changed ||
            save.isPending
          }
        >
          Save
        </Button>
      </form>
    </Section>
  )
}

function Outbound() {
  const log = useQuery({
    queryKey: lifeKey('outbound'),
    retry,
    queryFn: () =>
      callTool<{ entries: Array<SendEntry> }>('life_outbound_log', {
        limit: 50,
      }),
  })
  const templates = useQuery({
    queryKey: lifeKey('templates'),
    retry,
    queryFn: () =>
      callTool<{ templates: Array<string> }>('life_outbound_templates', {}),
  })
  const [draft, setDraft] = useState({
    template: '',
    to: '',
    subject: '',
    original_body: '',
  })
  const template = draft.template || templates.data?.templates[0] || ''
  const send = useLifeMutation(
    () =>
      callTool<{ transmitted?: boolean }>('life_outbound_send', {
        ...draft,
        template,
      }),
    [lifeKey('outbound')],
  )
  // What the last send answered is about the draft as it was then.
  const edit = (change: Partial<typeof draft>) => {
    setDraft((current) => ({ ...current, ...change }))
    // A send still in flight keeps its button held and reports when it lands.
    if (!send.isPending) send.reset()
  }
  const change =
    (field: keyof typeof draft) => (event: { target: { value: string } }) =>
      edit({ [field]: event.target.value })
  return (
    <Section title="Outbound" Mark={Icon.Sink}>
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          send.mutate(undefined)
        }}
      >
        <Choice
          label="Template"
          value={template || undefined}
          options={templates.data?.templates ?? []}
          onChange={(name) => edit({ template: name })}
        />
        <Input
          aria-label="To"
          size="sm"
          placeholder="To"
          type="email"
          value={draft.to}
          onChange={change('to')}
        />
        <Input
          aria-label="Subject"
          size="sm"
          placeholder="Subject"
          value={draft.subject}
          onChange={change('subject')}
        />
        <Textarea
          aria-label="Original message"
          size="sm"
          placeholder="Original message"
          rows={3}
          value={draft.original_body}
          onChange={change('original_body')}
        />
        <Button
          size="xs"
          type="submit"
          className="self-start"
          disabled={!template || !draft.to || !draft.subject || send.isPending}
        >
          Send
        </Button>
      </form>
      {/* Only an answer that says the message left counts as sent. */}
      {send.data && send.data.transmitted !== true && (
        <Alert variant="warning" className="px-2.5 py-2">
          <AlertDescription className="text-xs">
            Not sent. The server prepared this message but did not send it.
          </AlertDescription>
        </Alert>
      )}
      <ToolError error={send.error} />
      {/* Only the list of what was sent. Sending answers for itself above. */}
      <ToolError
        error={log.error}
        missing="The list of sent messages is not available on this server."
      />
      <ul className="flex flex-col gap-1.5">
        {log.data?.entries.map((entry) => (
          <li key={entry.row_id}>
            <span className="block truncate text-ink">
              {entry.receipt.subject}
            </span>
            <span className="block truncate">
              {entry.receipt.to}, {entry.sent_at}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

type SyncAnswer = {
  auth_error?: string | null
  more?: boolean
  cancelled?: number
  /** Items the sync could not save. An older server does not send this. */
  item_errors?: unknown
}

/** The title of each item a sync could not save, or null where it has none. */
function unsavedTitles(answer: SyncAnswer): Array<string | null> {
  if (!Array.isArray(answer.item_errors)) return []
  return answer.item_errors.map((item: unknown) => {
    const title = (item as { title?: unknown } | null)?.title
    return typeof title === 'string' && title.trim() ? title : null
  })
}

// Kept in the client cache and not in a component: the notice has to outlast
// the panel, which unmounts when another tab is opened.
const unsavedKey = (sync: string) => ['life-unsaved', sync]

/** Names what a sync could not save, until dismissed or that sync runs again. */
function UnsavedNote({
  sync,
  noun,
  app,
}: {
  sync: string
  noun: 'message' | 'event'
  app: string
}) {
  const client = useQueryClient()
  const titles =
    useQuery<Array<string | null>>({
      queryKey: unsavedKey(sync),
      queryFn: skipToken,
      gcTime: Infinity,
    }).data ?? []
  if (titles.length === 0) return null
  const one = titles.length === 1
  return (
    <Alert variant="warning" className="w-full px-2.5 py-2">
      <AlertDescription className="min-w-0 gap-1.5 text-xs">
        <p>
          {one ? `1 ${noun} was` : `${titles.length} ${noun}s were`} too large
          to save:
        </p>
        <ul className="list-disc pl-4 text-ink">
          {titles.map((title, index) => (
            <li key={index} className="break-words">
              {title ?? `Untitled ${noun}`}
            </li>
          ))}
        </ul>
        <p>
          Syncing again will not save {one ? 'it' : 'them'}. Open{' '}
          {one ? 'it' : 'them'} in {app} to read {one ? 'it' : 'them'}.
        </p>
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={(event) => {
            // This button leaves with the notice, so focus goes to its row.
            event.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus()
            client.setQueryData(unsavedKey(sync), [])
          }}
        >
          Dismiss
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** What a finished sync has to say besides a refusal. */
function SyncNotes({
  answer,
  canSync,
}: {
  answer: SyncAnswer | undefined
  canSync: boolean
}) {
  const cancelled = answer?.cancelled ?? 0
  return (
    <>
      {cancelled > 0 && (
        <p className="w-full">
          {cancelled === 1
            ? '1 event was cancelled.'
            : `${cancelled} events were cancelled.`}
        </p>
      )}
      {canSync && answer?.more && (
        <p className="w-full">There is more to fetch. Sync again.</p>
      )}
    </>
  )
}

function Inboxes() {
  const grants = useQuery({
    queryKey: lifeKey('grants'),
    retry,
    queryFn: () => callTool<{ grants: Array<Grant> }>('life_grants', {}),
  })
  const connectors = useQuery({
    queryKey: lifeKey('connectors'),
    queryFn: () =>
      theoremJson<{ providers: Array<Connector> }>('/api/chat/v1/connectors'),
  })
  // The account is granted at the provider, which sends the person back here.
  const connect = useMutation({
    mutationFn: (provider: string) =>
      mutate((headers) =>
        theoremJson<{ authorizationUrl: string }>(
          `/api/chat/v1/connectors/${provider}/connect`,
          {
            method: 'POST',
            headers: { ...headers },
            body: { returnTo: location.pathname + location.search },
          },
        ),
      ),
    onSuccess: ({ authorizationUrl }) => location.assign(authorizationUrl),
  })
  const [shared, setShared] = useState<Record<string, boolean>>({})
  const allow = useLifeMutation(
    (source: string) =>
      callTool('life_store_grant', {
        source,
        share_with_workspace: shared[source] === true,
      }),
    [lifeKey('grants')],
  )
  const revoke = useLifeMutation(
    (source: string) => callTool('life_revoke_grant', { source }),
    [lifeKey('grants')],
  )
  const client = useQueryClient()
  const sync = useLifeMutation(
    async (source: string) => {
      client.setQueryData(unsavedKey(`inbox:${source}`), [])
      const answer = await callTool<SyncAnswer>('life_sync_inbox', { source })
      client.setQueryData(unsavedKey(`inbox:${source}`), unsavedTitles(answer))
      return answer
    },
    [lifeKey('gate'), lifeKey('grants')],
  )
  // Allow and Revoke change the same permission, so one runs at a time.
  const changing = allow.isPending || revoke.isPending
  return (
    <Section title="Inboxes" Mark={Icon.Mail}>
      <ToolError error={grants.error} />
      <ToolError
        error={connectors.error ?? connect.error ?? allow.error ?? sync.error}
      />
      <ToolError error={revoke.error} />
      {INBOXES.map(({ source, provider }) => {
        const grant = grants.data?.grants.find((row) => row.source === source)
        const active = grant?.status === 'active'
        // A grant given without the yes syncs nothing until it is given again.
        const syncs = active && grant.share_with_workspace === true
        const askAgain =
          grant?.status === 'grant_again'
            ? 'An earlier permission covered the whole workspace and no longer counts. Allow it again to sync.'
            : active && !syncs
              ? 'Allowed without sharing, so nothing is synced. Allow it again to sync.'
              : null
        const account = connectors.data?.providers.find(
          (row) => row.provider === provider,
        )
        const connected = account?.status === 'connected'
        // Offered only once the grants are known.
        const allowable = grants.data && connected && !syncs
        return (
          <div
            key={source}
            role="group"
            aria-label={source}
            tabIndex={-1}
            className="flex flex-wrap items-center gap-1.5"
          >
            <span className="min-w-0 flex-1 truncate text-ink capitalize">
              {source}
              {connected && account.account?.label && (
                <span className="ml-1.5 text-ink-muted normal-case">
                  {account.account.label}
                </span>
              )}
            </span>
            {account && !connected && (
              <Button
                size="xs"
                variant="outline"
                disabled={connect.isPending}
                onClick={() => connect.mutate(provider)}
              >
                Connect
              </Button>
            )}
            {syncs && connected && (
              <Button
                size="xs"
                variant="outline"
                disabled={sync.isPending}
                onClick={() => {
                  clear(connect, allow)
                  // Another inbox's refused Revoke is still true.
                  if (revoke.variables === source) clear(revoke)
                  sync.mutate(source)
                }}
              >
                Sync
              </Button>
            )}
            {active && (
              <Button
                size="xs"
                variant="ghost"
                disabled={changing}
                onClick={() => {
                  clear(connect, allow, sync)
                  revoke.mutate(source)
                }}
              >
                Revoke
              </Button>
            )}
            {askAgain && <p className="w-full">{askAgain}</p>}
            {active && (
              <p className="w-full">
                Revoke stops syncing. Items already synced stay readable in this
                workspace.
              </p>
            )}
            {sync.variables === source && (
              <SyncNotes answer={sync.data} canSync={syncs && connected} />
            )}
            <UnsavedNote
              sync={`inbox:${source}`}
              noun={source === 'calendar' ? 'event' : 'message'}
              app={source === 'calendar' ? 'your calendar app' : 'Gmail'}
            />
            {syncs &&
              connected &&
              sync.variables === source &&
              sync.data?.auth_error && (
                <Alert variant="warning" className="w-full px-2.5 py-2">
                  <AlertDescription className="text-xs">
                    Not synced: {sync.data.auth_error}.
                  </AlertDescription>
                </Alert>
              )}
            {allowable && (
              <>
                <div className="w-full">
                  <ShareChoice
                    checked={shared[source] === true}
                    onChange={(checked) =>
                      setShared((current) => ({
                        ...current,
                        [source]: checked,
                      }))
                    }
                  />
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={changing || !shared[source]}
                  onClick={(event) => {
                    // This button leaves once allowed, so focus goes to its row.
                    event.currentTarget
                      .closest<HTMLElement>('[role="group"]')
                      ?.focus()
                    clear(connect, revoke, sync)
                    allow.mutate(source, {
                      onSuccess: () =>
                        setShared((current) => ({
                          ...current,
                          [source]: false,
                        })),
                    })
                  }}
                >
                  Allow
                </Button>
              </>
            )}
          </div>
        )
      })}
    </Section>
  )
}

type JmapMailbox = { id: string; name: string; role?: string | null }

function JmapAccounts() {
  const accounts = useQuery({
    queryKey: lifeKey('jmap'),
    retry,
    queryFn: () =>
      callTool<{ connections: Array<JmapConnection> }>('jmap_connections', {}),
  })
  const [draft, setDraft] = useState({ host_base: '', bearer_token: '' })
  const [chosen, setChosen] = useState<Array<string>>([])
  const [agreed, setAgreed] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const name = connectionName(draft.host_base)
  // A disconnected one holds no token, so nothing is lost by saving over it.
  const replaced = accounts.data?.connections.find(
    (row) => row.connection_id === name && row.last_status !== 'disconnected',
  )
  // Asking the host for its mailboxes is also what proves the host and token work.
  const find = useLifeMutation(
    () =>
      callTool<{ mailboxes: Array<JmapMailbox> }>(
        'jmap_mailboxes_discover',
        draft,
      ),
    // Another window may have saved this host since the list was read.
    [lifeKey('jmap')],
  )
  const client = useQueryClient()
  const sync = useLifeMutation(
    async (id: string) => {
      client.setQueryData(unsavedKey(`mail:${id}`), [])
      const answer = await callTool<SyncAnswer>('jmap_sync', {
        connection_id: id,
      })
      client.setQueryData(unsavedKey(`mail:${id}`), unsavedTitles(answer))
      return answer
    },
    [lifeKey('jmap'), lifeKey('gate')],
  )
  const connect = useLifeMutation(
    () =>
      callTool('jmap_connect', {
        connection_id: name,
        host_base: draft.host_base,
        bearer_token: draft.bearer_token,
        mailbox_ids: chosen,
        share_with_workspace: agreed,
      }),
    [lifeKey('jmap')],
    () => {
      // The old token's answer says nothing about the new one, so it is
      // dropped even when that Sync is still running.
      if (sync.variables === name) sync.reset()
    },
  )
  const edit = (change: Partial<typeof draft>) => {
    setDraft((current) => ({ ...current, ...change }))
    setChosen([])
    setAgreed(false)
    setReplacing(false)
    find.reset()
    clear(connect)
  }
  const disconnect = useLifeMutation(
    (id: string) => callTool('jmap_disconnect', { connection_id: id }),
    [lifeKey('jmap')],
  )
  // An earlier refusal left standing would be read as this action's answer.
  const clearForm = () => {
    clear(connect)
    if (find.isError) find.reset()
  }
  return (
    <Section title="Mail accounts">
      <ToolError error={accounts.error ?? find.error ?? connect.error} />
      {/* Each apart: one that answers late must not cover a refused Disconnect. */}
      <ToolError error={sync.error} />
      <ToolError error={disconnect.error} />
      <ul className="flex flex-col gap-1.5">
        {accounts.data?.connections.map((account) => {
          const off = account.last_status === 'disconnected'
          const why = off
            ? 'Connect it again below to sync.'
            : account.share_with_workspace !== true
              ? 'Connected without sharing, so nothing is synced. Connect it again below to sync.'
              : account.last_status === 'reconnect_required'
                ? 'The saved token can no longer be opened. Connect it again below to sync.'
                : null
          return (
            <li
              key={account.connection_id}
              tabIndex={-1}
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">
                  {account.connection_id}
                </span>
                <span className="block truncate">
                  {MAIL_STATUS[account.last_status ?? ''] ??
                    account.last_status}
                </span>
              </span>
              {!why && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={sync.isPending}
                  onClick={() => {
                    clearForm()
                    // Another account's refused Disconnect is still true.
                    if (disconnect.variables === account.connection_id) {
                      clear(disconnect)
                    }
                    sync.mutate(account.connection_id)
                  }}
                >
                  Sync
                </Button>
              )}
              {!off && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={disconnect.isPending}
                  onClick={() => {
                    clearForm()
                    clear(sync)
                    disconnect.mutate(account.connection_id)
                  }}
                >
                  Disconnect
                </Button>
              )}
              {why && <p className="w-full">{why}</p>}
              {!off && (
                <p className="w-full">
                  Disconnect stops syncing. Mail already synced stays readable
                  in this workspace.
                </p>
              )}
              {sync.variables === account.connection_id && (
                <SyncNotes answer={sync.data} canSync={!why} />
              )}
              <UnsavedNote
                sync={`mail:${account.connection_id}`}
                noun="message"
                app="your mail app"
              />
              {!off &&
                sync.variables === account.connection_id &&
                sync.data?.auth_error && (
                  <Alert variant="warning" className="w-full px-2.5 py-2">
                    <AlertDescription className="text-xs">
                      Not synced: {sync.data.auth_error}.
                    </AlertDescription>
                  </Alert>
                )}
            </li>
          )
        })}
      </ul>
      {/* A token is asked for only once the server has listed connections. */}
      {accounts.data && (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (!find.data) {
              find.mutate(undefined, {
                onSuccess: ({ mailboxes }) =>
                  setChosen(
                    mailboxes
                      .filter((mailbox) => mailbox.role === 'inbox')
                      .map((mailbox) => mailbox.id),
                  ),
              })
              return
            }
            connect.mutate(undefined, {
              onSuccess: () => edit({ host_base: '', bearer_token: '' }),
            })
          }}
        >
          <Input
            aria-label="JMAP host"
            size="sm"
            placeholder="https://api.fastmail.com"
            type="url"
            // What is typed while Connect runs would be wiped when it answers.
            disabled={connect.isPending}
            value={draft.host_base}
            onChange={(event) => edit({ host_base: event.target.value })}
          />
          <Input
            aria-label="API token"
            size="sm"
            placeholder="API token"
            type="password"
            autoComplete="new-password"
            disabled={connect.isPending}
            value={draft.bearer_token}
            onChange={(event) => edit({ bearer_token: event.target.value })}
          />
          {find.data?.mailboxes.map((mailbox) => (
            <label key={mailbox.id} className="flex items-center gap-1.5">
              <Checkbox
                checked={chosen.includes(mailbox.id)}
                onCheckedChange={(checked) =>
                  setChosen((current) =>
                    checked
                      ? [...current, mailbox.id]
                      : current.filter((id) => id !== mailbox.id),
                  )
                }
              />
              <span className="min-w-0 truncate text-ink">{mailbox.name}</span>
            </label>
          ))}
          {find.data && <ShareChoice checked={agreed} onChange={setAgreed} />}
          {find.data && replaced && (
            <label className="flex items-start gap-1.5">
              <Checkbox
                checked={replacing}
                onCheckedChange={(value) => setReplacing(value === true)}
              />
              <span className="min-w-0 text-ink">
                Replace the account already saved as {name}. There is one per
                host, so its saved token and mailboxes are overwritten.
              </span>
            </label>
          )}
          <Button
            size="xs"
            variant="outline"
            type="submit"
            className="self-start"
            disabled={
              !draft.host_base ||
              !draft.bearer_token ||
              find.isPending ||
              connect.isPending ||
              (find.data &&
                (accounts.isFetching ||
                  chosen.length === 0 ||
                  !agreed ||
                  (!!replaced && !replacing)))
            }
          >
            {find.data ? 'Connect' : 'Find mailboxes'}
          </Button>
        </form>
      )}
    </Section>
  )
}

export function LifePanel() {
  const session = useQuery({
    queryKey: ['session', 'bootstrap'],
    queryFn: () => bootstrap(),
    staleTime: Infinity,
  })
  return (
    <>
      <ToolError error={session.error} />
      {session.data && <Aliases userSlug={session.data.tenantId} />}
      <Arrivals />
      <Identity />
      <Outbound />
      <Inboxes />
      <JmapAccounts />
    </>
  )
}
