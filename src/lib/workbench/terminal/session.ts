// SOURCING: hand-roll — the binding state machine (three separate versions, reset, input ledger) is Theorem's own host contract; the SDK's TerminalChannel (0.6.0-alpha.8) tracks epochs and kill, but answers a bare boolean, reports a refused claim to a listener, mints its own input ids and has no `uncertain`, while this workbench needs the panel's `input_id` and claim and four outcomes. Transport is the SDK (host.ts); profiles are terminal-profile.ts.
import { terminalHost } from './host'
import type { InputBody, TerminalDeps, TerminalHost } from './host'
import { readable } from '../environment/redact'
import { openBody } from './terminal-profile'
import type { TheoremTerminalProfile } from './terminal-profile'
import { reason as readableReason } from '../environment/workspace-recovery'
import type { HerdrIdentity } from './protocol'
import { classify, lostWords, readConnectivity } from './wire'
import { parseProgramReport, replaces, UNAVAILABLE } from './program-report'
import type { ProgramReport } from './program-report'
import type {
  AttachReply,
  Connectivity,
  Failure,
  InputKind,
  Outcome,
  ProgramOrigin,
  TerminalLiveEvent,
  WireBinding,
  WriteClaim,
} from './wire'

/** The host remembers the last 256 input ids per binding; so does this module. */
const LEDGER_SIZE = 256

export type TerminalPhase =
  'idle' | 'opening' | 'attached' | 'detached' | 'exited' | 'lost'

/**
 * Everything this session knows. The three versions are three fields and are never compared with
 * one another: `streamEpoch` (the host's live stream), `bindingEpoch` (one byte log and screen) and
 * `program` (which process incarnation). Every view of a terminal may type, paste and resize.
 */
export interface TerminalState {
  profile: TheoremTerminalProfile | undefined
  terminalId: string | undefined
  phase: TerminalPhase
  /** The browser's link to the host's live stream, not the program's liveness. */
  connection: 'connected' | 'reconnecting'
  cols: number | undefined
  rows: number | undefined
  /** Absolute offset of the next byte this session has not applied, within the current binding epoch. */
  offset: number
  streamEpoch: string | undefined
  bindingEpoch: number | undefined
  program: number | undefined
  origin: ProgramOrigin | undefined
  /** What the host reported (`host` or `herdr-core`); absent when it did not. */
  processOwnedBy: string | undefined
  /**
   * What the program says about itself (R32). Plain data about the program's own word: it is never read by the
   * lifecycle, the attachment or the input check, and it is never a command, approval or task.
   */
  programReport: ProgramReport
  /**
   * Whether the host can reach the terminal's core. `lost` means the process outcome is unknown, not that it
   * exited, and it is not `phase: 'lost'` (a program that cannot be resumed): it clears when the host says
   * `running`.
   */
  connectivity: Connectivity
  /** The host's name for this view's attachment: what every write claims and a detach closes. */
  attachment: string | undefined
  exit:
    | {
        reason: string
        code: number | null | undefined
        signal: number | null | undefined
      }
    | undefined
}

export type TerminalEvent =
  | {
      type: 'opened'
      terminalId: string
      origin: ProgramOrigin
      bindingEpoch: number | undefined
      program: number | undefined
    }
  | {
      type: 'adopted'
      terminalId: string
      bindingEpoch: number | undefined
      program: number | undefined
    }
  | {
      type: 'output'
      offset: number
      bytes: Uint8Array
      epoch: number | undefined
    }
  /** Discard the screen and replay `formatted`; it already includes everything up to the next `output`. */
  | { type: 'reset'; formatted: string; epoch: number | undefined }
  | { type: 'resized'; cols: number; rows: number }
  | {
      type: 'exited'
      reason: string
      code: number | null | undefined
      signal: number | null | undefined
    }
  /** The program or its session is gone and cannot be resumed. A new program is a new `open`. `reason` is the host's own word when it gave one beyond `lost` (`scope_removed`). */
  | {
      type: 'lost'
      cause: 'program_lost' | 'session_gone' | 'stream_closed'
      reason?: string
    }
  /** The host can no longer reach (or can again reach) the terminal's core. Loss is not exit; `words` is what a person reads. */
  | {
      type: 'connectivity'
      terminalId: string
      bindingEpoch: number | undefined
      connectivity: Connectivity
      words: string | undefined
    }
  | { type: 'reconnected' }
  /** The program's report for this binding changed. Informational only. */
  | {
      type: 'report'
      terminalId: string
      bindingEpoch: number | undefined
      report: ProgramReport
    }

export interface OpenOptions {
  profile: TheoremTerminalProfile | undefined
  cols: number
  rows: number
  name?: string
  /** The caller's own attachment name for the attach that follows the launch, sent to the host unchanged. */
  attachment?: string
  /**
   * One value per launch intent, reused on a retry of the same intent. It is sent as the launch's
   * `operation_id` (the host returns the first reply for a repeat and never launches twice) and as
   * the gateway's idempotency key. Minted once here when the caller names none; nonempty, at most 256 bytes.
   */
  idempotencyKey?: string
}

export interface Bound {
  terminalId: string
  bindingEpoch: number | undefined
  program: number | undefined
}

const decode = (base64: string) =>
  Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

/** The bytes of a frame the host sent as base64, or undefined when it is not base64: never a guess at another encoding. */
function frameBytes(data: unknown): Uint8Array | undefined {
  if (typeof data !== 'string') return undefined
  try {
    return decode(data)
  } catch {
    return undefined
  }
}

const quoted = (value: unknown) => readable(String(value))

/**
 * Why a host answer is not from the backend that was asked for, or undefined when it is (or names
 * no backend at all; capabilities, read before a Herdr launch, are the positive evidence).
 */
function backendMismatch(
  wanted: 'native' | 'herdr',
  reply: {
    backend?: unknown
    binding?: { backend?: unknown } | undefined
    process_owned_by?: unknown
  },
): string | undefined {
  const owner = wanted === 'herdr' ? 'herdr-core' : 'host'
  const told = [
    ['backend', reply.backend, wanted],
    ['binding.backend', reply.binding?.backend, wanted],
    ['process_owned_by', reply.process_owned_by, owner],
  ] as const
  const wrong = told.find(
    ([, value, expected]) => value !== undefined && value !== expected,
  )
  return wrong
    ? `${wrong[0]} is "${quoted(wrong[1])}", not "${wrong[2]}"`
    : undefined
}

