// SOURCING: @tanstack/react-query over Theorem's life_*, jmap_* and connector doors, with coss ui
// Input, Textarea, Group and Badge and ui Button. The panel is the life agent's standing
// state: its addresses, what arrived and how the gate ranked it, what it sent, and which
// inboxes it may read. The agent's reach itself runs as standing programs on the canvas.
import {
  skipToken,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Alert, AlertDescription } from '@/components/coss/alert'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Group } from '@/components/coss/group'
import { Input } from '@/components/coss/input'
import { Textarea } from '@/components/coss/textarea'
import { Icon } from '@/components/icons'
import {
  AccountChanged,
  ownerOf,
  readFor,
} from '@/components/connections/personal-context-api'
import {
  OwnerContext,
  useOwner,
  useSessionOwner,
} from '@/components/connections/personal-context-owner'
import { Button } from '@/components/ui/button'
import { VisibleText } from '@/components/ui/visible-text'
import {
  bootstrap,
  describeError,
  mutate,
  sessionPageChanged,
  SessionOwnerChangedError,
  subscribeSessionOwner,
  StaleRequestError,
} from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'
import { callTool, isMissingTool, NativeToolError } from '@/lib/theorem/native'
import { theoremJson } from '@/lib/theorem/passthrough'
import { visibleText } from '@/lib/theorem/visible-text'
import { Choice, Section, ToolError } from './section'

const LIFE_CACHE_ROOTS = ['life', 'life-unsaved', 'life-mail-sync'] as const
const LIFE_ACCOUNT_CHANGED = 'The signed-in account changed.'
const LIFE_SESSION_REFRESHED =
  'Your sign-in refreshed while this request was starting. Try again.'

async function runAsLifeOwner<T>(
  owner: string,
  run: (guard: MutationGuard) => Promise<T>,
  isCurrent: () => boolean = () => true,
): Promise<T> {
  const session = await bootstrap()
  if (ownerOf(session) !== owner) {
    throw new SessionOwnerChangedError(LIFE_ACCOUNT_CHANGED)
  }
  try {
    const result = await run({
      owner: { tenantId: session.tenantId, principalId: session.principalId },
      isCurrent: () => !sessionPageChanged() && isCurrent(),
    })
    if (sessionPageChanged())
      throw new SessionOwnerChangedError(LIFE_ACCOUNT_CHANGED)
    return result
  } catch (error) {
    if (error instanceof SessionOwnerChangedError) {
      throw new SessionOwnerChangedError(LIFE_ACCOUNT_CHANGED)
    }
    if (error instanceof StaleRequestError) {
      throw new StaleRequestError(LIFE_SESSION_REFRESHED)
    }
    throw error
  }
}

function callLifeTool<T = unknown>(
  owner: string,
  name: string,
  args: Record<string, unknown> = {},
  isCurrent?: () => boolean,
): Promise<T> {
  return runAsLifeOwner(
    owner,
    (guard) => callTool<T>(name, args, guard),
    isCurrent,
  )
}

const lifeKey = (owner: string, ...parts: Array<string>) => [
  'life',
  owner,
  ...parts,
]
/** Missing tools and account changes do not recover on retry. */
const retry = (failures: number, error: Error) =>
  !sessionPageChanged() &&
  !isMissingTool(error) &&
  !(error instanceof SessionOwnerChangedError) &&
  !(error instanceof StaleRequestError) &&
  failures < 3

/** One connection per host: the server replaces one saved under the same name. */
const connectionName = (hostBase: string) => {
  if (!URL.canParse(hostBase)) return ''
  const url = new URL(hostBase)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
  return url.hostname ? url.hostname.replaceAll('.', '-') : ''
}

/** Only finite whole numbers of zero or more count; anything else is ignored. */
const nonNegInt = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0

const isNonNegWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const nonEmptyText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null

/** Maximum consecutive mail sync calls for one press of Sync. */
const MAX_MAIL_SYNC_CALLS = 50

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
  more_to_fetch: 'Not finished: there is more to fetch',
  auth_refused: 'The mail host refused the token',
  reconnect_required: 'Needs connecting again',
  disconnected: 'Disconnected',
}

/** Readable status text for known and unknown server status words. */
function mailStatusLabel(status: string | null | undefined): string {
  if (!status) return ''
  const known = MAIL_STATUS[status]
  if (known) return known
  const readable = status.replaceAll('_', ' ').trim()
  return readable ? readable[0]!.toUpperCase() + readable.slice(1) : ''
}

/** The server syncs nothing without this yes, so it starts unticked. */
function ShareChoice({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-start gap-1.5">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <span className="min-w-0 text-ink">
        Everyone in this workspace, and its agents, will be able to read what is
        synced.
      </span>
    </label>
  )
}

type LifeMutationOptions<TArgs> = {
  // Runs as of the latest render, where a mutate() callback keeps the one it saw.
  done?: (args: TArgs) => void
  // Names the call for `useIsMutating`, where rows each hold their own.
  mutationKey?: Array<string>
  networkMode?: 'online' | 'always'
}

function useLifeMutation<TArgs, TData = unknown>(
  run: (args: TArgs) => Promise<TData>,
  keys: Array<ReadonlyArray<string>>,
  options: LifeMutationOptions<TArgs> = {},
) {
  const client = useQueryClient()
  const doneRef = useRef(options.done)
  const mountedRef = useRef(true)
  useEffect(() => {
    doneRef.current = options.done
  }, [options.done])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  return useMutation({
    mutationKey: options.mutationKey,
    mutationFn: run,
    networkMode: options.networkMode,
    gcTime: 0,
    onSuccess: (_data, args) => {
      for (const queryKey of keys) void client.invalidateQueries({ queryKey })
      if (mountedRef.current) doneRef.current?.(args)
    },
  })
}

