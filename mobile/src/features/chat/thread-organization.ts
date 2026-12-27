// UPSTREAM-ADAPTED: pingdotgg/t3code @ f07f6bc7, MIT (c) 2026 T3 Tools Inc. (mobile/THIRD_PARTY_NOTICES.md)
//   apps/mobile/src/features/threads/thread-title-rename.ts   → resolveThreadTitleRename (verbatim logic)
//   packages/client-runtime/src/state/threadSettled.ts        → snooze presets, labels, DST-safe day advance
//   packages/contracts/src/settings.ts DEFAULT_SNOOZE_PRESETS → DEFAULT_SNOOZE_PRESETS
//   apps/mobile/src/features/threads/threadListV2.ts          → resolveSwipeActions shape
// Departures (IMPORT-MANIFEST.md): Theorem's later condition is `{atMs}` or "when a run ends";
// there is no indefinite snooze, so that row is replaced by "When this run ends". "Settle" does
// not exist in Theorem; the primary swipe is archive. Archive with an active run is refused by
// the owner (409 chat_thread_run_active); the phone also explains it before asking.
// Delete is Theorem's soft delete: restorable for the retention window, uploads and Library kept.

// --- rename (upstream verbatim) -------------------------------------------

export type ThreadTitleRenameResolution =
  | { readonly action: 'rename'; readonly title: string }
  | { readonly action: 'noop' }
  | { readonly action: 'reject-empty' }

export function resolveThreadTitleRename(input: { readonly title: string; readonly originalTitle: string }): ThreadTitleRenameResolution {
  const title = input.title.trim()
  if (title.length === 0) return { action: 'reject-empty' }
  if (title === input.originalTitle) return { action: 'noop' }
  return { action: 'rename', title }
}

// --- snooze ("later") ------------------------------------------------------

export type SnoozePresetDay = 'today' | 'tomorrow' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'

/** `after` wakes a fixed time from now. `at` wakes at a local time; a weekday is its next occurrence after today. */
export type SnoozePresetSetting = { kind: 'after'; minutes: number } | { kind: 'at'; day: SnoozePresetDay; time: string }

export const DEFAULT_SNOOZE_PRESETS: readonly SnoozePresetSetting[] = [
  { kind: 'after', minutes: 60 },
  { kind: 'after', minutes: 180 },
  { kind: 'at', day: 'today', time: '18:00' },
  { kind: 'at', day: 'tomorrow', time: '09:00' },
  { kind: 'at', day: 'monday', time: '09:00' },
]

/** What the owner's `setLater` takes. */
export type LaterCondition = { atMs: number } | { threadId: string; event: 'run_ended' }

export type SnoozePreset = {
  id: string
  label: string
  /** The wake time as shown beside the label; empty for a condition. */
  whenLabel: string
  condition: LaterCondition
}

const WEEKDAY_INDEX = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 } as const
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

function snoozePresetDaysAhead(setting: Extract<SnoozePresetSetting, { kind: 'at' }>, now: Date): number {
  if (setting.day === 'today') return 0
  if (setting.day === 'tomorrow') return 1
  return (WEEKDAY_INDEX[setting.day] - now.getDay() + 7) % 7 || 7
}

// Calendar-day advance instead of adding a day of milliseconds: a fixed offset lands on
// the wrong local day across DST (a spring-forward day is 23 hours).
function addSnoozeDays(base: Date, days: number): Date {
  const next = new Date(base.getTime())
  next.setDate(next.getDate() + days)
  return next
}

const plural = (count: number, unit: string) => `In ${count} ${unit}${count === 1 ? '' : 's'}`

/** "In 3 hours", "In 90 minutes", "In 2 days": the largest unit that divides evenly. */
function snoozeDurationLabel(minutes: number): string {
  if (minutes % (24 * 60) === 0) return plural(minutes / (24 * 60), 'day')
  if (minutes % 60 === 0) return plural(minutes / 60, 'hour')
  return plural(minutes, 'minute')
}

/** Labels follow the actual day gap, so a Monday option on a Sunday reads "Tomorrow". */
function snoozePresetLabel(setting: SnoozePresetSetting, daysAhead: number): string {
  if (setting.kind === 'after') return snoozeDurationLabel(setting.minutes)
  if (daysAhead === 0) {
    const hour = Number(setting.time.slice(0, 2))
    return hour < 12 ? 'This morning' : hour < 17 ? 'This afternoon' : 'This evening'
  }
  if (daysAhead === 1) return 'Tomorrow'
  if (setting.day === 'monday') return 'Next week'
  if (setting.day === 'today' || setting.day === 'tomorrow') return ''
  const name = WEEKDAY_NAMES[WEEKDAY_INDEX[setting.day]]
  return daysAhead === 7 ? `Next ${name}` : name
}

