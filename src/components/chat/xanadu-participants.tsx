// SOURCING: ui/dialog over Base UI Dialog (the invite dialog) and coss ui Popover (the participant inspector), ui/button, @tanstack/react-query for the host's agent list (lib/theorem/agent-runtime, shared with the composer's runtime picker so both read the same readiness and the same reasons) and the model catalogue (lib/theorem/models), lib/theorem/xanadu for the invite route, and settings/observe's TurnLink, the app's existing link to a run's own trace page, for a lane's run.
import { useQuery } from '@tanstack/react-query'
import { useId, useMemo, useRef, useState } from 'react'
import type { FC, FormEvent, ReactNode } from 'react'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { TurnLink } from '@/components/settings/observe/parts'
import type { TheoremApproval } from '@/lib/theorem/approval'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  acpAgentsQuery,
  runtimeLabel,
  runtimeReadiness,
  startPeerSession,
} from '@/lib/theorem/agent-runtime'
import type { AgentRuntimeId } from '@/lib/theorem/agent-runtime'
import { resolvedModel, useModelCatalog } from '@/lib/theorem/models'
import {
  describeInviteRefusal,
  formatBudgetMicros,
  inviteParticipant,
} from '@/lib/theorem/xanadu'
import type {
  ActivityParticipantRecord,
  ExecutionLaneRecord,
} from '@/lib/theorem/xanadu'
import { cn } from '@/lib/utils'

// ── words ───────────────────────────────────────────────────────────────────

const KIND: Record<ActivityParticipantRecord['kind'], string> = {
  human: 'Person',
  foreground_agent: 'Foreground agent',
  peer_agent: 'Peer agent',
  worker_agent: 'Worker agent',
}

const STATE: Record<ActivityParticipantRecord['state'], string> = {
  active: 'Active',
  muted: 'Muted',
  paused: 'Paused',
  left: 'Left',
  revoked: 'Revoked',
}

const LANE_STATE: Record<ExecutionLaneRecord['state'], string> = {
  running: 'Running',
  paused: 'Paused',
  settled: 'Settled',
  cancelled: 'Cancelled',
  failed: 'Failed',
}

const CAPABILITY: Record<string, string> = {
  read_context: 'Read conversation context',
  invite_peer: 'Invite other participants',
}

function describeAudience(audience: ActivityParticipantRecord['audience']) {
  if (audience.kind === 'margin_only') return 'One margin note'
  if (audience.kind === 'direct_only') return 'Direct messages only'
  return 'Whole conversation'
}

// ── shared control styling (the participant bar's own) ──────────────────────

const quietButton =
  'inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11'

const fieldInput =
  'min-h-7 w-full min-w-0 rounded-md border border-separator bg-surface-raised/60 px-2 py-1 text-sm text-ink placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60'

// ── invite ──────────────────────────────────────────────────────────────────

type RuntimeKind = 'theorem' | AgentRuntimeId

/** A margin note the invitation can be limited to: shown by what it says. */
export type InviteMarginPlacement = { placementId: string; label: string }

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'participant'

/** Named refusals that mean the session this submission started can no longer be used. */
const SESSION_REFUSALS = [
  'xanadu_runtime_session_not_found',
  'xanadu_runtime_session_closed',
]

type Attempt = {
  fingerprint: string
  inviteKey: string
  sessionKey: string
  sessionId?: string
}

export type XanaduInviteFormProps = {
  threadId: string
  /** An agent session starts in a project; without one only a Theorem model can be invited. */
  projectId?: string
  /** Set when the form was opened from a margin discussion. */
  marginPlacement?: InviteMarginPlacement
  onInvited: (record: ActivityParticipantRecord) => void
  onClose: () => void
}

