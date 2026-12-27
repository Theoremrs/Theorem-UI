// SOURCING: bun:test. Upstream regression cases ported from pingdotgg/t3code @ f07f6bc7
// packages/client-runtime/src/state/threadSnoozed.test.ts ("resolveSnoozePresets"), MIT.
// Supports (unit level, not acceptance evidence): MT3-T10 rename/archive honor active-run semantics, MT3-X08 organization and retention.
import { describe, expect, test } from 'bun:test'
import {
  DELETE_CONFIRMATION,
  type SnoozePresetSetting,
  type ThreadFacts,
  describeOrganizeError,
  organizeKey,
  resolveSnoozePresets,
  resolveSwipeActions,
  resolveThreadTitleRename,
  threadActions,
} from './thread-organization'

const localDate = (year: number, month: number, day: number, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute)

describe('resolveSnoozePresets (upstream)', () => {
  const formatTime = (date: Date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
  const menu = (now: Date, presets?: readonly SnoozePresetSetting[]) =>
    resolveSnoozePresets(now, { formatTime, ...(presets ? { presets } : {}) }).map((preset) => `${preset.label} ${preset.whenLabel}`)

  test('lists custom presets soonest first and names the day when the label does not', () => {
    // Wednesday 20:00.
    expect(
      menu(localDate(2026, 4, 8, 20), [
        { kind: 'at', day: 'monday', time: '18:00' },
        { kind: 'at', day: 'tomorrow', time: '21:00' },
        { kind: 'after', minutes: 360 },
        { kind: 'after', minutes: 180 },
      ]),
    ).toEqual(['In 3 hours 23:00', 'In 6 hours Thu 2:00', 'Tomorrow 21:00', 'Next week Mon 18:00'])
  })

  test('drops a today preset once its time passes and moves a weekday on that day to next week', () => {
    // Monday 18:30.
    const now = localDate(2026, 4, 13, 18, 30)
    const presets = resolveSnoozePresets(now, {
      presets: [
        { kind: 'at', day: 'today', time: '18:00' },
        { kind: 'at', day: 'monday', time: '09:00' },
      ],
    })
    expect(presets.map((preset) => preset.id)).toEqual(['at:monday:09:00'])
    expect(presets[0]?.condition).toEqual({ atMs: localDate(2026, 4, 20, 9).getTime() })
  })
})

describe('Theorem snooze departures', () => {
  test('no indefinite snooze; a thread with a run in progress can wake when it ends', () => {
    const now = localDate(2026, 4, 8, 20)
    expect(resolveSnoozePresets(now).some((preset) => preset.id === 'indefinite')).toBe(false)
    const withRun = resolveSnoozePresets(now, { threadId: 'th', runActive: true })
    expect(withRun.at(-1)).toEqual({ id: 'run-ended', label: 'When this run ends', whenLabel: '', condition: { threadId: 'th', event: 'run_ended' } })
  })
})

describe('rename (upstream)', () => {
  test('trims, refuses empty and skips an unchanged title', () => {
    expect(resolveThreadTitleRename({ title: '  New name ', originalTitle: 'Old' })).toEqual({ action: 'rename', title: 'New name' })
    expect(resolveThreadTitleRename({ title: '   ', originalTitle: 'Old' })).toEqual({ action: 'reject-empty' })
    expect(resolveThreadTitleRename({ title: 'Old ', originalTitle: 'Old' })).toEqual({ action: 'noop' })
  })
})

const idle: ThreadFacts = { threadId: 'th', state: 'regular', revision: 4, activeRunId: null, pinned: false, unread: false, snoozed: false }
const all = { marks: true, later: true }

describe('thread actions', () => {
  test('archive is offered for an idle thread and explained, not offered, during a run', () => {
    expect(threadActions(idle, all).find((entry) => entry.action === 'archive')).toEqual({ action: 'archive', enabled: true })
    const running = threadActions({ ...idle, activeRunId: 'run-1' }, all).find((entry) => entry.action === 'archive')
    expect(running?.enabled).toBe(false)
    expect(running?.reason).toContain('run is in progress')
    // Organizing a running thread otherwise works, and nothing here stops the run.
    expect(threadActions({ ...idle, activeRunId: 'run-1' }, all).filter((entry) => entry.enabled).map((entry) => entry.action)).toEqual([
      'rename',
      'pin',
      'mark-unread',
      'snooze',
      'delete',
    ])
  })

  test('marks and later appear only where the authority has them', () => {
    expect(threadActions(idle, { marks: false, later: false }).map((entry) => entry.action)).toEqual(['rename', 'archive', 'delete'])
  })

  test('a deleted thread can only be restored; an archived one unarchived', () => {
    expect(threadActions({ ...idle, state: 'deleted' }, all)).toEqual([{ action: 'restore', enabled: true }])
    expect(threadActions({ ...idle, state: 'archived' }, all).map((entry) => entry.action)).toContain('unarchive')
  })

  test('swipes follow upstream: snoozed wakes, a running thread has no archive swipe', () => {
    expect(resolveSwipeActions(idle, all)).toEqual({ primary: 'archive', secondary: 'snooze' })
    expect(resolveSwipeActions({ ...idle, snoozed: true }, all)).toEqual({ primary: 'wake', secondary: null })
    expect(resolveSwipeActions({ ...idle, activeRunId: 'run' }, all)).toEqual({ primary: null, secondary: 'snooze' })
    expect(resolveSwipeActions({ ...idle, state: 'archived' }, all)).toEqual({ primary: 'unarchive', secondary: null })
  })

  test('delete copy states Theorem retention, not permanent removal', () => {
    expect(DELETE_CONFIRMATION.message).toContain('restored for 30 days')
    expect(DELETE_CONFIRMATION.message).toContain('not stopped')
  })

  test('the same intent on the same revision reuses its key; a new revision gets a new one', () => {
    expect(organizeKey(idle, 'archive')).toBe(organizeKey(idle, 'archive'))
    expect(organizeKey(idle, 'archive')).not.toBe(organizeKey({ ...idle, revision: 5 }, 'archive'))
    expect(organizeKey(idle, 'rename', 'A')).not.toBe(organizeKey(idle, 'rename', 'B'))
  })

  test('refusals are explained and an unanswered request is not reported as done or undone', () => {
    const error = (statusCode: number, code?: string) => ({ statusCode, body: code ? { code } : {} })
    expect(describeOrganizeError(error(409, 'chat_thread_run_active'), 'archive')).toContain('The run keeps going')
    expect(describeOrganizeError(error(410, 'chat_retention_expired'), 'restore')).toContain('can no longer be restored')
    expect(describeOrganizeError(error(409, 'chat_revision_conflict'), 'rename')).toContain('changed elsewhere')
    expect(describeOrganizeError(new TypeError('Network request failed'), 'archive')).toContain('not known whether the archive applied')
    expect(describeOrganizeError(error(503), 'delete')).toContain('not known')
  })
})