export const snoozePresetId = (setting: SnoozePresetSetting) =>
  setting.kind === 'after' ? `after:${setting.minutes}` : `at:${setting.day}:${setting.time}`

let timeOfDayFormat: Intl.DateTimeFormat | undefined
function timeOfDay(date: Date): string {
  timeOfDayFormat ??= new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
  return timeOfDayFormat.format(date)
}

export function resolveSnoozePreset(setting: SnoozePresetSetting, now: Date, formatTime: (date: Date) => string = timeOfDay): SnoozePreset | null {
  let wake: Date
  let daysAhead = 0
  if (setting.kind === 'after') {
    wake = new Date(now.getTime() + setting.minutes * 60_000)
  } else {
    daysAhead = snoozePresetDaysAhead(setting, now)
    wake = addSnoozeDays(now, daysAhead)
    wake.setHours(Number(setting.time.slice(0, 2)), Number(setting.time.slice(3)), 0, 0)
    // A today option whose time has passed is left out until tomorrow.
    if (wake.getTime() <= now.getTime()) return null
  }
  const labelNamesDay = setting.kind === 'at' && !(daysAhead > 1 && setting.day === 'monday')
  const time = formatTime(wake)
  return {
    id: snoozePresetId(setting),
    label: snoozePresetLabel(setting, daysAhead),
    whenLabel:
      labelNamesDay || wake.toDateString() === now.toDateString()
        ? time
        : `${WEEKDAY_NAMES[wake.getDay()]?.slice(0, 3)} ${time}`,
    condition: { atMs: wake.getTime() },
  }
}

/**
 * The snooze menu: soonest first, one row per wake minute. Theorem has no
 * indefinite snooze; a thread with a run in progress can instead wake when that run ends.
 */
export function resolveSnoozePresets(
  now: Date,
  options: { presets?: readonly SnoozePresetSetting[]; threadId?: string; runActive?: boolean; formatTime?: (date: Date) => string } = {},
): SnoozePreset[] {
  const wakeMinute = (preset: SnoozePreset) => ('atMs' in preset.condition ? Math.floor(preset.condition.atMs / 60_000) : Infinity)
  const seen = new Set<number>()
  const timed = (options.presets ?? DEFAULT_SNOOZE_PRESETS)
    .flatMap((setting) => resolveSnoozePreset(setting, now, options.formatTime) ?? [])
    // flatMap returned a new array; Hermes has no `toSorted`.
    .sort((a, b) => wakeMinute(a) - wakeMinute(b))
    .filter((preset) => {
      if (seen.has(wakeMinute(preset))) return false
      seen.add(wakeMinute(preset))
      return true
    })
  if (options.runActive && options.threadId)
    timed.push({ id: 'run-ended', label: 'When this run ends', whenLabel: '', condition: { threadId: options.threadId, event: 'run_ended' } })
  return timed
}

// --- actions ---------------------------------------------------------------

export type ThreadOrganizeAction =
  | 'rename'
  | 'archive'
  | 'unarchive'
  | 'delete'
  | 'restore'
  | 'pin'
  | 'unpin'
  | 'mark-unread'
  | 'mark-read'
  | 'snooze'
  | 'wake'

/** The thread's organization facts, from chat.threads (state, revision) and chat.sidebar (marks, later). */
export type ThreadFacts = {
  threadId: string
  state: 'regular' | 'archived' | 'deleted'
  revision: number
  /** The owner's own active run id, when it reported one. */
  activeRunId?: string | null
  pinned: boolean
  unread: boolean
  snoozed: boolean
  deletedAtMs?: number | null
}

export type ThreadOrganizeCapabilities = {
  /** chat.sidebar.markThread exists on this authority (SDK ≥ alpha.18). */
  marks: boolean
  /** chat.sidebar.setLater/wakeThread. */
  later: boolean
}

export type ActionAvailability = { action: ThreadOrganizeAction; enabled: boolean; reason?: string }

export const DELETED_RETENTION_DAYS = 30

