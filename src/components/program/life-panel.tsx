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
import { useEffect, useId, useRef, useState } from 'react'
import { Alert, AlertDescription } from '@/components/coss/alert'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Group } from '@/components/coss/group'
import { Input } from '@/components/coss/input'
import { Textarea } from '@/components/coss/textarea'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { bootstrap, describeError, mutate } from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'
import { callTool, isMissingTool, NativeToolError } from '@/lib/theorem/native'
import { theoremJson } from '@/lib/theorem/passthrough'
import { Choice, Section, ToolError } from './section'

const lifeKey = (...parts: Array<string>) => ['life', ...parts]
/** A missing tool stays missing, so it is said at once. Other failures retry. */
const retry = (failures: number, error: Error) =>
  !isMissingTool(error) && failures < 3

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

function useLifeMutation<TArgs, TData = unknown>(
  run: (args: TArgs) => Promise<TData>,
  keys: Array<ReadonlyArray<string>>,
  // Runs as of the latest render, where a mutate() callback keeps the one it saw.
  done?: (args: TArgs) => void,
  // Names the call for `useIsMutating`, where rows each hold their own.
  mutationKey?: Array<string>,
) {
  const client = useQueryClient()
  const doneRef = useRef(done)
  useEffect(() => {
    doneRef.current = done
  }, [done])
  return useMutation({
    mutationKey,
    mutationFn: run,
    onSuccess: (_data, args) => {
      for (const queryKey of keys) void client.invalidateQueries({ queryKey })
      doneRef.current?.(args)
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
  const revokeKey = lifeKey('revoke-alias')
  const revoke = useLifeMutation(
    (name: string) => callTool('life_revoke_alias', { alias: name }),
    [lifeKey('aliases')],
    undefined,
    revokeKey,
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
      callTool<{ transmitted?: boolean } | null | undefined>(
        'life_outbound_send',
        {
          ...draft,
          template,
        },
      ),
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
  stopping: boolean
  stopRequested: boolean
  aborted: boolean
  openCount: number
  saved: number
  hasSavedCount: boolean
  stoppedByUser: boolean
  note: string | null
  answer: SyncAnswer | null | undefined
}

const IDLE_MAIL_SYNC: MailSyncState = {
  runId: 0,
  running: false,
  stopping: false,
  stopRequested: false,
  aborted: false,
  openCount: 0,
  saved: 0,
  hasSavedCount: false,
  stoppedByUser: false,
  note: null,
  answer: undefined,
}

const mailSyncKey = (connectionId: string) => ['life-mail-sync', connectionId]

function useMailSync(id: string) {
  const client = useQueryClient()
  const key = mailSyncKey(id)
  const state =
    useQuery<MailSyncState>({
      queryKey: key,
      queryFn: skipToken,
      gcTime: Infinity,
    }).data ?? IDLE_MAIL_SYNC
  const read = () => client.getQueryData<MailSyncState>(key) ?? IDLE_MAIL_SYNC
  const update = (next: (current: MailSyncState) => MailSyncState) =>
    client.setQueryData<MailSyncState>(key, (current = IDLE_MAIL_SYNC) =>
      next(current),
    )
  useEffect(() => {
    const syncStateKey = mailSyncKey(id)
    client.setQueryData<MailSyncState>(
      syncStateKey,
      (current = IDLE_MAIL_SYNC) => ({
        ...current,
        openCount: current.openCount + 1,
      }),
    )
    return () => {
      client.setQueryData<MailSyncState>(
        syncStateKey,
        (current = IDLE_MAIL_SYNC) => ({
          ...current,
          openCount: Math.max(0, current.openCount - 1),
        }),
      )
    }
  }, [client, id])
  return { state, read, update }
}

const connectionFingerprint = (account: JmapConnection) =>
  JSON.stringify([
    account.host_base,
    account.mailbox_ids,
    account.share_with_workspace === true,
  ])

const canKeepSyncingConnection = (
  current: JmapConnection | undefined,
  startFingerprint: string,
) =>
  !!current &&
  connectionFingerprint(current) === startFingerprint &&
  current.last_status !== 'disconnected' &&
  current.last_status !== 'reconnect_required' &&
  current.last_status !== 'auth_refused'

function isSyncAlreadyRunningError(error: unknown): boolean {
  if (error instanceof NativeToolError && error.code === 'sync_in_progress') {
    return true
  }
  return /\bsync_in_progress\b/i.test(describeError(error))
}

type ContinueCheck = { ok: true } | { ok: false; note: string | null }

/** Fresh session + connection check before each follow-up mail sync batch. */
async function checkBeforeNextBatch(
  client: ReturnType<typeof useQueryClient>,
  id: string,
  startedOwner: { tenantId: string; principalId: string },
  startFingerprint: string,
  guard: MutationGuard,
): Promise<ContinueCheck> {
  let freshSession: { tenantId: string; principalId: string }
  try {
    freshSession = await bootstrap(true)
  } catch {
    return { ok: false, note: 'Stopped: could not verify your sign-in.' }
  }
  if (
    freshSession.tenantId !== startedOwner.tenantId ||
    freshSession.principalId !== startedOwner.principalId
  ) {
    return { ok: false, note: 'Stopped: signed-in account changed.' }
  }
  let connections: Array<JmapConnection>
  try {
    const fresh = await client.fetchQuery({
      queryKey: lifeKey('jmap'),
      queryFn: () =>
        callTool<{ connections: Array<JmapConnection> }>(
          'jmap_connections',
          {},
          guard,
        ),
      staleTime: 0,
    })
    connections = fresh.connections
  } catch {
    return { ok: false, note: 'Stopped: could not check this mail account.' }
  }
  const currentConnection = connections.find((row) => row.connection_id === id)
  if (!canKeepSyncingConnection(currentConnection, startFingerprint)) {
    return { ok: false, note: null }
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

const unsavedKey = (...account: Array<string>) => ['life-unsaved', ...account]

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
}: {
  answer: SyncAnswer | null | undefined
  canSync: boolean
  progress?: MailSyncState
}) {
  const cancelled = nonNegInt(answer?.cancelled)
  const hasAuthError = nonEmptyText(answer?.auth_error) !== null
  const running = progress?.running === true
  const statusLine = running
    ? progress.stopping
      ? progress.hasSavedCount && progress.saved > 0
        ? `Stopping after this batch… ${savedMessagesText(progress.saved)} saved so far.`
        : 'Stopping after this batch…'
      : progress.hasSavedCount && progress.saved > 0
        ? `Syncing… ${savedMessagesText(progress.saved)} saved so far.`
        : 'Syncing…'
    : progress?.stoppedByUser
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
  const connectKey = lifeKey('inbox-connect')
  const permissionKey = lifeKey('permission')
  const syncKey = lifeKey('inbox-sync')
  // The account is granted at the provider, which sends the person back here.
  const connect = useMutation({
    mutationKey: connectKey,
    mutationFn: () =>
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
  const [shared, setShared] = useState(false)
  const allow = useLifeMutation(
    () =>
      callTool('life_store_grant', { source, share_with_workspace: shared }),
    [lifeKey('grants')],
    undefined,
    permissionKey,
  )
  // Another account connected for the same inbox has its own list.
  const unsaved = useUnsaved(
    unsavedKey('inbox', source, account?.account?.label ?? ''),
  )
  const revoke = useLifeMutation(
    async () => {
      const answer = await callTool('life_revoke_grant', { source })
      unsaved.forget()
      return answer
    },
    [lifeKey('grants')],
    undefined,
    permissionKey,
  )
  const sync = useLifeMutation(
    () =>
      unsaved.during(() => callTool<SyncAnswer>('life_sync_inbox', { source })),
    [lifeKey('gate'), lifeKey('grants')],
    undefined,
    syncKey,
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
      <span className="min-w-0 flex-1 truncate text-ink capitalize">
        {source}
        {connected && account.account?.label && (
          <span className="ml-1.5 text-ink-muted normal-case">
            <bdi>{account.account.label}</bdi>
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
            Not synced: {authError}.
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
  // How often each account was saved here. A new token is a new row, so what
  // the old one was answering is not said of it.
  const [saved, setSaved] = useState<Record<string, number>>({})
  const resetDraft = (change: Partial<typeof draft>) => {
    setDraft((current) => ({ ...current, ...change }))
    setChosen([])
    setAgreed(false)
    setReplacing(false)
    find.reset()
  }
  const connect = useLifeMutation(
    (submitted: {
      connectionId: string
      host_base: string
      bearer_token: string
      mailbox_ids: Array<string>
      share_with_workspace: boolean
    }) =>
      callTool('jmap_connect', {
        connection_id: submitted.connectionId,
        host_base: submitted.host_base,
        bearer_token: submitted.bearer_token,
        mailbox_ids: submitted.mailbox_ids,
        share_with_workspace: submitted.share_with_workspace,
      }),
    [lifeKey('jmap')],
    (submitted) => {
      setSaved((current) => ({
        ...current,
        [submitted.connectionId]: (current[submitted.connectionId] ?? 0) + 1,
      }))
      // A sync that began on the old token must not write onto the new row.
      client.setQueryData<Unsaved>(
        unsavedKey('mail', submitted.connectionId),
        (current = NOTHING_UNSAVED) => ({
          ...NOTHING_UNSAVED,
          generation: current.generation + 1,
        }),
      )
      client.setQueryData<MailSyncState>(
        mailSyncKey(submitted.connectionId),
        (current = IDLE_MAIL_SYNC) => ({
          ...IDLE_MAIL_SYNC,
          runId: current.runId + 1,
          aborted: true,
          openCount: current.openCount,
        }),
      )
      // Clear the draft only if it is still the one submitted.
      if (
        draft.host_base === submitted.host_base &&
        draft.bearer_token === submitted.bearer_token
      ) {
        resetDraft({ host_base: '', bearer_token: '' })
      }
    },
  )
  const edit = (change: Partial<typeof draft>) => {
    resetDraft(change)
    clear(connect)
  }
  // An earlier refusal left standing would be read as this action's answer.
  const clearForm = () => {
    clear(connect)
    if (find.isError) find.reset()
  }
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
            connect.mutate({
              connectionId: name,
              host_base: draft.host_base,
              bearer_token: draft.bearer_token,
              mailbox_ids: chosen,
              share_with_workspace: agreed,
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
                disabled={connect.isPending}
                onCheckedChange={(checked) =>
                  setChosen((current) =>
                    checked
                      ? [...current, mailbox.id]
                      : current.filter((id) => id !== mailbox.id),
                  )
                }
              />
              <span className="min-w-0 truncate text-ink">
                <bdi>{mailbox.name}</bdi>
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
              <span className="min-w-0 text-ink">
                Replace the account already saved as <bdi>{name}</bdi>. There is
                one per host, so its saved token and mailboxes are overwritten.
              </span>
            </label>
          )}
          <Button
            size="xs"
            variant="outline"
            type="submit"
            className="self-start"
            disabled={
              !name ||
              !draft.bearer_token ||
              find.isPending ||
              connect.isPending ||
              (find.data &&
                (accounts.isFetching ||
                  accounts.isError ||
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

function MailRow({
  account,
  onAct,
}: {
  account: JmapConnection
  onAct: () => void
}) {
  const id = account.connection_id
  const client = useQueryClient()
  const syncKey = lifeKey('mail-sync')
  const disconnectKey = lifeKey('mail-disconnect')
  const unsaved = useUnsaved(unsavedKey('mail', id))
  const mailSync = useMailSync(id)
  const progress = mailSync.state

  const sync = useLifeMutation(
    async (): Promise<SyncAnswer | null | undefined> => {
      const startFingerprint = connectionFingerprint(account)
      const startedGen = unsaved.generation()
      const runId = mailSync.read().runId + 1
      let totalSaved = 0
      let hasSavedCount = false
      let previousToken: string | null = null
      let lastAnswer: SyncAnswer | undefined
      let stopNote: string | null = null
      let failed = false
      const shouldStopLocally = () => {
        const current = mailSync.read()
        return (
          current.runId !== runId ||
          current.stopRequested ||
          current.aborted ||
          current.openCount === 0 ||
          unsaved.generation() !== startedGen
        )
      }
      mailSync.update((current) => ({
        ...IDLE_MAIL_SYNC,
        runId,
        running: true,
        openCount: current.openCount,
      }))
      try {
        const startedSession = await bootstrap()
        const startedOwner = {
          tenantId: startedSession.tenantId,
          principalId: startedSession.principalId,
        }
        const guard: MutationGuard = {
          owner: startedOwner,
          isCurrent: () => mailSync.read().runId === runId,
        }
        for (let step = 0; step < MAX_MAIL_SYNC_CALLS; step++) {
          let answer: SyncAnswer | null | undefined
          try {
            answer = await unsaved.during(() =>
              callTool<SyncAnswer | null | undefined>(
                'jmap_sync',
                { connection_id: id },
                guard,
              ),
            )
          } catch (error) {
            if (isSyncAlreadyRunningError(error)) {
              stopNote =
                'A sync is already running for this account. Try again in a moment.'
              break
            }
            failed = true
            throw error
          }
          lastAnswer = retainedSyncAnswer(answer)
          const callHasCount = answerHasSavedCount(answer)
          const callSaved = savedInAnswer(answer)
          if (callHasCount) {
            hasSavedCount = true
            totalSaved += callSaved
          }
          const nextToken = cursorToken(answer)
          const tokenAdvanced =
            nextToken !== null && nextToken !== previousToken
          if (nextToken !== null) previousToken = nextToken
          const hasAuthError = nonEmptyText(answer?.auth_error) !== null
          const wantsMore = answer?.more === true && !hasAuthError
          const stoppedByServer =
            answer?.cursor_persisted === false ||
            answer?.connection_changed_during_sync === true
          if (
            !wantsMore ||
            stoppedByServer ||
            (callSaved === 0 && !tokenAdvanced) ||
            step + 1 >= MAX_MAIL_SYNC_CALLS ||
            shouldStopLocally()
          ) {
            break
          }
          const check = await checkBeforeNextBatch(
            client,
            id,
            startedOwner,
            startFingerprint,
            guard,
          )
          if (!check.ok) {
            stopNote = check.note
            break
          }
          if (shouldStopLocally()) break
          mailSync.update((current) =>
            current.runId === runId
              ? {
                  ...current,
                  running: true,
                  stopping: false,
                  saved: totalSaved,
                  hasSavedCount,
                  stoppedByUser: false,
                }
              : current,
          )
          void client.invalidateQueries({ queryKey: lifeKey('gate') })
        }
        return stopNote ? undefined : lastAnswer
      } finally {
        mailSync.update((current) =>
          current.runId === runId
            ? {
                ...current,
                running: false,
                stopping: false,
                saved: totalSaved,
                hasSavedCount,
                stoppedByUser: current.stopRequested,
                note: stopNote,
                answer: failed || stopNote ? undefined : lastAnswer,
              }
            : current,
        )
        void client.invalidateQueries({ queryKey: lifeKey('jmap') })
        void client.invalidateQueries({ queryKey: lifeKey('gate') })
      }
    },
    [],
    undefined,
    syncKey,
  )
  const disconnect = useLifeMutation(
    async () => {
      const answer = await callTool('jmap_disconnect', { connection_id: id })
      unsaved.forget()
      return answer
    },
    [lifeKey('jmap')],
    undefined,
    disconnectKey,
  )
  const syncing =
    useIsMutating({ mutationKey: syncKey }) > 0 || progress.running
  const disconnecting = useIsMutating({ mutationKey: disconnectKey }) > 0
  const off = account.last_status === 'disconnected'
  const why = off
    ? 'Connect it again below to sync.'
    : account.share_with_workspace !== true
      ? 'Connected without sharing, so nothing is synced. Connect it again below to sync.'
      : account.last_status === 'reconnect_required'
        ? 'The saved token can no longer be opened. Connect it again below to sync.'
        : null
  const answer = sync.data ?? progress.answer
  const authError = nonEmptyText(answer?.auth_error)
  return (
    <li
      tabIndex={-1}
      aria-label={id}
      className="flex flex-wrap items-center gap-1.5"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ink">
          <bdi>{id}</bdi>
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
            if (syncing) return
            onAct()
            clear(disconnect)
            sync.mutate(undefined)
          }}
        >
          Sync
        </Button>
      )}
      {progress.running && (
        <Button
          size="xs"
          variant="outline"
          disabled={progress.stopping}
          onClick={() => {
            mailSync.update((current) => ({
              ...current,
              stopRequested: true,
              stopping: true,
            }))
          }}
        >
          {progress.stopping ? 'Stopping…' : 'Stop'}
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
                : {
                    ...IDLE_MAIL_SYNC,
                    runId: current.runId,
                    openCount: current.openCount,
                  },
            )
            clear(sync)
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
      <ToolError error={sync.error} />
      <ToolError error={disconnect.error} />
      <SyncNotes answer={answer} canSync={!why} progress={progress} />
      <UnsavedNote unsaved={unsaved} noun="message" app="your mail app" />
      {!why && authError && (
        <Alert variant="warning" className="w-full px-2.5 py-2">
          <AlertDescription className="min-w-0 text-xs break-words whitespace-pre-line">
            Not synced: {authError}.
          </AlertDescription>
        </Alert>
      )}
    </li>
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