/**
 * Invite a participant without switching the conversation's foreground model.
 * A Theorem model joins as a peer under the model the person picks; Codex or
 * Claude Code joins as a runtime-bound peer: a session of its own is started in
 * the chosen folder and the invite names that exact session. One submission has
 * one idempotency key (and one session), so a double click, or a retry of the
 * same submission after a refusal, cannot invite or start twice.
 */
export const XanaduInviteForm: FC<XanaduInviteFormProps> = ({
  threadId,
  projectId,
  marginPlacement,
  onInvited,
  onClose,
}) => {
  const id = useId()
  const agents = useQuery(acpAgentsQuery())
  const catalog = useModelCatalog()
  const models = catalog.data ?? []
  const [runtime, setRuntime] = useState<RuntimeKind>('theorem')
  const [pickedModel, setPickedModel] = useState<string>()
  const [folder, setFolder] = useState('')
  const [nameDraft, setNameDraft] = useState<string>()
  const [audience, setAudience] = useState<'whole_activity' | 'margin_only'>(
    marginPlacement ? 'margin_only' : 'whole_activity',
  )
  const [invitePeer, setInvitePeer] = useState(false)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const attempt = useRef<Attempt | null>(null)

  const modelRef = pickedModel ?? catalog.list?.defaultRef ?? models[0]?.ref
  const modelName = models.find((m) => m.ref === modelRef)?.name
  const defaultName =
    runtime === 'theorem' ? (modelName ?? 'Model') : runtimeLabel(runtime)
  const displayName = nameDraft ?? defaultName

  const readiness = (choice: AgentRuntimeId) =>
    projectId
      ? runtimeReadiness(agents.data, choice, agents.isError)
      : ({
          state: 'unavailable',
          reason: 'It starts in a project, and this conversation has none',
        } as const)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    // The synchronous guard: state has not re-rendered between two clicks.
    if (submitting.current) return
    const name = displayName.trim()
    if (!name) return setError('Give the participant a name.')
    if (runtime === 'theorem' && !modelRef)
      return setError('Choose a model for the participant.')
    if (runtime !== 'theorem' && readiness(runtime).state !== 'ready')
      return setError(`${runtimeLabel(runtime)} is not available on this host.`)
    submitting.current = true
    setBusy(true)
    setError(undefined)
    const capabilities = invitePeer
      ? ['read_context', 'invite_peer']
      : ['read_context']
    const placementId = marginPlacement?.placementId
    const scopedPlacementId =
      audience === 'margin_only' ? (placementId ?? null) : null
    const fingerprint = JSON.stringify([
      runtime,
      modelRef,
      folder.trim(),
      name,
      audience,
      scopedPlacementId,
      capabilities,
    ])
    if (attempt.current?.fingerprint !== fingerprint) {
      attempt.current = {
        fingerprint,
        inviteKey: crypto.randomUUID(),
        sessionKey: crypto.randomUUID(),
      }
    }
    const current = attempt.current
    try {
      let runtimeSessionId: string | undefined
      if (runtime !== 'theorem') {
        if (!projectId) throw new Error('This conversation has no project.')
        if (!current.sessionId) {
          const session = await startPeerSession({
            agentId: runtime,
            projectId,
            folder,
            idempotencyKey: current.sessionKey,
          })
          current.sessionId = session.sessionId
        }
        runtimeSessionId = current.sessionId
      }
      const model = runtime === 'theorem' ? resolvedModel(modelRef!) : undefined
      const envelope = await inviteParticipant(
        threadId,
        {
          participantId: `${slug(name)}-${current.inviteKey.slice(0, 6)}`,
          displayName: name,
          kind: 'peer_agent',
          // The server names the model and provider of a runtime session itself.
          modelFamily:
            runtime === 'theorem'
              ? (model?.model.split('/')[0] ?? '')
              : runtime,
          modelId: runtime === 'theorem' ? (model?.model ?? '') : runtime,
          provider: runtime === 'theorem' ? (model?.provider ?? '') : 'acp',
          audience:
            audience === 'margin_only' && placementId
              ? { kind: 'margin_only', placementId }
              : { kind: 'whole_activity' },
          requestedCapabilities: capabilities,
          budgetLimitMicros: 0,
        },
        { runtimeSessionId, idempotencyKey: current.inviteKey },
      )
      onInvited(envelope.record)
      onClose()
    } catch (caught) {
      const code = (caught as { body?: { code?: unknown } } | undefined)?.body
        ?.code
      // A session the server no longer accepts is not worth retrying with.
      if (typeof code === 'string' && SESSION_REFUSALS.includes(code))
        attempt.current = null
      setError(describeInviteRefusal(caught))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <form
      data-slot="xanadu-invite-form"
      aria-label="Invite a participant"
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-3 text-sm text-ink"
    >
      <fieldset className="flex flex-col gap-1.5" disabled={busy}>
        <legend className="mb-1 text-ink-muted">Runs on</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="runtime"
            value="theorem"
            checked={runtime === 'theorem'}
            onChange={() => setRuntime('theorem')}
            className="mt-1"
          />
          <span>Theorem model</span>
        </label>
        {(['codex', 'claude'] as const).map((choice) => {
          const ready = readiness(choice)
          return (
            <label key={choice} className="flex items-start gap-2">
              <input
                type="radio"
                name="runtime"
                value={choice}
                checked={runtime === choice}
                disabled={ready.state !== 'ready'}
                onChange={() => setRuntime(choice)}
                className="mt-1"
              />
              <span className="flex min-w-0 flex-col">
                {runtimeLabel(choice)}
                {ready.state === 'unavailable' && (
                  <span className="text-xs text-ink-muted">{ready.reason}</span>
                )}
                {ready.state === 'checking' && (
                  <span className="text-xs text-ink-muted">
                    Checking this host
                  </span>
                )}
              </span>
            </label>
          )
        })}
      </fieldset>

      {runtime === 'theorem' ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-model`} className="text-ink-muted">
            Model
          </label>
          <select
            id={`${id}-model`}
            name="model"
            value={modelRef ?? ''}
            disabled={busy || models.length === 0}
            onChange={(event) => setPickedModel(event.currentTarget.value)}
            className={fieldInput}
          >
            {models.length === 0 && <option value="">No models listed</option>}
            {models.map((model) => (
              <option key={model.ref} value={model.ref}>
                {model.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-folder`} className="text-ink-muted">
            Folder {runtimeLabel(runtime)} works in
          </label>
          <input
            id={`${id}-folder`}
            name="folder"
            value={folder}
            disabled={busy}
            onChange={(event) => setFolder(event.currentTarget.value)}
            placeholder="/absolute/path/on/this/host"
            autoComplete="off"
            spellCheck={false}
            className={fieldInput}
          />
          <p className="text-xs text-ink-muted">
            Leave it empty to use Theorem’s workspace. Only a local host accepts
            a folder. Its session starts here and joins as a peer; this
            conversation’s own runtime does not change.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-name`} className="text-ink-muted">
          Display name
        </label>
        <input
          id={`${id}-name`}
          name="displayName"
          value={displayName}
          disabled={busy}
          onChange={(event) => setNameDraft(event.currentTarget.value)}
          autoComplete="off"
          className={fieldInput}
        />
      </div>

      <fieldset className="flex flex-col gap-1.5" disabled={busy}>
        <legend className="mb-1 text-ink-muted">Can see</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="audience"
            value="whole_activity"
            checked={audience === 'whole_activity'}
            onChange={() => setAudience('whole_activity')}
            className="mt-1"
          />
          <span>The whole conversation</span>
        </label>
        {marginPlacement && (
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="audience"
              value="margin_only"
              checked={audience === 'margin_only'}
              onChange={() => setAudience('margin_only')}
              className="mt-1"
            />
            <span className="min-w-0">
              Only this margin note
              <span className="block truncate text-xs text-ink-muted">
                {marginPlacement.label}
              </span>
            </span>
          </label>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-1.5" disabled={busy}>
        <legend className="mb-1 text-ink-muted">Can do</legend>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            name="read_context"
            checked
            disabled
            readOnly
            className="mt-1"
          />
          <span>{CAPABILITY.read_context}</span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            name="invite_peer"
            checked={invitePeer}
            onChange={(event) => setInvitePeer(event.currentTarget.checked)}
            className="mt-1"
          />
          <span>
            {CAPABILITY.invite_peer}
            <span className="block text-xs text-ink-muted">
              Off unless you turn it on.
            </span>
          </span>
        </label>
      </fieldset>

      {error && (
        <p role="alert" className="text-xs text-error-ink">
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          data-slot="xanadu-invite-submit"
          disabled={busy}
        >
          {busy ? 'Inviting…' : 'Invite'}
        </Button>
      </div>
    </form>
  )
}

export type XanaduInviteDialogProps = Omit<XanaduInviteFormProps, 'onClose'> & {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** The form in a dialog. Closed, it mounts nothing and reads nothing from the host. */
export const XanaduInviteDialog: FC<XanaduInviteDialogProps> = ({
  open,
  onOpenChange,
  ...form
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Invite a participant</DialogTitle>
        <DialogDescription>
          They join this conversation as a peer. The model you are talking to
          does not change.
        </DialogDescription>
      </DialogHeader>
      {open && (
        <XanaduInviteForm {...form} onClose={() => onOpenChange(false)} />
      )}
    </DialogContent>
  </Dialog>
)

export const XanaduInviteButton: FC<{ onClick: () => void }> = ({
  onClick,
}) => (
  <button
    type="button"
    data-slot="xanadu-invite-trigger"
    data-appearance-recipe="ui.label"
    aria-label="Invite a participant"
    onClick={onClick}
    className={cn(quietButton, 'text-xs')}
  >
    Invite
  </button>
)

// ── inspect ─────────────────────────────────────────────────────────────────

function Fact({
  label,
  field,
  children,
}: {
  label: string
  field?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-0.5" data-field={field}>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  )
}

export type XanaduParticipantInspectProps = {
  record: ActivityParticipantRecord
  /** Every lane of the conversation; this participant's are picked out. */
  lanes: readonly ExecutionLaneRecord[]
  onMute?: (membershipId: string) => void
  /** Makes a muted participant active again. */
  onUnmute?: (membershipId: string) => void
  onLeave?: (membershipId: string) => void
  onCancelLane?: (laneId: string) => void
}

/**
 * What a participant is and what it may do, from the roster's own record:
 * its runtime (the exact agent session and folder, or its model), audience,
 * capabilities, budget, state, lanes, and how far peer messages have been
 * delivered to it and acknowledged. Mute, unmute and remove stay reachable here.
 */
export const XanaduParticipantInspect: FC<XanaduParticipantInspectProps> = ({
  record,
  lanes,
  onMute,
  onUnmute,
  onLeave,
  onCancelLane,
}) => {
  const own = useMemo(
    () => lanes.filter((lane) => lane.participantId === record.participantId),
    [lanes, record.participantId],
  )
  const binding = record.runtimeBinding
  return (
    <Popover>
      <PopoverTrigger
        data-slot="xanadu-inspect-trigger"
        aria-label={`Inspect ${record.displayName}`}
        className={quietButton}
      >
        <span aria-hidden="true">ⓘ</span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="start" className="w-80 flex-col p-3">
        <div
          data-slot="xanadu-participant-inspect"
          data-membership-id={record.membershipId}
          className="flex min-w-0 flex-col gap-3 text-sm"
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate font-medium text-ink">
              {record.displayName}
            </span>
            <span className="shrink-0 text-xs text-ink-muted">
              {STATE[record.state]}
            </span>
          </div>
          <dl className="flex flex-col gap-2">
            <Fact label="Kind">{KIND[record.kind]}</Fact>
            {binding ? (
              <>
                <Fact label="Runs on" field="runtime">
                  {binding.agentId}
                  {binding.agentVersion ? ` ${binding.agentVersion}` : ''}
                  {` · ${binding.host === 'local' ? 'this host' : binding.host}`}
                </Fact>
                <Fact label="Session" field="session">
                  <span className="font-mono text-xs">{binding.sessionId}</span>
                </Fact>
                {binding.workspace && (
                  <Fact label="Folder" field="folder">
                    <span className="font-mono text-xs">
                      {binding.workspace}
                    </span>
                  </Fact>
                )}
              </>
            ) : (
              <Fact label="Runs on" field="runtime">
                {record.provider}/{record.modelId}
              </Fact>
            )}
            <Fact label="Can see">{describeAudience(record.audience)}</Fact>
            <Fact label="Can do">
              {record.capabilities.length === 0 ? (
                'Nothing beyond taking part'
              ) : (
                <ul className="flex flex-col">
                  {record.capabilities.map((capability) => (
                    <li key={capability}>
                      {CAPABILITY[capability] ?? capability}
                    </li>
                  ))}
                </ul>
              )}
            </Fact>
            <Fact label="Budget" field="budget">
              {formatBudgetMicros(
                record.budgetSpentMicros,
                record.budgetLimitMicros,
              )}
            </Fact>
            <Fact label="Peer messages delivered" field="delivery-cursor">
              up to #{record.deliveryCursor ?? 0}
            </Fact>
            <Fact label="Peer messages acknowledged" field="ack-seq">
              up to #{record.ackSeq ?? 0}
            </Fact>
          </dl>

          <div className="flex flex-col gap-1">
            <span className="text-xs text-ink-muted">Lanes</span>
            {own.length === 0 ? (
              <span className="text-ink-muted">None yet</span>
            ) : (
              <ul className="flex flex-col gap-1">
                {own.map((lane) => (
                  <li
                    key={lane.laneId}
                    data-slot="xanadu-inspect-lane"
                    data-lane-id={lane.laneId}
                    data-lane-state={lane.state}
                    className="flex items-center justify-between gap-2"
                  >
                    <span>
                      {LANE_STATE[lane.state]}
                      <span className="ms-1.5 font-mono text-xs text-ink-muted">
                        {lane.runId}
                      </span>
                    </span>
                    {lane.state === 'running' && onCancelLane && (
                      <button
                        type="button"
                        aria-label={`Stop ${record.displayName}`}
                        onClick={() => onCancelLane(lane.laneId)}
                        className={quietButton}
                      >
                        Stop
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {(record.state === 'active' || record.state === 'muted') &&
            (onMute || onUnmute || onLeave) && (
            <div className="flex items-center justify-end gap-1">
              {record.state === 'muted' && onUnmute && (
                <button
                  type="button"
                  data-action="unmute"
                  aria-label={`Unmute ${record.displayName}`}
                  onClick={() => onUnmute(record.membershipId)}
                  className={quietButton}
                >
                  Unmute
                </button>
              )}
              {record.state === 'active' && onMute && (
                <button
                  type="button"
                  data-action="mute"
                  aria-label={`Mute ${record.displayName}`}
                  onClick={() => onMute(record.membershipId)}
                  className={quietButton}
                >
                  Mute
                </button>
              )}
              {onLeave && (
                <button
                  type="button"
                  data-action="leave"
                  aria-label={`Remove ${record.displayName}`}
                  onClick={() => onLeave(record.membershipId)}
                  className={quietButton}
                >
                  Remove
                </button>
              )}
            </div>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  )
}

// ── lanes ───────────────────────────────────────────────────────────────────

export type XanaduLaneListProps = {
  lanes: readonly ExecutionLaneRecord[]
  participants: readonly ActivityParticipantRecord[]
  onCancelLane?: (laneId: string) => void
  /** What each lane's run is waiting on you to approve, by run id. */
  approvals?: Readonly<Record<string, readonly TheoremApproval[]>>
  /** Approvals whose decision is currently being sent. */
  pendingApprovalIds?: ReadonlySet<string>
  /** Last error when sending a lane approval decision failed. */
  approvalError?: string | null
  /** Answer one approval of one lane's run: allow once, or deny. */
  onDecideApproval?: (
    lane: ExecutionLaneRecord,
    approval: TheoremApproval,
    allow: boolean,
  ) => void
}

/**
 * The conversation's lanes: who each belongs to, where it stands, and a link
 * to its own run on the run page the rest of the app already uses. A running
 * lane can be stopped.
 */
export const XanaduLaneList: FC<XanaduLaneListProps> = ({
  lanes,
  participants,
  onCancelLane,
  approvals,
  pendingApprovalIds,
  approvalError,
  onDecideApproval,
}) => {
  if (lanes.length === 0) return null
  const running = lanes.some((lane) => lane.state === 'running')
  return (
    <details
      data-slot="xanadu-lane-list"
      open={running || Boolean(approvalError) || undefined}
      className="text-xs text-ink-muted"
    >
      <summary
        data-appearance-recipe="metadata"
        className="inline-flex min-h-6 cursor-pointer items-center rounded px-1 py-0.5 hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        Lanes ({lanes.length})
      </summary>
      <ul aria-label="Participant lanes" className="mt-1 flex flex-col gap-1">
        {lanes.map((lane) => {
          const name =
            participants.find((p) => p.participantId === lane.participantId)
              ?.displayName ?? lane.participantId
          return (
            <li
              key={lane.laneId}
              data-slot="xanadu-lane-row"
              data-lane-id={lane.laneId}
              data-lane-state={lane.state}
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              <span className="font-medium text-ink/85">{name}</span>
              <span>{LANE_STATE[lane.state]}</span>
              <TurnLink runId={lane.runId} />
              {lane.state === 'running' && onCancelLane && (
                <button
                  type="button"
                  data-slot="xanadu-cancel-lane"
                  aria-label={`Stop ${name}`}
                  onClick={() => onCancelLane(lane.laneId)}
                  className={quietButton}
                >
                  Stop
                </button>
              )}
              {lane.state === 'running' &&
                onDecideApproval &&
                (approvals?.[lane.runId] ?? []).map((approval) => {
                  const pending =
                    pendingApprovalIds?.has(approval.approvalId) ?? false
                  return (
                    <span
                      key={approval.approvalId}
                      data-slot="xanadu-lane-approval"
                      data-approval-id={approval.approvalId}
                      data-pending={pending ? 'true' : undefined}
                      role="group"
                      aria-label={`${name} asks to use ${approval.toolName}`}
                      className="inline-flex basis-full flex-wrap items-center gap-2 text-ochre-ink"
                    >
                      <span>
                        {name} asks to use{' '}
                        <code className="font-mono">{approval.toolName}</code>
                      </span>
                      <button
                        type="button"
                        data-decision="allow"
                        disabled={pending}
                        aria-label={`Allow ${approval.toolName} once for ${name}`}
                        onClick={() => onDecideApproval(lane, approval, true)}
                        className={quietButton}
                      >
                        Allow once
                      </button>
                      <button
                        type="button"
                        data-decision="deny"
                        disabled={pending}
                        aria-label={`Deny ${approval.toolName} for ${name}`}
                        onClick={() => onDecideApproval(lane, approval, false)}
                        className={quietButton}
                      >
                        Deny
                      </button>
                    </span>
                  )
                })}
            </li>
          )
        })}
      </ul>
      {approvalError && (
        <p
          role="alert"
          data-slot="xanadu-lane-approval-error"
          className="mt-1 text-xs text-error-ink"
        >
          {approvalError}
        </p>
      )}
    </details>
  )
}