/** The row's menu, in order, each with why it cannot run now. The owner still decides. */
export function threadActions(facts: ThreadFacts, capabilities: ThreadOrganizeCapabilities): ActionAvailability[] {
  if (facts.state === 'deleted') return [{ action: 'restore', enabled: true }]
  const runActive = !!facts.activeRunId
  const actions: ActionAvailability[] = [{ action: 'rename', enabled: true }]
  if (capabilities.marks) {
    actions.push({ action: facts.pinned ? 'unpin' : 'pin', enabled: true })
    actions.push({ action: facts.unread ? 'mark-read' : 'mark-unread', enabled: true })
  }
  if (capabilities.later) actions.push({ action: facts.snoozed ? 'wake' : 'snooze', enabled: true })
  if (facts.state === 'archived') actions.push({ action: 'unarchive', enabled: true })
  else
    actions.push(
      runActive
        ? { action: 'archive', enabled: false, reason: 'A run is in progress. Stop it or wait for it to finish, then archive.' }
        : { action: 'archive', enabled: true },
    )
  actions.push({ action: 'delete', enabled: true })
  return actions
}

/** The swipe actions, following upstream: snoozed rows wake; others archive, with snooze as the secondary. */
export function resolveSwipeActions(facts: ThreadFacts, capabilities: ThreadOrganizeCapabilities): {
  primary: 'archive' | 'unarchive' | 'wake' | 'restore' | null
  secondary: 'snooze' | null
} {
  if (facts.state === 'deleted') return { primary: 'restore', secondary: null }
  if (facts.snoozed && capabilities.later) return { primary: 'wake', secondary: null }
  const primary = facts.state === 'archived' ? 'unarchive' : facts.activeRunId ? null : 'archive'
  return { primary, secondary: capabilities.later && facts.state === 'regular' ? 'snooze' : null }
}

export const DELETE_CONFIRMATION = {
  title: 'Delete this conversation?',
  message:
    `It moves to Recently deleted and can be restored for ${DELETED_RETENTION_DAYS} days. ` +
    'Uploads and Library items it used stay. A run in progress is not stopped.',
  confirm: 'Delete',
} as const

/**
 * A stable idempotency key per intent: the same thread, action, argument and
 * base revision send the same key, so an uncertain attempt sent again cannot apply twice.
 */
export function organizeKey(facts: Pick<ThreadFacts, 'threadId' | 'revision'>, action: ThreadOrganizeAction, argument = ''): string {
  return `thread-organize:${facts.threadId}:${action}:${facts.revision}:${argument}`
}

const statusOf = (error: unknown): number | undefined => {
  const status = (error as { statusCode?: unknown } | null)?.statusCode
  return typeof status === 'number' ? status : undefined
}
const codeOf = (error: unknown): string | undefined => {
  const body = (error as { body?: { code?: unknown } } | null)?.body
  return typeof body?.code === 'string' ? body.code : undefined
}

/** Plain-language outcome of a refused organization request; the list reloads after each. */
export function describeOrganizeError(error: unknown, action: ThreadOrganizeAction): string {
  const code = codeOf(error)
  if (code === 'chat_thread_run_active') return 'A run is in progress, so the conversation was not archived. The run keeps going.'
  if (code === 'chat_retention_expired') return `This conversation was deleted more than ${DELETED_RETENTION_DAYS} days ago and can no longer be restored.`
  if (code === 'chat_revision_conflict' || code === 'thread_revision_required')
    return 'The conversation changed elsewhere. It has been reloaded; try again if you still want this.'
  if (code === 'chat_public_refused') return 'A shared visitor cannot organize this conversation.'
  const status = statusOf(error)
  if (status === 404 || code === 'chat_resource_not_found') return 'This conversation no longer exists.'
  if (status === 401 || status === 403) return 'Theorem refused this request. Sign in again.'
  if (status === undefined || status >= 500)
    return `No answer from Theorem, so it is not known whether the ${actionNoun(action)} applied. The list has been reloaded.`
  return `Theorem did not apply the ${actionNoun(action)}.`
}

function actionNoun(action: ThreadOrganizeAction): string {
  return {
    rename: 'rename',
    archive: 'archive',
    unarchive: 'unarchive',
    delete: 'delete',
    restore: 'restore',
    pin: 'pin',
    unpin: 'unpin',
    'mark-unread': 'unread mark',
    'mark-read': 'read mark',
    snooze: 'snooze',
    wake: 'wake',
  }[action]
}