/** Why an attach answer cannot be read as the host's JSON reply, or undefined when it can. */
function attachProblem(reply: unknown): string | undefined {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) {
    return 'it is not a JSON object'
  }
  const { offset_start, offset_end, data, epoch } = reply as Record<
    string,
    unknown
  >
  if (!Number.isFinite(offset_start) || !Number.isFinite(offset_end)) {
    return 'it carries no byte offsets'
  }
  if (data !== undefined && frameBytes(data) === undefined) {
    return 'its data is not base64'
  }
  if (epoch !== undefined && typeof epoch !== 'number') {
    return 'its epoch is not a number'
  }
  return undefined
}

function programOf(binding: Pick<WireBinding, 'program'> | undefined): {
  program?: number
  origin?: ProgramOrigin
} {
  const raw = binding?.program
  if (typeof raw === 'number') {
    return { program: raw }
  }
  return raw
    ? { program: raw.generation, ...(raw.origin ? { origin: raw.origin } : {}) }
    : {}
}

/** A claim a caller drew its write against: the attachment and binding epoch it believes current. */
interface SuppliedClaim {
  attachment: string
  epoch: number
}

interface Sent {
  /** Text or exact bytes, as the first send chose; a resend uses the same one. */
  body: InputBody
  kind: InputKind
  claim: WriteClaim
  /** No reply was seen (or the host said it cannot tell), so the host may or may not have written it. */
  uncertain: boolean
  /** The binding epoch it was sent in; a repeat in another epoch is never sent. */
  epoch: number | undefined
  /** Set when the host itself reported the outcome unknown: the input is never sent again. */
  blocked?: string
  /**
   * What the id was first used for (kind and bytes), compared synchronously so an input takes no extra
   * turn before it joins the typed order; a repeat naming other input is refused. The ledger already holds
   * the bytes in `body` for a resend, so this keeps nothing new.
   */
  fingerprint: string
  /** The claim the caller supplied with the first use, as JSON, or none. */
  suppliedClaim: string | undefined
  /** The destination the caller chose, checked again at the moment of writing. */
  target?: InputTarget
}

/**
 * Where an input was meant to go, as the caller chose it (a dictation target, a focused pane): the
 * terminal and, when known, the binding epoch. It is compared with what is bound when the bytes are
 * written, not only when they were asked for, because an input waits behind the one before it.
 */
export interface InputTarget {
  terminalId: string
  bindingEpoch?: number
}

/** One terminal binding: its open, attach, input and end, as the host's contract defines them. */
export class TerminalSession {
  private current: TerminalState = {
    profile: undefined,
    terminalId: undefined,
    phase: 'idle',
    connection: 'connected',
    cols: undefined,
    rows: undefined,
    offset: 0,
    streamEpoch: undefined,
    bindingEpoch: undefined,
    program: undefined,
    origin: undefined,
    processOwnedBy: undefined,
    programReport: UNAVAILABLE,
    connectivity: { state: 'running' },
    attachment: undefined,
    exit: undefined,
  }
  private readonly listeners = new Set<(event: TerminalEvent) => void>()
  private readonly stops: (() => void)[] = []
  private readonly ledger = new Map<string, Sent>()
  /** The launch ids this session has sent, each with the body it asked for. */
  private readonly launches = new Map<string, string>()
  /** The last serialized input sent: the next serialized write waits for its answer, so keys reach the host in typed order. */
  private inputTail: Promise<unknown> = Promise.resolve()
  /** Active pipelined WebSocket writes; serialized/HTTP fallbacks wait behind them to preserve FIFO order. */
  private streamTail: Promise<unknown> = Promise.resolve()
  /** Number of currently unacknowledged pipelined WebSocket input writes. */
  private streamInFlight = 0
  /** Whether a serialized input request is currently queued/in flight. */
  private inputInFlight = false
  /** Coalesced human UTF-8 text waiting behind an in-flight input request, flushed as one HTTP call. */
  private pendingBatch:
    | {
        inputId: string
        bytes: string
        claimKey: string
        claim: WriteClaim
        targetKey: string
        target: InputTarget | undefined
        entries: Array<{ inputId: string; sent: Sent }>
        promise: Promise<
          Outcome<{ inputId: string; duplicate: boolean; discarded: boolean }>
        >
      }
    | undefined
  /** Names this session sent that the host replaced with one it minted, with the binding epoch they were replaced in. */
  private readonly superseded = new Map<string, number | undefined>()
  /** The attachments of this page that hold the terminal, one for each pane that shows it. */
  private readonly holders = new Set<string>()
  private catchingUp: Promise<Outcome<Bound>> | undefined
  private catchUpAgain = false
  /** How often the host has announced a size, so an answer it overtook does not undo it. */
  private resizes = 0
  private linkWasDown = false

  constructor(private readonly host: TerminalHost) {}

  static from(deps: TerminalDeps): TerminalSession {
    return new TerminalSession(terminalHost(deps))
  }

  get state(): Readonly<TerminalState> {
    return this.current
  }