function Aliases({ userSlug }: { userSlug: string }) {
  const owner = useOwner()
  const aliases = useQuery({
    queryKey: lifeKey(owner, 'aliases'),
    retry,
    queryFn: () =>
      callLifeTool<{ domain: string; aliases: Array<Alias> }>(
        owner,
        'life_aliases',
        { user_slug: userSlug },
      ),
  })
  const [counterparty, setCounterparty] = useState('')
  const mint = useLifeMutation(
    (name: string) =>
      callLifeTool(owner, 'life_mint_alias', {
        alias: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID().slice(0, 6)}`,
        user_slug: userSlug,
        counterparty: name,
        created_at: new Date().toISOString(),
      }),
    [lifeKey(owner, 'aliases')],
  )
  return (
    <Section title="Addresses">
      <ToolError error={aliases.error} />
      <ToolError error={mint.error} />
      <ul className="flex flex-col gap-1">
        {aliases.data?.aliases.map((alias) => (
          <AddressRow
            key={alias.alias}
            alias={alias}
            domain={aliases.data.domain}
            onRevoke={() => clear(mint)}
          />
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault()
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

function AddressRow({
  alias,
  domain,
  onRevoke,
}: {
  alias: Alias
  domain: string
  onRevoke: () => void
}) {
  const owner = useOwner()
  const revokeKey = lifeKey(owner, 'revoke-alias')
  const revoke = useLifeMutation(
    (name: string) => callLifeTool(owner, 'life_revoke_alias', { alias: name }),
    [lifeKey(owner, 'aliases')],
    { mutationKey: revokeKey },
  )
  const revoking = useIsMutating({ mutationKey: revokeKey }) > 0
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ink">
          <bdi>{alias.address ?? `${alias.alias}@${domain}`}</bdi>
        </span>
        <span className="block truncate">
          <bdi>{alias.counterparty}</bdi>, {alias.status}
        </span>
      </span>
      {alias.status === 'active' && (
        <Button
          size="xs"
          variant="ghost"
          disabled={revoking}
          onClick={() => {
            onRevoke()
            revoke.mutate(alias.alias)
          }}
        >
          Revoke
        </Button>
      )}
      <ToolError error={revoke.error} />
    </li>
  )
}

function Arrivals() {
  const owner = useOwner()
  const log = useQuery({
    queryKey: lifeKey(owner, 'gate'),
    retry,
    queryFn: () =>
      callLifeTool<{
        entries: Array<GateEntry>
        titles_unavailable_reason?: string
      }>(owner, 'life_gate_log', { limit: 50 }),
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
                {entry.title ? <bdi>{entry.title}</bdi> : entry.route.item_id}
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
  const owner = useOwner()
  const identity = useQuery({
    queryKey: lifeKey(owner, 'identity'),
    retry,
    queryFn: () =>
      callLifeTool<{ identity: AgentIdentity | null }>(
        owner,
        'life_agent_identity',
      ),
  })
  const [draft, setDraft] = useState<Partial<AgentIdentity>>({})
  const current = identity.data?.identity
  const agentName = draft.agent_name ?? current?.agent_name ?? ''
  const displayName =
    draft.user_display_name ?? current?.user_display_name ?? ''
  const save = useLifeMutation(
    () =>
      callLifeTool(owner, 'life_set_agent_identity', {
        agent_name: agentName.trim(),
        user_display_name: displayName.trim(),
      }),
    [lifeKey(owner, 'identity')],
  )
  const changed =
    agentName !== (current?.agent_name ?? '') ||
    displayName !== (current?.user_display_name ?? '')
  return (
    <Section title="Identity" Mark={Icon.Agent}>
      <ToolError error={identity.error} />
      <ToolError error={save.error} />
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
  const owner = useOwner()
  const log = useQuery({
    queryKey: lifeKey(owner, 'outbound'),
    retry,
    queryFn: () =>
      callLifeTool<{ entries: Array<SendEntry> }>(owner, 'life_outbound_log', {
        limit: 50,
      }),
  })
  const templates = useQuery({
    queryKey: lifeKey(owner, 'templates'),
    retry,
    queryFn: () =>
      callLifeTool<{ templates: Array<string> }>(
        owner,
        'life_outbound_templates',
      ),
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
      callLifeTool<{ transmitted?: boolean } | null | undefined>(
        owner,
        'life_outbound_send',
        {
          ...draft,
          template,
        },
      ),
    [lifeKey(owner, 'outbound')],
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
      {send.isSuccess && send.data?.transmitted !== true && (
        <Alert variant="warning" className="px-2.5 py-2">
          <AlertDescription className="min-w-0 text-xs break-words">
            Not sent. The server prepared this message but did not send it.
          </AlertDescription>
        </Alert>
      )}
      <ToolError error={send.error} />
      <ToolError
        error={templates.error}
        missing="Message templates are not available on this server."
      />
      {/* Only the list of what was sent. Sending answers for itself above. */}
      <ToolError
        error={log.error}
        missing="The list of sent messages is not available on this server."
      />
      <ul className="flex flex-col gap-1.5">
        {log.data?.entries.map((entry) => (
          <li key={entry.row_id}>
            <span className="block truncate text-ink">
              {entry.receipt.subject ? (
                <bdi>{entry.receipt.subject}</bdi>
              ) : (
                entry.receipt.subject
              )}
            </span>
            <span className="block truncate">
              {entry.receipt.to ? (
                <bdi>{entry.receipt.to}</bdi>
              ) : (
                entry.receipt.to
              )}
              , {entry.sent_at}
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
  /** Newly saved records from this sync call. */
  ingested?: number
  /** Existing records updated by this sync call. */
  updated?: number
  /** Records the sync left out, whatever the reason. */
  skipped?: number
  /** Mail the host listed that could not be read, or was gone by then. */
  skipped_malformed?: number
  /** Above zero, the source was read again from where it had been read. */
  resync_count?: number
  /** The too-large items among `skipped`. An older server does not send this. */
  item_errors?: unknown
  /** Opaque cursor for the next page. Compare only; never show, log, or retain. */
  next_cursor?: { token?: unknown } | null
  /** False when the server did not persist the updated cursor. */
  cursor_persisted?: boolean
  /** True when the connection changed while this sync call ran. */
  connection_changed_during_sync?: boolean
}

const answerHasSavedCount = (answer: SyncAnswer | null | undefined) =>
  !!answer &&
  typeof answer === 'object' &&
  !Array.isArray(answer) &&
  (isNonNegWhole(answer.ingested) || isNonNegWhole(answer.updated))

const savedInAnswer = (answer: SyncAnswer | null | undefined) =>
  !answer || typeof answer !== 'object' || Array.isArray(answer)
    ? 0
    : nonNegInt(answer.ingested) + nonNegInt(answer.updated)

const cursorToken = (answer: SyncAnswer | null | undefined): string | null => {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer))
    return null
  const cursor = answer.next_cursor
  if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor))
    return null
  return nonEmptyText(cursor.token)
}

/** Keeps only UI-facing summary fields so opaque cursor tokens are never retained. */
const retainedSyncAnswer = (
  answer: SyncAnswer | null | undefined,
): SyncAnswer | undefined =>
  !answer || typeof answer !== 'object' || Array.isArray(answer)
    ? undefined
    : {
        auth_error: answer.auth_error,
        more: answer.more,
        cancelled: answer.cancelled,
      }

const savedMessagesText = (count: number) =>
  count === 1 ? '1 message' : `${count} messages`

type MailSyncState = {
  runId: number
  running: boolean
  stopRequested: boolean
  aborted: boolean
  saved: number
  hasSavedCount: boolean
  note: string | null
  answer: SyncAnswer | null | undefined
  error: unknown
}

const IDLE_MAIL_SYNC: MailSyncState = {
  runId: 0,
  running: false,
  stopRequested: false,
  aborted: false,
  saved: 0,
  hasSavedCount: false,
  note: null,
  answer: undefined,
  error: null,
}

const mailSyncKey = (owner: string, connectionId: string) => [
  'life-mail-sync',
  owner,
  connectionId,
]

// Kept outside QueryClient so cache removal never resets an open row's count.
const openMailRows = new WeakMap<
  ReturnType<typeof useQueryClient>,
  Map<string, number>
>()

function adjustOpenMailRows(
  client: ReturnType<typeof useQueryClient>,
  rowKey: string,
  delta: 1 | -1,
) {
  let counts = openMailRows.get(client)
  if (!counts) {
    counts = new Map()
    openMailRows.set(client, counts)
  }
  const next = (counts.get(rowKey) ?? 0) + delta
  if (next > 0) counts.set(rowKey, next)
  else counts.delete(rowKey)
}

const hasOpenMailRow = (
  client: ReturnType<typeof useQueryClient>,
  rowKey: string,
) => (openMailRows.get(client)?.get(rowKey) ?? 0) > 0

/** Ends any active or finished mail sync state for a connection. */
function endMailSync(
  client: ReturnType<typeof useQueryClient>,
  owner: string,
  connectionId: string,
) {
  client.setQueryData<MailSyncState>(
    mailSyncKey(owner, connectionId),
    (current = IDLE_MAIL_SYNC) => ({
      ...IDLE_MAIL_SYNC,
      runId: current.runId + 1,
      aborted: true,
    }),
  )
}

function useMailSync(owner: string, id: string) {
  const client = useQueryClient()
  const key = mailSyncKey(owner, id)
  const rowKey = `${owner}\0${id}`
  const state =
    useQuery<MailSyncState>({
      queryKey: key,
      queryFn: skipToken,
      gcTime: Infinity,
    }).data ?? IDLE_MAIL_SYNC
  const read = () => client.getQueryData<MailSyncState>(key) ?? IDLE_MAIL_SYNC
  const update = (next: (current: MailSyncState) => MailSyncState) => {
    if (sessionPageChanged()) return
    client.setQueryData<MailSyncState>(key, (current = IDLE_MAIL_SYNC) =>
      next(current),
    )
  }
  const isOpen = () => hasOpenMailRow(client, rowKey)
  useEffect(() => {
    adjustOpenMailRows(client, rowKey, 1)
    return () => adjustOpenMailRows(client, rowKey, -1)
  }, [client, rowKey])
  return { state, read, update, isOpen }
}

const connectionFingerprint = (account: JmapConnection) =>
  JSON.stringify([
    account.host_base,
    account.mailbox_ids,
    account.share_with_workspace === true,
  ])

const isSyncableStatus = (row: JmapConnection) =>
  row.last_status !== 'disconnected' && row.last_status !== 'reconnect_required'

const canKeepSyncingConnection = (
  current: JmapConnection | undefined,
  startFingerprint: string,
  allowAuthRefused: boolean,
) =>
  !!current &&
  connectionFingerprint(current) === startFingerprint &&
  isSyncableStatus(current) &&
  (allowAuthRefused || current.last_status !== 'auth_refused')

function isSyncAlreadyRunningError(error: unknown): boolean {
  if (error instanceof NativeToolError && error.code === 'sync_in_progress') {
    return true
  }
  return /\bsync_in_progress\b/i.test(describeError(error))
}

type ContinueCheck =
  { ok: true } | { ok: false; note: string | null; accountChanged?: boolean }

/** Fresh session + connection check before every mail sync batch. */
async function checkBeforeNextBatch(
  client: ReturnType<typeof useQueryClient>,
  owner: string,
  id: string,
  startFingerprint: string,
  isCurrent: () => boolean,
  step: number,
): Promise<ContinueCheck> {
  try {
    const freshSession = await bootstrap(true)
    if (ownerOf(freshSession) !== owner) {
      return {
        ok: false,
        note: LIFE_ACCOUNT_CHANGED,
        accountChanged: true,
      }
    }
  } catch {
    return { ok: false, note: 'Stopped: could not verify your sign-in.' }
  }
  let connections: Array<JmapConnection>
  try {
    const fresh = await client.fetchQuery({
      queryKey: lifeKey(owner, 'jmap'),
      queryFn: () =>
        callLifeTool<{ connections: Array<JmapConnection> }>(
          owner,
          'jmap_connections',
          {},
          isCurrent,
        ),
      staleTime: 0,
    })
    connections = fresh.connections
  } catch (error) {
    if (error instanceof SessionOwnerChangedError) {
      return {
        ok: false,
        note: LIFE_ACCOUNT_CHANGED,
        accountChanged: true,
      }
    }
    return { ok: false, note: 'Stopped: could not check this mail account.' }
  }
  const currentConnection = connections.find((row) => row.connection_id === id)
  if (
    !canKeepSyncingConnection(currentConnection, startFingerprint, step === 0)
  ) {
    const settingsChangedBeforeStart =
      step === 0 &&
      !!currentConnection &&
      connectionFingerprint(currentConnection) !== startFingerprint &&
      isSyncableStatus(currentConnection) &&
      currentConnection.share_with_workspace === true
    return {
      ok: false,
      note: settingsChangedBeforeStart
        ? "This account's settings changed. Press Sync again."
        : null,
    }
  }
  return { ok: true }
}

/** What syncs of one account could not save, kept until dismissed. */
type Unsaved = {
  /** Raised on disconnect, so a Sync started before it adds nothing. */
  generation: number
  /** Items too large to save. */
  named: Array<{ id: string; title: string | null }>
  /** Items that could not be read, which the server gives no names for. */
  unread: number
  /** Whether some of those may only have been deleted at the source. */
  maybeDeleted: boolean
}

const NOTHING_UNSAVED: Unsaved = {
  generation: 0,
  named: [],
  unread: 0,
  maybeDeleted: false,
}

function withSkips(
  held: Unsaved,
  answer: SyncAnswer | null | undefined,
): Unsaved {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer))
    return held
  const tooLarge = Array.isArray(answer.item_errors)
    ? answer.item_errors.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === 'object' && !Array.isArray(item),
      )
    : []
  const skipped = nonNegInt(answer.skipped)
  const malformed = nonNegInt(answer.skipped_malformed)
  const resync = nonNegInt(answer.resync_count)
  const unread = Math.max(0, skipped - tooLarge.length) + malformed
  if (tooLarge.length === 0 && unread === 0) return held
  const named = new Map(held.named.map((item) => [item.id, item.title]))
  for (const item of tooLarge) {
    const id = nonEmptyText(item.item_id) ?? crypto.randomUUID()
    const title = nonEmptyText(item.title)
    named.set(id, title)
  }
  return {
    generation: held.generation,
    named: [...named].map(([id, title]) => ({ id, title })),
    // A re-read counts the same ones again, so it does not add to them.
    unread: resync > 0 ? Math.max(held.unread, unread) : held.unread + unread,
    maybeDeleted: held.maybeDeleted || malformed > 0,
  }
}

const unsavedKey = (owner: string, ...account: Array<string>) => [
  'life-unsaved',
  owner,
  ...account,
]

// Kept in the client cache and not in a component: the notice has to outlast
// the panel, which unmounts when another tab is opened.
function useUnsaved(key: Array<string>) {
  const client = useQueryClient()
  const held =
    useQuery<Unsaved>({
      queryKey: key,
      queryFn: skipToken,
      gcTime: Infinity,
    }).data ?? NOTHING_UNSAVED
  const change = (next: (current: Unsaved) => Unsaved) =>
    client.setQueryData<Unsaved>(key, (current = NOTHING_UNSAVED) =>
      next(current),
    )
  const generation = () => client.getQueryData<Unsaved>(key)?.generation ?? 0
  return {
    held,
    generation,
    /** Runs a sync and adds what it could not save. */
    async during<TAnswer extends SyncAnswer | null | undefined>(
      run: () => Promise<TAnswer>,
    ) {
      const started = generation()
      const answer = await run()
      change((current) =>
        current.generation === started ? withSkips(current, answer) : current,
      )
      return answer
    },
    dismiss: () =>
      change((current) => ({
        ...NOTHING_UNSAVED,
        generation: current.generation,
      })),
    /** For an account that is disconnected. */
    forget: () =>
      change((current) => ({
        ...NOTHING_UNSAVED,
        generation: current.generation + 1,
      })),
  }
}

/** How many too-large titles are listed before asking. */
const LISTED = 5

/** Says what syncs could not save, until it is dismissed. */
function UnsavedNote({
  unsaved,
  noun,
  app,
}: {
  unsaved: ReturnType<typeof useUnsaved>
  noun: 'message' | 'event'
  app: string
}) {
  const [all, setAll] = useState(false)
  const listId = useId()
  const { named, unread, maybeDeleted } = unsaved.held
  const total = named.length + unread
  if (total === 0) return null
  const them = total === 1 ? 'it' : 'them'
  const count = (many: number, other = '') =>
    many === 1 ? `1 ${other}${noun}` : `${many} ${other}${noun}s`
  return (
    <Alert variant="warning" className="w-full px-2.5 py-2">
      <AlertDescription className="min-w-0 gap-1.5 text-xs">
        {named.length > 0 && (
          <>
            <p>
              {count(named.length)} {named.length === 1 ? 'was' : 'were'} too
              large to save:
            </p>
            <ul id={listId} className="list-disc pl-4 text-ink">
              {(all ? named : named.slice(0, LISTED)).map(({ id, title }) => (
                <li key={id} className="break-words">
                  {title ? <bdi>{title}</bdi> : `Untitled ${noun}`}
                </li>
              ))}
            </ul>
            {named.length > LISTED && (
              <Button
                size="xs"
                variant="ghost"
                className="self-start"
                aria-expanded={all}
                aria-controls={listId}
                onClick={() => setAll(!all)}
              >
                {all ? 'Show fewer' : `Show all ${named.length}`}
              </Button>
            )}
          </>
        )}
        {unread > 0 && (
          <p>
            {count(unread, named.length > 0 ? 'other ' : '')} could not be read
            and {unread === 1 ? 'was' : 'were'} not saved.
            {maybeDeleted &&
              ` ${unread === 1 ? 'It may' : 'Some may'} have been deleted from your mail account in the meantime.`}
          </p>
        )}
        <p>
          Syncing again will not save {them}.{' '}
          {unread === 0
            ? `Open ${them} in ${app} to read ${them}.`
            : `Check ${app} for anything you expected to find here.`}
        </p>
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={(event) => {
            // This button leaves with the notice, so focus goes to its row.
            event.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus()
            setAll(false)
            unsaved.dismiss()
          }}
        >
          Dismiss
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** What a running or finished sync has to say besides a refusal. */
function SyncNotes({
  answer,
  canSync,
  progress,
  finishingEarlier,
}: {
  answer: SyncAnswer | null | undefined
  canSync: boolean
  progress?: MailSyncState
  finishingEarlier?: boolean
}) {
  const cancelled = nonNegInt(answer?.cancelled)
  const hasAuthError = nonEmptyText(answer?.auth_error) !== null
  const running = progress?.running === true
  const stopping = running && progress.stopRequested
  const stoppedByUser = !running && progress?.stopRequested === true
  const statusLine = running
    ? stopping
      ? progress.hasSavedCount && progress.saved > 0
        ? `Stopping after this batch… ${savedMessagesText(progress.saved)} saved so far.`
        : 'Stopping after this batch…'
      : progress.hasSavedCount && progress.saved > 0
        ? `Syncing… ${savedMessagesText(progress.saved)} saved so far.`
        : 'Syncing…'
    : finishingEarlier
      ? 'Finishing an earlier sync…'
      : stoppedByUser
        ? progress.hasSavedCount && progress.saved > 0
          ? `Sync stopped. ${savedMessagesText(progress.saved)} saved.`
          : 'Sync stopped.'
        : progress?.hasSavedCount && progress.saved > 0
          ? `${savedMessagesText(progress.saved)} saved.`
          : null
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex w-full flex-col gap-1.5 empty:hidden"
    >
      {statusLine && <p className="w-full">{statusLine}</p>}
      {!running && progress?.note && <p className="w-full">{progress.note}</p>}
      {!running && cancelled > 0 && (
        <p className="w-full">
          {cancelled === 1
            ? '1 event was cancelled.'
            : `${cancelled} events were cancelled.`}
        </p>
      )}
      {!running && canSync && !hasAuthError && answer?.more === true && (
        <p className="w-full">There is more to fetch. Sync again.</p>
      )}
    </div>
  )
}

function Inboxes() {
  const owner = useOwner()
  const grants = useQuery({
    queryKey: lifeKey(owner, 'grants'),
    retry,
    queryFn: () => callLifeTool<{ grants: Array<Grant> }>(owner, 'life_grants'),
  })
  const connectors = useQuery({
    queryKey: lifeKey(owner, 'connectors'),
    retry,
    queryFn: () =>
      readFor(owner, () =>
        theoremJson<{ providers: Array<Connector> }>('/api/chat/v1/connectors'),
      ).catch((error: unknown) => {
        if (error instanceof AccountChanged) {
          throw new SessionOwnerChangedError(LIFE_ACCOUNT_CHANGED)
        }
        throw error
      }),
  })
  return (
    <Section title="Inboxes" Mark={Icon.Mail}>
      <ToolError error={grants.error} />
      <ToolError error={connectors.error} />
      {INBOXES.map(({ source, provider }) => {
        const account = connectors.data?.providers.find(
          (row) => row.provider === provider,
        )
        return (
          <InboxRow
            key={`${source}:${account?.account?.label ?? ''}`}
            source={source}
            provider={provider}
            grant={grants.data?.grants.find((row) => row.source === source)}
            granted={!!grants.data}
            account={account}
          />
        )
      })}
    </Section>
  )
}

function InboxRow({
  source,
  provider,
  grant,
  granted,
  account,
}: {
  source: (typeof INBOXES)[number]['source']
  provider: (typeof INBOXES)[number]['provider']
  grant: Grant | undefined
  /** Whether the grants are known. */
  granted: boolean
  account: Connector | undefined
}) {
  const owner = useOwner()
  const connectKey = lifeKey(owner, 'inbox-connect')
  const permissionKey = lifeKey(owner, 'permission')
  const syncKey = lifeKey(owner, 'inbox-sync')
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  // The account is granted at the provider, which sends the person back here.
  const connect = useMutation({
    mutationKey: connectKey,
    gcTime: 0,
    mutationFn: () =>
      runAsLifeOwner(owner, (guard) =>
        mutate(
          (headers) =>
            theoremJson<{ authorizationUrl: string }>(
              `/api/chat/v1/connectors/${provider}/connect`,
              {
                method: 'POST',
                headers: { ...headers },
                body: { returnTo: location.pathname + location.search },
              },
            ),
          guard,
        ),
      ),
    onSuccess: ({ authorizationUrl }) => {
      if (mountedRef.current) location.assign(authorizationUrl)
    },
  })
  const [shared, setShared] = useState(false)
  const allow = useLifeMutation(
    () =>
      callLifeTool(owner, 'life_store_grant', {
        source,
        share_with_workspace: shared,
      }),
    [lifeKey(owner, 'grants')],
    { mutationKey: permissionKey },
  )
  // Another account connected for the same inbox has its own list.
  const unsaved = useUnsaved(
    unsavedKey(owner, 'inbox', source, account?.account?.label ?? ''),
  )
  const revoke = useLifeMutation(
    async () => {
      const answer = await callLifeTool(owner, 'life_revoke_grant', { source })
      unsaved.forget()
      return answer
    },
    [lifeKey(owner, 'grants')],
    { mutationKey: permissionKey },
  )
  const sync = useLifeMutation(
    () =>
      unsaved.during(() =>
        callLifeTool<SyncAnswer>(owner, 'life_sync_inbox', { source }),
      ),
    [lifeKey(owner, 'gate'), lifeKey(owner, 'grants')],
    { mutationKey: syncKey },
  )
  const connecting = useIsMutating({ mutationKey: connectKey }) > 0
  // Allow and Revoke change the same permission, so one runs at a time.
  const changing = useIsMutating({ mutationKey: permissionKey }) > 0
  const syncing = useIsMutating({ mutationKey: syncKey }) > 0
  const active = grant?.status === 'active'
  // A grant given without the yes syncs nothing until it is given again.
  const syncs = active && grant.share_with_workspace === true
  const askAgain =
    grant?.status === 'grant_again'
      ? 'An earlier permission covered the whole workspace and no longer counts. Allow it again to sync.'
      : active && !syncs
        ? 'Allowed without sharing, so nothing is synced. Allow it again to sync.'
        : null
  const connected = account?.status === 'connected'
  // Offered only once the grants are known.
  const allowable = granted && connected && !syncs
  const authError = nonEmptyText(sync.data?.auth_error)
  return (
    <div
      role="group"
      aria-label={source}
      tabIndex={-1}
      className="flex flex-wrap items-center gap-1.5"
    >
      <span className="min-w-0 flex-1 break-words text-ink capitalize">
        {source}
        {connected && account.account?.label && (
          <span className="ml-1.5 text-ink-muted normal-case">
            <bdi>
              <VisibleText text={account.account.label} />
            </bdi>
          </span>
        )}
      </span>
      {account && !connected && (
        <Button
          size="xs"
          variant="outline"
          disabled={connecting}
          onClick={() => connect.mutate()}
        >
          Connect
        </Button>
      )}
      {syncs && connected && (
        <Button
          size="xs"
          variant="outline"
          disabled={syncing}
          onClick={() => {
            clear(connect, allow, revoke)
            sync.mutate(undefined)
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
            revoke.mutate(undefined)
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
      {/* Each apart: one refusal must not cover another. */}
      <ToolError error={connect.error} />
      <ToolError error={allow.error} />
      <ToolError error={revoke.error} />
      <ToolError error={sync.error} />
      <SyncNotes answer={sync.data} canSync={syncs && connected} />
      <UnsavedNote
        unsaved={unsaved}
        noun={source === 'calendar' ? 'event' : 'message'}
        app={source === 'calendar' ? 'your calendar app' : 'Gmail'}
      />
      {syncs && connected && authError && (
        <Alert variant="warning" className="w-full px-2.5 py-2">
          <AlertDescription className="min-w-0 text-xs break-words whitespace-pre-line">
            Not synced: <bdi>{authError}</bdi>.
          </AlertDescription>
        </Alert>
      )}
      {allowable && (
        <>
          <div className="w-full">
            <ShareChoice
              checked={shared}
              disabled={changing}
              onChange={setShared}
            />
          </div>
          <Button
            size="xs"
            variant="outline"
            disabled={changing || !shared}
            onClick={(event) => {
              // This button leaves once allowed, so focus goes to its row.
              event.currentTarget
                .closest<HTMLElement>('[role="group"]')
                ?.focus()
              clear(connect, revoke, sync)
              allow.mutate(undefined, { onSuccess: () => setShared(false) })
            }}
          >
            Allow
          </Button>
        </>
      )}
    </div>
  )
}

type JmapMailbox = { id: string; name: string; role?: string | null }

function JmapAccounts() {
  const client = useQueryClient()
  const owner = useOwner()
  const accounts = useQuery({
    queryKey: lifeKey(owner, 'jmap'),
    retry,
    queryFn: () =>
      callLifeTool<{ connections: Array<JmapConnection> }>(
        owner,
        'jmap_connections',
      ),
  })
  const [draft, setDraft] = useState({ host_base: '', bearer_token: '' })
  const [chosen, setChosen] = useState<Array<string>>([])
  const [agreed, setAgreed] = useState(false)
  const [replacing, setReplacing] = useState(false)
  // Bumped on every edit so Connect can check whether the draft stayed unchanged
  // without storing bearer_token inside TanStack MutationCache variables.
  const draftVersionRef = useRef(0)
  const submittingRef = useRef(false)
  const pendingFindRef = useRef<{
    host_base: string
    bearer_token: string
  } | null>(null)
  const pendingConnectRef = useRef<{
    connection_id: string
    host_base: string
    bearer_token: string
    mailbox_ids: Array<string>
    share_with_workspace: boolean
  } | null>(null)
  useEffect(() => {
    return () => {
      pendingFindRef.current = null
      pendingConnectRef.current = null
      submittingRef.current = false
    }
  }, [])
  const name = connectionName(draft.host_base)
  // A disconnected one holds no token, so nothing is lost by saving over it.
  const replaced = accounts.data?.connections.find(
    (row) => row.connection_id === name && row.last_status !== 'disconnected',
  )
  // Asking the host for its mailboxes is also what proves the host and token work.
  const find = useLifeMutation(
    () => {
      const payload = pendingFindRef.current
      pendingFindRef.current = null
      if (!payload) {
        return Promise.reject(new Error('No mail account draft to check.'))
      }
      return callLifeTool<{ mailboxes: Array<JmapMailbox> }>(
        owner,
        'jmap_mailboxes_discover',
        payload,
      )
    },
    // Another window may have saved this host since the list was read.
    [lifeKey(owner, 'jmap')],
    { networkMode: 'always' },
  )
  // How often each account was saved here. A new token is a new row, so what
  // the old one was answering is not said of it.
  const [saved, setSaved] = useState<Record<string, number>>({})
  const resetDraft = (change: Partial<typeof draft>) => {
    draftVersionRef.current += 1
    pendingFindRef.current = null
    pendingConnectRef.current = null
    submittingRef.current = false
    setDraft((current) => ({ ...current, ...change }))
    setChosen([])
    setAgreed(false)
    setReplacing(false)
    find.reset()
  }
  const connect = useLifeMutation(
    (_submitted: { connectionId: string; draftVersion: number }) => {
      const payload = pendingConnectRef.current
      pendingConnectRef.current = null
      if (!payload) {
        return Promise.reject(new Error('No mail account draft to connect.'))
      }
      return callLifeTool(owner, 'jmap_connect', payload)
    },
    [lifeKey(owner, 'jmap')],
    {
      networkMode: 'always',
      done: (submitted) => {
        setSaved((current) => ({
          ...current,
          [submitted.connectionId]: (current[submitted.connectionId] ?? 0) + 1,
        }))
        // A sync that began on the old token must not write onto the new row.
        client.setQueryData<Unsaved>(
          unsavedKey(owner, 'mail', submitted.connectionId),
          (current = NOTHING_UNSAVED) => ({
            ...NOTHING_UNSAVED,
            generation: current.generation + 1,
          }),
        )
        endMailSync(client, owner, submitted.connectionId)
        // Clear the draft only if it is still the one submitted.
        if (draftVersionRef.current === submitted.draftVersion) {
          resetDraft({ host_base: '', bearer_token: '' })
        }
      },
    },
  )
  const edit = (change: Partial<typeof draft>) => {
    resetDraft(change)
    clear(connect)
  }
  // An earlier refusal left standing would be read as this action's answer.
  const clearForm = () => {
    pendingFindRef.current = null
    pendingConnectRef.current = null
    submittingRef.current = false
    clear(connect)
    if (find.isError) find.reset()
  }
  const canSubmit = Boolean(
    name &&
    draft.bearer_token &&
    !find.isPending &&
    !connect.isPending &&
    (!find.data ||
      (!accounts.isFetching &&
        !accounts.isError &&
        chosen.length > 0 &&
        agreed &&
        (!replaced || replacing))),
  )
  return (
    <Section title="Mail accounts">
      <ToolError error={accounts.error} />
      {accounts.isError && !isMissingTool(accounts.error) && (
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          disabled={accounts.isFetching}
          onClick={() => void accounts.refetch()}
        >
          Try again
        </Button>
      )}
      <ToolError error={find.error} />
      <ToolError error={connect.error} />
      <ul className="flex flex-col gap-1.5">
        {accounts.data?.connections.map((account) => (
          <MailRow
            key={`${account.connection_id}:${saved[account.connection_id] ?? 0}`}
            account={account}
            onAct={clearForm}
          />
        ))}
      </ul>
      {/* A token is asked for only once the server has listed connections. */}
      {accounts.data && (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (!canSubmit || submittingRef.current) return
            submittingRef.current = true
            if (!find.data) {
              pendingFindRef.current = {
                host_base: draft.host_base,
                bearer_token: draft.bearer_token,
              }
              find.mutate(undefined, {
                onSuccess: ({ mailboxes }) =>
                  setChosen(
                    mailboxes
                      .filter((mailbox) => mailbox.role === 'inbox')
                      .map((mailbox) => mailbox.id),
                  ),
                onSettled: () => {
                  submittingRef.current = false
                },
              })
              return
            }
            pendingConnectRef.current = {
              connection_id: name,
              host_base: draft.host_base,
              bearer_token: draft.bearer_token,
              mailbox_ids: chosen,
              share_with_workspace: agreed,
            }
            connect.mutate(
              {
                connectionId: name,
                draftVersion: draftVersionRef.current,
              },
              {
                onSettled: () => {
                  submittingRef.current = false
                },
              },
            )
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
            <label key={mailbox.id} className="flex items-start gap-1.5">
              <Checkbox
                checked={chosen.includes(mailbox.id)}
                disabled={connect.isPending}
                onCheckedChange={(checked) =>
                  setChosen((current) =>
                    checked
                      ? [...current, mailbox.id]
                      : current.filter((id) => id !== mailbox.id),
                  )
                }
              />
              <span className="min-w-0 break-words text-ink">
                <bdi>
                  <VisibleText text={mailbox.name} />
                </bdi>
              </span>
            </label>
          ))}
          {find.data && (
            <ShareChoice
              checked={agreed}
              disabled={connect.isPending}
              onChange={setAgreed}
            />
          )}
          {find.data && replaced && (
            <label className="flex items-start gap-1.5">
              <Checkbox
                checked={replacing}
                disabled={connect.isPending}
                onCheckedChange={(value) => setReplacing(value === true)}
              />
              <span className="min-w-0 break-words text-ink">
                Replace the account already saved as{' '}
                <bdi>
                  <VisibleText text={name} />
                </bdi>
                . There is one per host, so its saved token and mailboxes are
                overwritten.
              </span>
            </label>
          )}
          <Button
            size="xs"
            variant="outline"
            type="submit"
            className="self-start"
            disabled={!canSubmit}
          >
            {find.data ? 'Connect' : 'Find mailboxes'}
          </Button>
        </form>
      )}
    </Section>
  )
}

function MailRow({
  account,
  onAct,
}: {
  account: JmapConnection
  onAct: () => void
}) {
  const owner = useOwner()
  const id = account.connection_id
  const client = useQueryClient()
  const mailSyncKeyPrefix = lifeKey(owner, 'mail-sync')
  const syncKey = lifeKey(owner, 'mail-sync', id)
  const disconnectKey = lifeKey(owner, 'mail-disconnect')
  const unsaved = useUnsaved(unsavedKey(owner, 'mail', id))
  const mailSync = useMailSync(owner, id)
  const progress = mailSync.state

  const sync = useLifeMutation(
    async () => {
      const startFingerprint = connectionFingerprint(account)
      const startedGen = unsaved.generation()
      const runId = mailSync.read().runId + 1
      const isRunCurrent = () => mailSync.read().runId === runId
      let totalSaved = 0
      let hasSavedCount = false
      let previousToken: string | null = null
      let lastAnswer: SyncAnswer | undefined
      let stopNote: string | null = null
      let runError: unknown = null
      let accountChanged = false
      const shouldStopLocally = () => {
        const current = mailSync.read()
        return (
          current.runId !== runId ||
          current.stopRequested ||
          current.aborted ||
          !mailSync.isOpen() ||
          unsaved.generation() !== startedGen
        )
      }
      mailSync.update(() => ({ ...IDLE_MAIL_SYNC, runId, running: true }))
      try {
        for (let step = 0; step < MAX_MAIL_SYNC_CALLS; step++) {
          const check = await checkBeforeNextBatch(
            client,
            owner,
            id,
            startFingerprint,
            isRunCurrent,
            step,
          )
          if (!check.ok && check.accountChanged) accountChanged = true
          if (shouldStopLocally()) break
          if (!check.ok) {
            stopNote = check.note
            break
          }
          let answer: SyncAnswer | null | undefined
          try {
            answer = await unsaved.during(() =>
              callLifeTool<SyncAnswer | null | undefined>(
                owner,
                'jmap_sync',
                { connection_id: id },
                isRunCurrent,
              ),
            )
          } catch (error) {
            if (isSyncAlreadyRunningError(error)) {
              stopNote =
                'A sync is already running for this account. Try again in a moment.'
            } else if (error instanceof SessionOwnerChangedError) {
              accountChanged = true
              stopNote = LIFE_ACCOUNT_CHANGED
            } else if (
              error instanceof StaleRequestError &&
              mailSync.read().runId !== runId
            ) {
              // Run was ended or replaced locally; stop quietly.
            } else {
              runError = error
            }
            break
          }
          lastAnswer = retainedSyncAnswer(answer)
          const callSaved = savedInAnswer(answer)
          if (answerHasSavedCount(answer)) {
            hasSavedCount = true
            totalSaved += callSaved
          }
          mailSync.update((current) =>
            current.runId === runId
              ? { ...current, saved: totalSaved, hasSavedCount }
              : current,
          )
          const nextToken = cursorToken(answer)
          const tokenAdvanced =
            nextToken !== null && nextToken !== previousToken
          if (nextToken !== null) previousToken = nextToken
          const canContinue =
            answer?.more === true &&
            nonEmptyText(answer.auth_error) === null &&
            answer.cursor_persisted !== false &&
            answer.connection_changed_during_sync !== true &&
            (callSaved > 0 || tokenAdvanced)
          if (
            !canContinue ||
            step + 1 >= MAX_MAIL_SYNC_CALLS ||
            shouldStopLocally()
          ) {
            break
          }
          void client.invalidateQueries({ queryKey: lifeKey(owner, 'gate') })
        }
      } finally {
        if (!accountChanged || mailSync.isOpen()) {
          mailSync.update((current) =>
            current.runId === runId
              ? {
                  ...current,
                  running: false,
                  saved: totalSaved,
                  hasSavedCount,
                  note: stopNote,
                  answer: runError || stopNote ? undefined : lastAnswer,
                  error: runError,
                }
              : current,
          )
        }
        if (!sessionPageChanged() && !accountChanged) {
          void client.invalidateQueries({ queryKey: lifeKey(owner, 'jmap') })
          void client.invalidateQueries({ queryKey: lifeKey(owner, 'gate') })
        }
      }
    },
    [],
    { mutationKey: syncKey },
  )
  const disconnect = useLifeMutation(
    async () => {
      const answer = await callLifeTool(owner, 'jmap_disconnect', {
        connection_id: id,
      })
      unsaved.forget()
      endMailSync(client, owner, id)
      return answer
    },
    [lifeKey(owner, 'jmap')],
    { mutationKey: disconnectKey },
  )
  const anySyncing = useIsMutating({ mutationKey: mailSyncKeyPrefix }) > 0
  const rowSyncing = useIsMutating({ mutationKey: syncKey }) > 0
  const syncing = anySyncing || progress.running
  const disconnecting = useIsMutating({ mutationKey: disconnectKey }) > 0
  const off = account.last_status === 'disconnected'
  const why = off
    ? 'Connect it again below to sync.'
    : account.share_with_workspace !== true
      ? 'Connected without sharing, so nothing is synced. Connect it again below to sync.'
      : account.last_status === 'reconnect_required'
        ? 'The saved token can no longer be opened. Connect it again below to sync.'
        : null
  const activeProgress = off ? undefined : progress
  const stopping = progress.running && progress.stopRequested
  const finishingEarlier = !why && !progress.running && rowSyncing
  const authError = nonEmptyText(activeProgress?.answer?.auth_error)
  return (
    <li
      tabIndex={-1}
      aria-label={visibleText(id)}
      className="flex flex-wrap items-center gap-1.5"
    >
      <span className="min-w-0 flex-1">
        <span className="block break-words text-ink">
          <bdi>
            <VisibleText text={id} />
          </bdi>
        </span>
        <span className="block truncate">
          {mailStatusLabel(account.last_status)}
        </span>
      </span>
      {!why && (
        <Button
          size="xs"
          variant="outline"
          disabled={syncing}
          onClick={() => {
            if (client.isMutating({ mutationKey: mailSyncKeyPrefix }) > 0)
              return
            onAct()
            clear(disconnect)
            sync.mutate(undefined)
          }}
        >
          Sync
        </Button>
      )}
      {!why && progress.running && (
        <Button
          size="xs"
          variant="outline"
          disabled={stopping}
          onClick={() => {
            mailSync.update((current) =>
              current.running ? { ...current, stopRequested: true } : current,
            )
          }}
        >
          {stopping ? 'Stopping…' : 'Stop'}
        </Button>
      )}
      {!off && (
        <Button
          size="xs"
          variant="ghost"
          disabled={disconnecting}
          onClick={() => {
            onAct()
            mailSync.update((current) =>
              current.running
                ? { ...current, aborted: true }
                : { ...IDLE_MAIL_SYNC, runId: current.runId },
            )
            disconnect.mutate(undefined)
          }}
        >
          Disconnect
        </Button>
      )}
      {why && <p className="w-full">{why}</p>}
      {!off && (
        <p className="w-full">
          Disconnect stops syncing. Mail already synced stays readable in this
          workspace.
        </p>
      )}
      {/* Each apart: one that answers late must not cover the other. */}
      <ToolError error={activeProgress?.error ?? null} />
      <ToolError error={disconnect.error} />
      <SyncNotes
        answer={activeProgress?.answer}
        canSync={!why}
        progress={activeProgress}
        finishingEarlier={finishingEarlier}
      />
      <UnsavedNote unsaved={unsaved} noun="message" app="your mail app" />
      {!why && authError && (
        <Alert variant="warning" className="w-full px-2.5 py-2">
          <AlertDescription className="min-w-0 text-xs break-words whitespace-pre-line">
            Not synced: <bdi>{authError}</bdi>.
          </AlertDescription>
        </Alert>
      )}
    </li>
  )
}

export function LifePanel() {
  const changed = useSyncExternalStore(
    subscribeSessionOwner,
    sessionPageChanged,
    () => false,
  )
  const client = useQueryClient()
  useEffect(() => {
    if (changed)
      for (const root of LIFE_CACHE_ROOTS)
        client.removeQueries({ queryKey: [root] })
  }, [changed, client])
  if (changed)
    return (
      <p role="status" className="px-2 py-2 text-xs text-ink-muted">
        {LIFE_ACCOUNT_CHANGED} Reload this page to continue.
      </p>
    )
  return <SignedInLifePanel />
}

function SignedInLifePanel() {
  const session = useSessionOwner(LIFE_CACHE_ROOTS)
  return (
    <>
      {session.switched && (
        <p role="status" className="px-2 pt-2 text-xs text-ink-muted">
          {LIFE_ACCOUNT_CHANGED}
        </p>
      )}
      {session.owner && session.tenantId !== undefined ? (
        <OwnerContext.Provider key={session.owner} value={session.owner}>
          <Aliases userSlug={session.tenantId} />
          <Arrivals />
          <Identity />
          <Outbound />
          <Inboxes />
          <JmapAccounts />
        </OwnerContext.Provider>
      ) : session.error ? (
        <div className="flex flex-col gap-2 px-2 py-2">
          <ToolError error={session.error} />
          <Button
            size="xs"
            variant="outline"
            className="self-start"
            onClick={() => void session.retry()}
          >
            Try again
          </Button>
        </div>
      ) : (
        <p role="status" className="px-2 py-2 text-xs text-ink-muted">
          Checking your sign-in…
        </p>
      )}
    </>
  )
}