  subscribe(listener: (event: TerminalEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Start a new program and attach to it. A launch with no reply is `uncertain` and is never
   * repeated here: the host has no lookup, so the caller decides, and an adoption announcement
   * may show the program that did start.
   */
  async open(options: OpenOptions): Promise<Outcome<Bound>> {
    this.current.profile = options.profile
    this.current.phase = 'opening'
    const wanted = options.profile?.backend ?? 'native'
    if (wanted === 'herdr') {
      // A Herdr terminal is started only on a host that reports the core this client is pinned to;
      // otherwise nothing is sent, and no native shell stands in for it.
      const core = await this.host.herdr().catch((error): HerdrIdentity => ({
        supported: false,
        reason: `The host's Herdr identity could not be read: ${readableReason(error)}`,
      }))
      if (!core.supported) {
        this.current.phase = 'idle'
        return this.answer({
          outcome: 'refused',
          code: 'terminal_protocol_unsupported',
          reason: core.reason,
        })
      }
    }
    // One id per launch intent: a retry of the same intent names the same one, so the host never launches twice.
    const operationId = options.idempotencyKey ?? crypto.randomUUID()
    if (
      operationId === '' ||
      new TextEncoder().encode(operationId).length > 256
    ) {
      this.current.phase = 'idle'
      return this.answer({
        outcome: 'refused',
        code: 'terminal_argument_refused',
        field: 'operation_id',
        reason:
          'The launch id must be nonempty and at most 256 bytes; nothing was sent',
      })
    }
    const body = {
      ...openBody(options.profile, options.cols, options.rows),
      ...(options.name ? { name: options.name } : {}),
      operation_id: operationId,
    }
    // A launch id names one launch: the same id for another program is refused, and the first is left as it was.
    // The body's own text is the fingerprint, compared synchronously so the launch takes no extra turn before it is sent.
    const launch = JSON.stringify(body)
    const earlier = this.launches.get(operationId)
    if (earlier !== undefined && earlier !== launch) {
      this.current.phase = 'idle'
      return this.answer({
        outcome: 'refused',
        code: 'idempotency_key_reused',
        reason: `The launch id ${JSON.stringify(operationId)} was already used for a different launch; nothing was sent and the original is unchanged`,
      })
    }
    if (earlier === undefined) {
      this.launches.set(operationId, launch)
      const oldest = this.launches.keys().next().value
      if (this.launches.size > LEDGER_SIZE && oldest !== undefined)
        this.launches.delete(oldest)
    }
    let reply
    try {
      reply = await this.host.open(body, operationId)
    } catch (error) {
      this.current.phase = 'idle'
      return this.answer(classify(error))
    }
    const mismatch = backendMismatch(wanted, reply)
    if (mismatch) {
      this.current.phase = 'idle'
      // The host has started something, but not what was asked for: it is not bound, attached or typed to.
      return this.answer({
        outcome: 'refused',
        code: 'terminal_reply_mismatch',
        reason: `A ${wanted} terminal was asked for and the host answered as another backend (${mismatch}); terminal ${quoted(reply.session)} is not attached and nothing is sent to it`,
      })
    }
    const { program } = programOf(reply.binding)
    Object.assign(this.current, {
      terminalId: reply.session,
      cols: reply.cols ?? options.cols,
      rows: reply.rows ?? options.rows,
      bindingEpoch: reply.binding?.epoch,
      program,
      origin: 'launched',
      processOwnedBy: reply.process_owned_by,
      programReport: parseProgramReport(reply.program_report),
      connectivity: { state: 'running' },
      offset: 0,
    })
    if (options.attachment) {
      this.current.attachment = options.attachment
      this.holders.add(options.attachment)
    }
    this.listen()
    this.emit({
      type: 'opened',
      terminalId: reply.session,
      origin: 'launched',
      bindingEpoch: this.current.bindingEpoch,
      program,
    })
    // The program is running now; if this attach fails the caller still holds its id and can attach again.
    this.catchingUp = undefined
    return this.catchUp(0)
  }

  /**
   * Reach a program that already exists, for example after a reload. `attachment` is the caller's
   * own, sent to the host unchanged; the session mints none.
   */
  async attach(options: {
    terminalId: string
    fromOffset: number
    attachment?: string
  }): Promise<Outcome<Bound>> {
    this.stopListening()
    this.superseded.clear()
    const { terminalId, phase } = this.current
    if (
      terminalId !== options.terminalId ||
      (phase !== 'attached' && phase !== 'opening')
    ) {
      this.holders.clear()
    }
    // A view that asks for the screen again is attached all the while: what is typed meanwhile still goes.
    const again =
      terminalId === options.terminalId &&
      phase === 'attached' &&
      (!options.attachment || this.holders.has(options.attachment))
    Object.assign(this.current, {
      terminalId: options.terminalId,
      offset: options.fromOffset,
      phase: again ? 'attached' : 'opening',
      exit: undefined,
      connectivity: { state: 'running' },
    })
    if (options.attachment) {
      this.current.attachment = options.attachment
      this.holders.add(options.attachment)
    }
    this.listen()
    this.catchingUp = undefined
    return this.catchUp(options.fromOffset)
  }

  /**
   * Type. Any view may. The caller mints `inputId` (the terminal panel does, once per logical input) and may
   * name the `claim` it believes current; neither is rewritten. The id is fresh only when the caller
   * names none. A repeat of an id whose acknowledgement was lost resends the original body, claim
   * included, so the host writes it once; a repeat of an id already answered sends nothing. An input
   * whose outcome is unknown is sent again only by that explicit repeat, and only when the repeat is still
   * the same input: the same binding epoch, an attachment name the host has not replaced, a reachable
   * core and an outcome the host did not itself call uncertain. Otherwise nothing is sent and it stays
   * `uncertain`; this module never repeats an input on its own.
   */
  async input(
    bytes: string,
    kind: InputKind = 'human',
    options: {
      inputId?: string
      claim?: SuppliedClaim
      target?: InputTarget
    } = {},
  ): Promise<
    Outcome<{ inputId: string; duplicate: boolean; discarded: boolean }>
  > {
    return this.enter(options, kind, `t\0${bytes}`, async () => ({ bytes }))
  }

  /**
   * Type exact bytes (base64), which need not be UTF-8: sent as `bytes_base64` on the host's bytes
   * input, with the same id, claim and ledger as text. A host that does not list
   * `terminal.input.bytes` reads text only, so bytes that are valid UTF-8 go as that text and any
   * others are refused `missing_capability` rather than corrupted.
   */
  async inputBytes(
    base64: string,
    kind: InputKind = 'human',
    options: {
      inputId?: string
      claim?: SuppliedClaim
      target?: InputTarget
    } = {},
  ): Promise<
    Outcome<{ inputId: string; duplicate: boolean; discarded: boolean }>
  > {
    return this.enter(options, kind, `b\0${base64}`, async () => {
      if (await this.host.canInputBytes()) return { bytes_base64: base64 }
      try {
        return {
          bytes: new TextDecoder('utf-8', { fatal: true }).decode(
            decode(base64),
          ),
        }
      } catch {
        return {
          outcome: 'refused',
          code: 'missing_capability',
          reason:
            'the host does not advertise terminal.input.bytes, so it cannot take bytes that are not UTF-8 text',
        } as const
      }
    })
  }

  private async enter(
    options: {
      inputId?: string
      claim?: SuppliedClaim
      target?: InputTarget
    },
    kind: InputKind,
    what: string,
    body: () => Promise<InputBody | Failure>,
  ): Promise<
    Outcome<{ inputId: string; duplicate: boolean; discarded: boolean }>
  > {
    const inputId = options.inputId ?? crypto.randomUUID()
    const moved = this.moved(options.target)
    if (moved) return moved
    const known = this.ledger.get(inputId)
    const fingerprint = JSON.stringify([kind, what])
    const suppliedClaim = options.claim
      ? JSON.stringify(options.claim)
      : undefined
    if (known) {
      // The same id for other input is not a retry: refused here, and the first input is left as it was.
      // A repeat that names no claim is the same input: it resends the claim the first use carried.
      if (
        known.fingerprint !== fingerprint ||
        (suppliedClaim !== undefined && suppliedClaim !== known.suppliedClaim)
      ) {
        return this.answer<never>({
          outcome: 'refused',
          code: 'idempotency_key_reused',
          reason: `The input id ${JSON.stringify(inputId)} was already used for different input; nothing was sent and the original is unchanged`,
        })
      }
      if (!known.uncertain) {
        return this.answer<never>({
          outcome: 'uncertain',
          reason: 'the input was already answered; not resent',
        })
      }
      const stale = this.notResendable(known)
      if (stale) {
        return this.answer<never>({ outcome: 'uncertain', reason: stale })
      }
      return this.send(inputId, known)
    }
    const unfit = this.unfit()
    if (unfit) {
      return unfit
    }
    const chosen = await body()
    if ('outcome' in chosen) {
      return this.answer(chosen)
    }
    const claim = this.claim(options.claim)
    if ('outcome' in claim) return claim
    return this.send(
      inputId,
      {
        body: chosen,
        kind,
        claim,
        uncertain: false,
        epoch: this.current.bindingEpoch,
        fingerprint,
        suppliedClaim,
        ...(options.target ? { target: options.target } : {}),
      },
      true,
    )
  }

  async resize(
    cols: number,
    rows: number,
    options: { claim?: SuppliedClaim } = {},
  ): Promise<Outcome<{ cols: number; rows: number }>> {
    const unfit = this.unfit()
    if (unfit) {
      return unfit
    }
    const claim = this.claim(options.claim)
    if ('outcome' in claim) return claim
    return this.write(async (id) => {
      const ask = async () =>
        (await this.host.resize({ session: id, cols, rows, ...claim })) as
          | { applied?: boolean; pty_cols?: number; pty_rows?: number }
          | undefined
      const typed =
        this.inputInFlight || this.streamInFlight > 0
          ? Promise.allSettled([this.inputTail, this.streamTail])
          : undefined
      let reply = await ask()
      // Typing makes this view the one whose size counts; the size may have overtaken what was typed.
      if (reply?.applied === false && typed) {
        await typed
        reply = await ask()
      }
      // Another view holds the size: the program keeps that one, and so does what is drawn of it.
      const held = reply?.applied === false ? reply : undefined
      const now = {
        cols: held?.pty_cols ?? cols,
        rows: held?.pty_rows ?? rows,
      }
      if (held) this.sized(now)
      Object.assign(this.current, now)
      return now
    })
  }

  async paste(text: string): Promise<Outcome<{ accepted: boolean }>> {
    const unfit = this.unfit()
    if (unfit) {
      return unfit
    }
    const claim = this.claim()
    if ('outcome' in claim) return claim
    return this.write(async (id) => {
      const reply = (await this.host.paste({
        session: id,
        text,
        ...claim,
      })) as { accepted?: boolean } | undefined
      return { accepted: reply?.accepted !== false }
    })
  }

  /**
   * Close the view `claim` names, or the one this session attached last. The program keeps running for
   * its other attachments and for a later attach. While another pane of this page still holds the
   * terminal (`held`), the binding stays up for it: a pane put in another's place attaches before the
   * old one lets go.
   */
  async detach(
    claim?: SuppliedClaim,
  ): Promise<Outcome<{ detached: true; held: boolean }>> {
    const { current, holders } = this
    const name =
      claim?.attachment && !this.superseded.has(claim.attachment)
        ? claim.attachment
        : current.attachment
    if (name) holders.delete(name)
    if (holders.size === 0) this.stopListening()
    else if (name === current.attachment)
      current.attachment = [...holders].at(-1)
    const result = await this.write(async (id) => {
      await this.host.close({
        session: id,
        ...(name ? { attachment: name } : {}),
      })
      return { detached: true as const, held: holders.size > 0 }
    })
    // Read again: another pane may have attached while the host answered.
    if (
      holders.size === 0 &&
      (current.phase === 'attached' || current.phase === 'opening')
    ) {
      current.phase = 'detached'
    }
    return result
  }

  /** End the program. Refused unless the host advertises `terminal.kill`; never what closing a view does. */
  async kill(): Promise<
    Outcome<{ processKilled: boolean; sessionLive: boolean }>
  > {
    if (!this.current.terminalId) {
      return this.answer({ outcome: 'failed', reason: 'no terminal is bound' })
    }
    let advertised = false
    try {
      advertised = await this.host.canKill()
    } catch (error) {
      return this.answer(classify(error))
    }
    if (!advertised) {
      return this.answer({
        outcome: 'refused',
        code: 'kill_unavailable',
        reason: 'the host does not advertise terminal.kill',
      })
    }
    return this.write(async (id) => {
      const reply = await this.host.kill(id)
      return {
        processKilled: reply.process_killed !== false,
        sessionLive: reply.session_live === true,
      }
    })
  }

  // ---- internals ----

  private answer<T>(failure: Failure): Outcome<T> {
    return {
      terminalId: this.current.terminalId,
      bindingEpoch: this.current.bindingEpoch,
      ...failure,
    }
  }

  private accepted<T>(value: T): Outcome<T> {
    return {
      terminalId: this.current.terminalId,
      bindingEpoch: this.current.bindingEpoch,
      outcome: 'accepted',
      value,
    }
  }

  /**
   * The claim a write presents. The host's own name for this attachment (the one its attach reply
   * returned) is what goes out. A caller's claim that names a name this session sent and the host
   * replaced is translated only when the replacement, the claim and the binding are the same epoch;
   * across epochs it is refused here and never guessed. Any other name is the caller's own.
   */
  private claim(supplied?: SuppliedClaim): WriteClaim | Outcome<never> {
    const { attachment, bindingEpoch } = this.current
    if (!supplied) {
      return { attachment, epoch: bindingEpoch }
    }
    const name = supplied.attachment
    if (!this.superseded.has(name) || name === attachment) {
      return { attachment: name, epoch: supplied.epoch }
    }
    const replacedIn = this.superseded.get(name)
    if (
      attachment &&
      replacedIn !== undefined &&
      replacedIn === supplied.epoch &&
      supplied.epoch === bindingEpoch
    ) {
      return { attachment, epoch: supplied.epoch }
    }
    return this.answer({
      outcome: 'refused',
      code: 'terminal_attachment_superseded',
      reason: `The write named attachment "${name}" at binding epoch ${supplied.epoch}; the host replaced it with "${attachment ?? 'none'}" (replaced in epoch ${replacedIn ?? 'unknown'}, binding is now epoch ${bindingEpoch ?? 'unknown'}), so nothing was sent`,
    })
  }

  /** A failure when there is no live program to write to, or the refusal when its core cannot be reached. */
  private unfit(): Outcome<never> | undefined {
    const { phase } = this.current
    if (phase !== 'attached') {
      return this.answer({
        outcome: 'failed',
        reason: `the terminal is ${phase}`,
      })
    }
    const { connectivity } = this.current
    if (connectivity.state === 'lost') {
      return this.answer({
        outcome: 'refused',
        code: 'terminal_core_lost',
        reason: `${lostWords(connectivity.reason, connectivity.nextStep)} Nothing was sent.`,
      })
    }
    return undefined
  }

  /** Run a host call for the bound terminal and file its error as an outcome. */
  private async write<T>(
    call: (terminalId: string) => Promise<T>,
  ): Promise<Outcome<T>> {
    const id = this.current.terminalId
    if (!id) {
      return this.answer({ outcome: 'failed', reason: 'no terminal is bound' })
    }
    try {
      return this.accepted(await call(id))
    } catch (error) {
      const failure = classify(error)
      if (
        failure.outcome === 'refused' &&
        failure.code === 'terminal_session_not_found'
      ) {
        this.lose('session_gone')
      }
      return this.answer(failure)
    }
  }

  /** The refusal when the chosen destination is no longer the bound one; nothing is sent. */
  private moved(target: InputTarget | undefined): Outcome<never> | undefined {
    if (!target) return undefined
    const { terminalId, bindingEpoch } = this.current
    if (
      target.terminalId === terminalId &&
      (target.bindingEpoch === undefined ||
        target.bindingEpoch === bindingEpoch)
    )
      return undefined
    return this.answer({
      outcome: 'refused',
      code: 'terminal_target_changed',
      reason: `The input was meant for terminal ${quoted(target.terminalId)}${target.bindingEpoch === undefined ? '' : ` at binding epoch ${target.bindingEpoch}`}, but ${terminalId ? `terminal ${quoted(terminalId)} at epoch ${bindingEpoch ?? 'unknown'}` : 'no terminal'} is bound now; nothing was sent`,
    })
  }

  private async send(
    inputId: string,
    sent: Sent,
    allowCoalesce = false,
  ): Promise<
    Outcome<{ inputId: string; duplicate: boolean; discarded: boolean }>
  > {
    this.ledger.set(inputId, sent)
    const oldest = this.ledger.keys().next().value
    if (this.ledger.size > LEDGER_SIZE && oldest !== undefined) {
      this.ledger.delete(oldest)
    }
    sent.uncertain = true

    // Fast-path: when a persistent WebSocket terminal stream is open and within its
    // bounded in-flight window (and no serialized HTTP request or coalesced batch is
    // already ahead of us), pipeline interactive human keystrokes immediately onto
    // the wire in strict FIFO order without waiting for one HTTP RTT per keystroke.
    if (
      allowCoalesce &&
      sent.kind === 'human' &&
      !this.inputInFlight &&
      !this.pendingBatch &&
      this.host.stream?.canPipeline()
    ) {
      const moved = this.moved(sent.target)
      if (moved) {
        this.ledger.delete(inputId)
        return moved
      }
      const receipt = { uncertain: false }
      this.streamInFlight += 1
      const pipelined = (async () => {
        try {
          return await this.write(async (id) => {
            const reply = await this.host.input({
              session: id,
              ...sent.body,
              input_id: inputId,
              kind: sent.kind,
              ...sent.claim,
            })
            receipt.uncertain =
              reply.uncertain === true ||
              reply.code === 'terminal_input_uncertain'
            return {
              inputId,
              duplicate: reply.duplicate === true,
              discarded: reply.discarded === true,
            }
          })
        } finally {
          this.streamInFlight = Math.max(0, this.streamInFlight - 1)
        }
      })()
      this.streamTail = Promise.allSettled([this.streamTail, pipelined]).then(
        () => undefined,
      )
      const result = await pipelined
      if (receipt.uncertain && result.outcome === 'accepted') {
        sent.blocked =
          'The host cannot say whether these keystrokes reached the program (terminal_input_uncertain). They were not sent again; look at the screen and type them again only if they are missing'
        sent.body = { bytes: '' }
        return this.answer<never>({
          outcome: 'uncertain',
          reason: sent.blocked,
        })
      }
      if (result.outcome !== 'uncertain') {
        sent.uncertain = false
        sent.body = { bytes: '' }
      }
      return result
    }

    // While an input request is already in flight (either HTTP fallback or a full
    // WebSocket pipeline window applying backpressure), coalesce consecutive human
    // UTF-8 keystrokes targeting the same terminal/epoch/claim into one follow-up
    // write instead of queueing N sequential round-trips.
    const canCoalesce =
      allowCoalesce &&
      (this.inputInFlight || this.streamInFlight > 0) &&
      sent.kind === 'human' &&
      'bytes' in sent.body
    if (canCoalesce && 'bytes' in sent.body) {
      const claimKey = JSON.stringify(sent.claim)
      const targetKey = JSON.stringify(sent.target ?? null)
      if (
        this.pendingBatch &&
        this.pendingBatch.claimKey === claimKey &&
        this.pendingBatch.targetKey === targetKey
      ) {
        this.pendingBatch.bytes += sent.body.bytes
        this.pendingBatch.entries.push({ inputId, sent })
        const result = await this.pendingBatch.promise
        return result.outcome === 'accepted'
          ? { ...result, value: { ...result.value, inputId } }
          : result
      }
      const batch: NonNullable<TerminalSession['pendingBatch']> = {
        inputId,
        bytes: sent.body.bytes,
        claimKey,
        claim: sent.claim,
        targetKey,
        target: sent.target,
        entries: [{ inputId, sent }],
        promise: Promise.resolve() as never,
      }
      const runBatch = Promise.allSettled([
        this.inputTail,
        this.streamTail,
      ]).then(async () => {
        if (this.pendingBatch === batch) this.pendingBatch = undefined
        const moved = this.moved(batch.target)
        if (moved) {
          for (const entry of batch.entries) this.ledger.delete(entry.inputId)
          return moved
        }
        const receipt = { uncertain: false }
        this.inputInFlight = true
        try {
          const result = await this.write(async (id) => {
            const reply = await this.host.input({
              session: id,
              bytes: batch.bytes,
              input_id: batch.inputId,
              kind: 'human',
              ...batch.claim,
            })
            receipt.uncertain =
              reply.uncertain === true ||
              reply.code === 'terminal_input_uncertain'
            return {
              inputId: batch.inputId,
              duplicate: reply.duplicate === true,
              discarded: reply.discarded === true,
            }
          })
          if (receipt.uncertain && result.outcome === 'accepted') {
            const blocked =
              'The host cannot say whether these keystrokes reached the program (terminal_input_uncertain). They were not sent again; look at the screen and type them again only if they are missing'
            for (const entry of batch.entries) {
              entry.sent.blocked = blocked
              entry.sent.body = { bytes: '' }
            }
            return this.answer<never>({
              outcome: 'uncertain',
              reason: blocked,
            })
          }
          if (result.outcome !== 'uncertain') {
            for (const entry of batch.entries) {
              entry.sent.uncertain = false
              entry.sent.body = { bytes: '' }
            }
          }
          return result
        } finally {
          if (!this.pendingBatch) this.inputInFlight = false
        }
      })
      batch.promise = runBatch
      this.pendingBatch = batch
      this.inputTail = runBatch.catch(() => undefined)
      return runBatch
    }

    // Non-coalesced input (first idle HTTP keystroke, retry, non-human, or raw bytes):
    // breaks any open batch boundary and waits for prior pipelined/HTTP writes so strict FIFO order is preserved.
    this.pendingBatch = undefined
    this.inputInFlight = true
    const receipt = { uncertain: false }
    const turn = Promise.allSettled([this.inputTail, this.streamTail]).then(
      async () => {
        // Its turn has come: the destination is checked again, after any wait behind earlier input.
        const moved = this.moved(sent.target)
        if (moved) {
          if (!this.pendingBatch) this.inputInFlight = false
          return moved
        }
        try {
          return await this.write(async (id) => {
            const reply = await this.host.input({
              session: id,
              ...sent.body,
              input_id: inputId,
              kind: sent.kind,
              ...sent.claim,
            })
            // The receipt itself can say the bytes may or may not have been delivered.
            receipt.uncertain =
              reply.uncertain === true ||
              reply.code === 'terminal_input_uncertain'
            return {
              inputId,
              duplicate: reply.duplicate === true,
              discarded: reply.discarded === true,
            }
          })
        } finally {
          if (!this.pendingBatch) this.inputInFlight = false
        }
      },
    )
    this.inputTail = turn.catch(() => undefined)
    const result = await turn
    if (
      result.outcome === 'refused' &&
      result.code === 'terminal_target_changed'
    ) {
      // Never written: the id is free for the input's real destination.
      this.ledger.delete(inputId)
      return result
    }
    if (receipt.uncertain && result.outcome === 'accepted') {
      sent.blocked =
        'The host cannot say whether these keystrokes reached the program (terminal_input_uncertain). They were not sent again; look at the screen and type them again only if they are missing'
      sent.body = { bytes: '' }
      return this.answer<never>({
        outcome: 'uncertain',
        reason: sent.blocked,
      })
    }
    // Only a call with no reply may still have been written; every other answer settles it.
    if (result.outcome !== 'uncertain') {
      sent.uncertain = false
      sent.body = { bytes: '' }
    }
    return result
  }

  private emit(event: TerminalEvent): void {
    for (const listener of this.listeners) {
      listener(event)
    }
  }

  private lose(
    cause: 'program_lost' | 'session_gone' | 'stream_closed',
    reason?: string,
  ): void {
    if (this.current.phase === 'lost') {
      return
    }
    this.current.phase = 'lost'
    this.current.attachment = undefined
    this.emit({ type: 'lost', cause, ...(reason ? { reason } : {}) })
  }

  /** Sets what the host says about reaching the core, and says so when it changed. Never touches the phase, the attachment or the report. */
  private connect(next: Connectivity): void {
    const state = this.current
    if (JSON.stringify(next) === JSON.stringify(state.connectivity)) return
    state.connectivity = next
    if (state.terminalId)
      this.emit({
        type: 'connectivity',
        terminalId: state.terminalId,
        bindingEpoch: state.bindingEpoch,
        connectivity: next,
        words:
          next.state === 'lost'
            ? lostWords(next.reason, next.nextStep)
            : undefined,
      })
  }

  /** Why an input whose outcome is unknown must not be sent again now, or undefined when the same input may be repeated. */
  private notResendable(sent: Sent): string | undefined {
    const { attachment, bindingEpoch, connectivity } = this.current
    if (sent.blocked) return sent.blocked
    if (sent.epoch !== bindingEpoch) {
      return `The terminal was rebound (binding epoch ${sent.epoch ?? 'unknown'} to ${bindingEpoch ?? 'unknown'}) after this input was sent, so whether it arrived is unknown; it was not sent again`
    }
    const named = sent.claim.attachment
    if (
      named !== undefined &&
      named !== attachment &&
      this.superseded.has(named)
    ) {
      return `The host replaced the attachment name "${named}" this input was sent under, so a repeat would not be the same input; it was not sent again`
    }
    if (connectivity.state === 'lost') {
      return `${lostWords(connectivity.reason, connectivity.nextStep)} Whether this input arrived is unknown; it was not sent again`
    }
    return undefined
  }

  /** Read what this session has not applied. Catch-ups share one request; open and attach start a fresh one. */
  private catchUp(from?: number): Promise<Outcome<Bound>> {
    if (this.catchingUp) {
      if (from === 0) this.catchUpAgain = true
      return this.catchingUp
    }
    const start = from ?? this.current.offset
    const terminalId = this.current.terminalId
    const request = (async (): Promise<Outcome<Bound>> => {
      let result = await this.readFrom(start)
      while (
        this.catchUpAgain &&
        this.current.terminalId === terminalId &&
        this.current.phase !== 'detached'
      ) {
        this.catchUpAgain = false
        result = await this.readFrom(0)
      }
      return result
    })().finally(() => {
      if (this.catchingUp === request) this.catchingUp = undefined
    })
    this.catchingUp = request
    return request
  }

  private async readFrom(from: number): Promise<Outcome<Bound>> {
    const id = this.current.terminalId
    const requestedEpoch = this.current.bindingEpoch
    const { resizes } = this
    if (!id) {
      return this.answer({ outcome: 'failed', reason: 'no terminal is bound' })
    }
    let reply: AttachReply
    try {
      const { attachment } = this.current
      reply = await this.host.attach({
        session: id,
        from_offset: from,
        ...(attachment ? { attachment } : {}),
      })
    } catch (error) {
      const failure = classify(error)
      if (
        failure.outcome === 'refused' &&
        failure.code === 'terminal_session_not_found'
      ) {
        this.lose('session_gone')
      } else if (failure.outcome === 'uncertain') {
        // A read changes nothing on the host.
        return this.answer({ outcome: 'failed', reason: failure.reason })
      }
      return this.answer(failure)
    }
    const wanted = this.current.profile?.backend
    const problem =
      attachProblem(reply) ??
      (wanted ? backendMismatch(wanted, reply) : undefined)
    if (problem) {
      // No bytes of this answer reach the screen, and it is not asked for again in another encoding.
      return this.answer({
        outcome: 'refused',
        code: 'terminal_reply_mismatch',
        reason: `The host's attach reply was not read (${problem}); none of it was applied`,
      })
    }
    const replyEpoch = reply.epoch ?? reply.binding?.epoch
    const stale =
      this.current.terminalId !== id ||
      (requestedEpoch !== undefined &&
        replyEpoch !== undefined &&
        replyEpoch < requestedEpoch) ||
      (this.current.bindingEpoch !== undefined &&
        replyEpoch !== undefined &&
        replyEpoch < this.current.bindingEpoch)
    if (stale) {
      if (
        this.current.terminalId === id &&
        this.current.bindingEpoch !== requestedEpoch
      ) {
        this.catchUpAgain = true
      }
      return this.answer({
        outcome: 'refused',
        code: 'terminal_control_refused',
        reason: 'stale_epoch',
      })
    }
    // A size announced while the host answered is at least as new as the one in the answer.
    if (resizes === this.resizes) this.sized(reply)
    this.apply(reply)
    const { connectivity } = this.current
    if (connectivity.state === 'lost') {
      // Attached to the host's record, not to a live stream, and it launched nothing: not a live terminal.
      return this.answer({
        outcome: 'refused',
        code: 'terminal_core_lost',
        reason: lostWords(connectivity.reason, connectivity.nextStep),
      })
    }
    return this.accepted({
      terminalId: id,
      bindingEpoch: this.current.bindingEpoch,
      program: this.current.program,
    })
  }

  /** The size the program was told, where the host says one; said on when it is not the one this view had. */
  /** Takes a host's answer whole: an older host's says no size. */
  private sized(said: object): void {
    const { current } = this
    const { cols, rows } = said as { cols?: unknown; rows?: unknown }
    if (typeof cols !== 'number' || typeof rows !== 'number') return
    if (!(cols > 0 && rows > 0)) return
    const other =
      current.cols !== undefined &&
      (current.cols !== cols || current.rows !== rows)
    Object.assign(current, { cols, rows })
    if (other) this.emit({ type: 'resized', cols, rows })
  }

  /** Fold an attach reply in: the attachment name it reports, then either a reset or the bytes after our offset. */
  private apply(reply: AttachReply): void {
    const state = this.current
    const epoch = reply.epoch ?? reply.binding?.epoch
    const rebound =
      epoch !== undefined &&
      state.bindingEpoch !== undefined &&
      epoch !== state.bindingEpoch
    // A new binding epoch takes its whole report from this reply, absence included; within one epoch only a reply that carries a report replaces it.
    if (
      (reply as { program_report?: unknown }).program_report !== undefined ||
      rebound
    ) {
      this.report(
        parseProgramReport(
          (reply as { program_report?: unknown }).program_report,
        ),
      )
    }
    // The host states connectivity under the same lock as the screen; an answer that says none (an older
    // host) claims no loss.
    this.connect(readConnectivity(reply) ?? { state: 'running' })
    const before = state.attachment
    // An older host names its attachment inside `control`; the bare field is otherwise the host's name.
    const named =
      (reply.control as { attachment?: string } | undefined)?.attachment ??
      reply.attachment ??
      before
    state.attachment = named
    if (named && state.phase !== 'detached') this.holders.add(named)
    if (before && named && before !== named) {
      this.holders.delete(before)
      // The host minted its own name: ours is not one it knows from now on.
      this.superseded.set(
        before,
        rebound ? state.bindingEpoch : (state.bindingEpoch ?? epoch),
      )
      this.superseded.delete(named)
    }
    const { program, origin } = programOf(reply.binding)
    // Another program took the terminal while this view heard nothing: it is said as one, or the
    // view would take the new screen for the old program's.
    const replaced =
      rebound &&
      program !== undefined &&
      state.program !== undefined &&
      program !== state.program
    if (program !== undefined) {
      state.program = program
    }
    if (origin) {
      state.origin = origin
    }
    if (state.phase === 'opening') {
      state.phase = 'attached'
    }
    if (rebound || reply.truncated) {
      // An input sent in an older epoch stays in the ledger: a repeat of it is never sent into this one.
      state.bindingEpoch = epoch ?? state.bindingEpoch
      state.offset = reply.offset_end
      if (replaced) {
        this.emit({
          type: 'opened',
          terminalId: reply.session,
          origin: origin ?? 'replacement',
          bindingEpoch: state.bindingEpoch,
          program,
        })
      }
      this.emit({
        type: 'reset',
        formatted: reply.formatted,
        epoch: state.bindingEpoch,
      })
    } else {
      state.bindingEpoch ??= epoch
      this.output(
        reply.offset_start,
        reply.data ? decode(reply.data) : new Uint8Array(),
        state.bindingEpoch,
      )
    }
  }

  /** Bytes in order, each once: drop what is already applied, and catch up when there is a gap. */
  private output(
    offset: number,
    bytes: Uint8Array,
    epoch: number | undefined,
  ): void {
    const end = offset + bytes.length
    if (end <= this.current.offset) {
      return
    }
    if (offset > this.current.offset) {
      void this.catchUp()
      return
    }
    const fresh = bytes.subarray(this.current.offset - offset)
    this.current.offset = end
    this.emit({
      type: 'output',
      offset: end - fresh.length,
      bytes: fresh,
      epoch,
    })
  }

  private listen(): void {
    this.stops.push(
      this.host.onEvent((event) => this.onLive(event)),
      this.host.onResync((resync) => {
        this.current.streamEpoch = resync.epoch
        return this.catchUp().then(() => undefined)
      }),
      this.host.onState((state) => this.onLink(state)),
    )
  }

  private stopListening(): void {
    for (const stop of this.stops.splice(0)) {
      stop()
    }
  }

  private onLink(link: string): void {
    if (link === 'reconnecting' || link === 'resyncing') {
      this.linkWasDown = true
      this.current.connection = 'reconnecting'
    } else if (link === 'open') {
      this.current.connection = 'connected'
      if (this.linkWasDown && this.current.phase === 'attached') {
        this.linkWasDown = false
        void this.catchUp().then(
          (result) =>
            result.outcome === 'accepted' && this.emit({ type: 'reconnected' }),
        )
      }
    } else if (
      link === 'closed' &&
      (this.current.phase === 'attached' || this.current.phase === 'opening')
    ) {
      this.lose('stream_closed')
    }
  }

  /** Sets the report and says so when it changed. Nothing else is read or written. */
  private report(next: ProgramReport): void {
    const state = this.current
    if (JSON.stringify(next) === JSON.stringify(state.programReport)) return
    state.programReport = next
    if (state.terminalId)
      this.emit({
        type: 'report',
        terminalId: state.terminalId,
        bindingEpoch: state.bindingEpoch,
        report: next,
      })
  }

  /** `terminal.updated`: replaces the report for the current binding epoch and no other (omission clears it). */
  private onUpdated(data: {
    epoch?: unknown
    program_report?: unknown
    state?: unknown
    reason?: unknown
    next_step?: unknown
  }): void {
    const { bindingEpoch } = this.current
    if (bindingEpoch === undefined || data.epoch !== bindingEpoch) return
    // Connectivity first, and only when the update states it: an update without `state` changes none.
    const stated = readConnectivity(data)
    if (stated) this.connect(stated)
    if ('agent_input' in data && !('program_report' in data)) return
    const update = parseProgramReport(data.program_report)
    // An update with no report clears what was held; the host then says nothing, which is `unavailable`, not any word.
    if (replaces(this.current.programReport, update)) this.report(update)
  }

  private onLive(event: TerminalLiveEvent): void {
    const state = this.current
    // Adoption and what is on offer are the workspace's, not one terminal's: the adapter's session
    // list reads them.
    if (
      event.kind === 'terminal.adoption' ||
      event.kind === 'terminal.unadmitted'
    ) {
      return
    }
    if (event.data.session !== state.terminalId || state.phase === 'detached') {
      return
    }
    if (event.kind === 'terminal.updated') {
      this.onUpdated(event.data)
      return
    }
    // An epoch older than the binding's belongs to a log that is gone.
    const epoch = 'epoch' in event.data ? event.data.epoch : undefined
    if (
      epoch !== undefined &&
      state.bindingEpoch !== undefined &&
      epoch < state.bindingEpoch
    ) {
      return
    }
    const newer =
      epoch !== undefined &&
      (state.bindingEpoch === undefined || epoch > state.bindingEpoch)
    switch (event.kind) {
      case 'terminal.opened': {
        const { program, origin } = event.data
        const replaced =
          program !== undefined &&
          state.program !== undefined &&
          program !== state.program
        state.program ??= program
        state.origin ??= origin
        if (!newer && !replaced) {
          return
        }
        state.program = program ?? state.program
        state.origin = origin ?? state.origin
        // A full recovery arrives as a new epoch and says `running`; so does an announcement that names none.
        this.connect(readConnectivity(event.data) ?? { state: 'running' })
        if (origin === 'adopted') {
          this.emit({
            type: 'adopted',
            terminalId: event.data.session,
            bindingEpoch: epoch,
            program,
          })
        } else {
          this.emit({
            type: 'opened',
            terminalId: event.data.session,
            origin: origin ?? 'reattached',
            bindingEpoch: epoch,
            program,
          })
        }
        // The new epoch's repaint comes only from an attach, which names the epoch.
        void this.catchUp(0)
        return
      }
      case 'terminal.output':
        if (newer) {
          void this.catchUp(0)
          return
        }
        {
          const bytes = frameBytes(event.data.data)
          // A frame that is not base64 is dropped, not guessed at; the gap it leaves is caught up by an attach.
          if (bytes) this.output(event.data.offset, bytes, state.bindingEpoch)
        }
        return
      case 'terminal.resized':
        this.resizes += 1
        state.cols = event.data.cols
        state.rows = event.data.rows
        this.emit({
          type: 'resized',
          cols: event.data.cols,
          rows: event.data.rows,
        })
        return
      case 'terminal.exited': {
        const reason = event.data.reason ?? 'exited'
        const word = (event.data as { state?: unknown }).state
        // `state: lost` is a retired binding whose outcome is unknown (also `scope_removed`); `gone` and `exited` are ends.
        // An older host names no state and says `lost` in the reason.
        if (
          word === 'lost' ||
          (word === undefined &&
            (reason === 'lost' || reason === 'scope_removed'))
        ) {
          this.lose('program_lost', reason === 'lost' ? undefined : reason)
          return
        }
        state.phase = 'exited'
        state.exit = {
          reason,
          code: event.data.exit_code,
          signal: event.data.signal,
        }
        this.emit({
          type: 'exited',
          reason,
          code: event.data.exit_code,
          signal: event.data.signal,
        })
        return
      }
    }
  }
}

/**
 * Terminals the host announces with `terminal.opened`, once per binding and program. Adoption of a
 * program this client did not start arrives here with origin `adopted`. The host has no list or
 * adopt operation, so this is the only discovery.
 */
export function watchAnnouncements(
  host: Pick<TerminalHost, 'onEvent'>,
  listener: (announcement: {
    terminalId: string
    origin: ProgramOrigin | undefined
    backend: string | undefined
    bindingEpoch: number | undefined
    program: number | undefined
    cols?: number
    rows?: number
  }) => void,
): () => void {
  const seen = new Set<string>()
  return host.onEvent((event) => {
    if (event.kind !== 'terminal.opened') {
      return
    }
    const { session, epoch, program, origin, backend, cols, rows } = event.data
    const key = `${session}:${epoch}:${program}`
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    listener({
      terminalId: session,
      origin,
      backend,
      bindingEpoch: epoch,
      program,
      cols,
      rows,
    })
  })
}
