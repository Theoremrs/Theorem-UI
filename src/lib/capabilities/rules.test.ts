// SOURCING: bun:test over the pure rule and run readings the rule editor and the run history panel
// draw from, against the tracker fixture the Rust contract tests build. The server stays the
// authority on every rule; these tests prove the UI names the same problems before it sends one,
// and states only the rule limits the server served (RuleLimits), never a copy of them.
import { describe, expect, test } from 'bun:test'
import {
  peopleSchema,
  tasksSchema,
  trackerDefinition,
} from '@/components/capabilities/fixture'
import type { RuleLimits, RuleRun, RuleSpec } from './contract'
import { ruleCodes } from './contract'
import {
  addRuleOp,
  canRetry,
  currentRuleStates,
  describeEffect,
  describeRunStatus,
  describeRunTrigger,
  describeTrigger,
  effectUnknown,
  isLoopSkip,
  mayRunInBackground,
  removeRuleOp,
  replaceRuleOp,
  ruleActions,
  ruleBudget,
  ruleDependencies,
  ruleEnabled,
  ruleProblems,
  rulesOf,
  setRuleEnabledOp,
} from './rules'

const schemas = [tasksSchema, peopleSchema]

const nightly: RuleSpec = {
  key: 'nightly_review',
  label: 'Nightly review',
  trigger: { kind: 'schedule', intervalMinutes: 60 * 24 },
  actionKey: 'add',
  inputs: {
    title: { source: 'literal', value: 'Review the day' },
    due_at: { source: 'now' },
  },
}

const onDone: RuleSpec = {
  key: 'unassign_done',
  label: 'Unassign finished tasks',
  trigger: { kind: 'transition', collectionKey: 'tasks', to: 'done' },
  actionKey: 'assign',
  inputs: { assignee: { source: 'literal', value: null } },
}

const withRules = { ...trackerDefinition, rules: [nightly, onDone] }

describe('rule ops', () => {
  test('are the four PatchOp members the plan names', () => {
    expect(addRuleOp(nightly)).toEqual({ op: 'add_rule', rule: nightly })
    expect(replaceRuleOp(onDone)).toEqual({ op: 'replace_rule', rule: onDone })
    expect(removeRuleOp('nightly_review')).toEqual({
      op: 'remove_rule',
      ruleKey: 'nightly_review',
    })
    expect(setRuleEnabledOp('nightly_review', false)).toEqual({
      op: 'set_rule_enabled',
      ruleKey: 'nightly_review',
      enabled: false,
    })
  })

  test('a slice-1 definition has no rules, not an empty list on the wire', () => {
    expect(rulesOf(trackerDefinition)).toEqual([])
    expect(rulesOf(withRules).map((rule) => rule.key)).toEqual([
      'nightly_review',
      'unassign_done',
    ])
  })
})

const served: RuleLimits = {
  maxAttempts: 5,
  maxChainDepth: 3,
  scheduleMinIntervalMinutes: 5,
  firstBackoffMs: 1000,
}

describe('ruleProblems', () => {
  const check = (
    rule: RuleSpec,
    mode: 'add' | 'replace' = 'add',
    /** `null`: the limits were not served. */
    limits: RuleLimits | null = served,
  ) =>
    ruleProblems(rule, {
      definition: mode === 'add' ? trackerDefinition : withRules,
      schemas,
      mode,
      ...(limits && { limits }),
    })

  test('a well-formed schedule rule and transition rule have none', () => {
    expect(check(nightly)).toEqual([])
    expect(check(onDone)).toEqual([])
    expect(check(nightly, 'replace')).toEqual([])
  })

  test('a key must be a slug, new on add and present on replace', () => {
    expect(check({ ...nightly, key: 'Nightly Review' })).toContain(
      'The rule key must start with a lowercase letter and use only a-z, 0-9 and _.',
    )
    expect(
      ruleProblems(nightly, { definition: withRules, schemas, mode: 'add' }),
    ).toContain('A rule with the key "nightly_review" already exists.')
    expect(
      ruleProblems(nightly, {
        definition: trackerDefinition,
        schemas,
        mode: 'replace',
      }),
    ).toContain('There is no rule "nightly_review" to replace.')
    expect(check({ ...nightly, label: '  ' })).toContain(
      'Give the rule a name.',
    )
  })

  test('the schedule minimum is the served one; unserved, only the server checks it', () => {
    const fast = {
      ...nightly,
      trigger: { kind: 'schedule' as const, intervalMinutes: 10 },
    }
    expect(
      check(fast, 'add', { ...served, scheduleMinIntervalMinutes: 15 }),
    ).toContain('A schedule runs at most every 15 minutes.')
    expect(
      check(
        { ...nightly, trigger: { kind: 'schedule', intervalMinutes: 4 } },
        'add',
        null,
      ),
    ).toEqual([])
    // A whole number of minutes needs no limit to check.
    expect(
      check(
        { ...nightly, trigger: { kind: 'schedule', intervalMinutes: 7.5 } },
        'add',
        null,
      ),
    ).toContain('A schedule interval is a whole number of minutes.')
  })

  test('a schedule runs no more often than every five whole minutes, and only a create action', () => {
    expect(
      check({ ...nightly, trigger: { kind: 'schedule', intervalMinutes: 4 } }),
    ).toContain('A schedule runs at most every 5 minutes.')
    expect(
      check({
        ...nightly,
        trigger: { kind: 'schedule', intervalMinutes: 7.5 },
      }),
    ).toContain('A schedule interval is a whole number of minutes.')
    expect(check({ ...nightly, actionKey: 'complete', inputs: {} })).toContain(
      'A schedule has no record to change, so its action must create one: "Complete" updates a record.',
    )
  })

  test('an event rule that updates must update the collection that triggered it', () => {
    expect(
      check({
        ...onDone,
        trigger: { kind: 'record_created', collectionKey: 'people' },
      }),
    ).toContain(
      '"Assign" updates Tasks, but this rule starts from People: an updating action changes the record that triggered it.',
    )
  })

  test('a trigger names a collection, fields and lifecycle states the definition has', () => {
    expect(
      check({
        ...onDone,
        trigger: { kind: 'record_created', collectionKey: 'projects' },
      }),
    ).toContain('There is no collection "projects".')
    expect(
      check({
        ...onDone,
        trigger: {
          kind: 'record_updated',
          collectionKey: 'tasks',
          fieldKeys: ['status', 'colour'],
        },
      }),
    ).toContain('Tasks has no field "colour".')
    expect(
      check({
        ...onDone,
        trigger: { kind: 'transition', collectionKey: 'tasks', to: 'archived' },
      }),
    ).toContain('"archived" is not a Status of Tasks.')
    expect(
      check({
        ...onDone,
        trigger: {
          kind: 'transition',
          collectionKey: 'people',
          to: 'done',
        },
        actionKey: 'add',
        inputs: { title: { source: 'literal', value: 'x' } },
      }),
    ).toContain('People declares no lifecycle, so it has no transitions.')
  })

  test('the action must exist, every input must be one it takes, and every required one sourced', () => {
    expect(check({ ...nightly, actionKey: 'archive' })).toContain(
      'There is no action "archive".',
    )
    expect(
      check({
        ...nightly,
        inputs: { ...nightly.inputs, colour: { source: 'literal', value: 1 } },
      }),
    ).toContain('"Add task" takes no input "colour".')
    expect(
      check({ ...nightly, inputs: { due_at: { source: 'now' } } }),
    ).toContain('"Add task" needs "title".')
    expect(
      check({
        ...nightly,
        inputs: { title: { source: 'literal', value: '' } },
      }),
    ).toContain('"Add task" needs "title".')
  })

  test('a trigger field comes from an event, and from the triggering collection', () => {
    expect(
      check({
        ...nightly,
        inputs: { title: { source: 'trigger_field', fieldKey: 'title' } },
      }),
    ).toContain('A schedule has no triggering record to read "title" from.')
    expect(
      check({
        ...onDone,
        inputs: { assignee: { source: 'trigger_field', fieldKey: 'name' } },
      }),
    ).toContain('Tasks has no field "name".')
  })

  test('a literal must parse as the input type the action declares', () => {
    expect(
      check({
        key: 'estimate',
        label: 'Estimate new tasks',
        trigger: { kind: 'record_created', collectionKey: 'tasks' },
        actionKey: 'update',
        inputs: { effort_minutes: { source: 'literal', value: 'soon' } },
      }),
    ).toContain('"effort_minutes": not a number')
  })
})

describe('the actions a trigger may invoke', () => {
  test('a schedule only creates; an event creates anywhere or updates its own collection', () => {
    const keys = (trigger: RuleSpec['trigger']) =>
      ruleActions(trigger, trackerDefinition).map((action) => action.key)
    expect(keys({ kind: 'schedule', intervalMinutes: 60 })).toEqual(['add'])
    expect(keys({ kind: 'record_created', collectionKey: 'tasks' })).toEqual([
      'add',
      'complete',
      'update',
      'assign',
    ])
    expect(keys({ kind: 'record_created', collectionKey: 'people' })).toEqual([
      'add',
    ])
  })
})

describe('describing a rule', () => {
  test('a blank label reads as its key, never as an empty name', () => {
    const unlabelled = {
      ...withRules,
      collections: withRules.collections.map((one) => ({ ...one, label: '' })),
    }
    const unnamed = schemas.map((schema) => ({
      ...schema,
      fields: schema.fields.map((field) => ({ ...field, label: '' })),
    }))
    expect(
      describeTrigger(
        {
          kind: 'record_updated',
          collectionKey: 'tasks',
          fieldKeys: ['status'],
        },
        unlabelled,
        unnamed,
      ),
    ).toBe('When status changes on a tasks record')
  })

  test('in a sentence, naming collections and fields by label', () => {
    expect(describeTrigger(onDone.trigger, withRules, schemas)).toBe(
      'When a Tasks record moves to done',
    )
    expect(
      describeTrigger(
        {
          kind: 'transition',
          collectionKey: 'tasks',
          to: 'done',
          from: ['next'],
        },
        withRules,
        schemas,
      ),
    ).toBe('When a Tasks record moves from next to done')
    expect(
      describeTrigger(
        {
          kind: 'record_updated',
          collectionKey: 'tasks',
          fieldKeys: ['status', 'due_at'],
        },
        withRules,
        schemas,
      ),
    ).toBe('When Status or Due changes on a Tasks record')
    expect(
      describeTrigger(
        { kind: 'record_updated', collectionKey: 'tasks' },
        withRules,
        schemas,
      ),
    ).toBe('When a Tasks record changes')
    expect(
      describeTrigger(
        { kind: 'record_created', collectionKey: 'tasks' },
        withRules,
        schemas,
      ),
    ).toBe('When a Tasks record is created')
    expect(describeTrigger(nightly.trigger, withRules, schemas)).toBe(
      'Every 1440 minutes',
    )
    expect(
      describeTrigger(
        {
          kind: 'schedule',
          intervalMinutes: 30,
          startAtMs: Date.UTC(2026, 10, 1, 9),
        },
        withRules,
        schemas,
      ),
    ).toBe('Every 30 minutes from 2026-11-01T09:00:00.000Z')
  })
})

const baseRun = {
  runId: 'caprun:1',
  instanceId: 'tracker/main',
  ruleKey: 'unassign_done',
  definitionId: 'capdef:abc',
  trigger: { kind: 'event', journalId: 'capop:9', recordId: 'rec-1' },
  runAs: 'user:travis',
  cause: { depth: 0, chain: [] },
  nextAttemptAtMs: 0,
  createdAtMs: 10,
} as const

const runOf = (rest: Partial<RuleRun> & Pick<RuleRun, 'status'>): RuleRun =>
  ({ ...baseRun, attempts: [], ...rest }) as RuleRun

const finishedAttempt = {
  attempt: 1,
  invocationKey: 'rule:caprun:1:1',
  journalId: 'capop:10',
  startedAtMs: 20,
  finishedAtMs: 21,
  outcomeCode: 'capability_precondition_failed',
}

describe('reading a run', () => {
  test('a failed or dead run whose last attempt finished may be retried; nothing else may', () => {
    const failed = runOf({
      status: 'failed',
      code: 'capability_precondition_failed',
      message: 'not open',
      attempts: [finishedAttempt],
    })
    expect(canRetry(failed)).toBe(true)
    const deadContended = runOf({
      status: 'dead',
      code: 'capability_write_contended',
      message: 'gave up',
      attempts: [
        { ...finishedAttempt, outcomeCode: 'capability_write_contended' },
      ],
    })
    expect(canRetry(deadContended)).toBe(true)
    // An attempt whose effect is unknown never finished: a retry could double it.
    const deadUnknown = runOf({
      status: 'dead',
      code: 'invocation_effect_unknown',
      message: 'lease expired',
      attempts: [
        { ...finishedAttempt, finishedAtMs: undefined, outcomeCode: undefined },
      ],
    })
    expect(canRetry(deadUnknown)).toBe(false)
    expect(
      canRetry(
        runOf({
          status: 'failed',
          code: 'capability_grant_denied',
          message: 'revoked',
        }),
      ),
    ).toBe(false)
    expect(
      canRetry(runOf({ status: 'succeeded', attempts: [finishedAttempt] })),
    ).toBe(false)
    expect(canRetry(runOf({ status: 'pending' }))).toBe(false)
  })

  test('a loop skip says why it did not run', () => {
    const skipped = runOf({
      status: 'skipped',
      code: ruleCodes.RULE_LOOP,
      message: 'unassign_done is already in this chain',
      cause: { depth: 2, chain: ['estimate', 'unassign_done'] },
    })
    expect(isLoopSkip(skipped)).toBe(true)
    expect(describeRunStatus(skipped)).toBe(
      'Skipped: unassign_done is already in this chain (chain: estimate → unassign_done, depth 2)',
    )
    expect(describeRunStatus(runOf({ status: 'pending' }))).toBe(
      'Waiting to run',
    )
    expect(
      describeRunStatus(runOf({ status: 'leased', leaseExpiresAtMs: 99 })),
    ).toBe('Running')
    expect(describeRunStatus(runOf({ status: 'succeeded' }))).toBe('Succeeded')
    expect(
      describeRunStatus(
        runOf({
          status: 'dead',
          code: 'capability_write_contended',
          message: 'gave up after 5 attempts',
        }),
      ),
    ).toBe('Gave up: gave up after 5 attempts (capability_write_contended)')
  })

  test('its trigger in words', () => {
    expect(describeRunTrigger(baseRun.trigger)).toBe('Record rec-1 changed')
    expect(
      describeRunTrigger({
        kind: 'schedule',
        slot: 12,
        slotStartMs: Date.UTC(2026, 10, 1),
      }),
    ).toBe('Scheduled slot 12, 2026-11-01T00:00:00.000Z')
    expect(describeRunTrigger({ kind: 'manual', invocationKey: 'k' })).toBe(
      'Run by hand',
    )
    // An agent's manual run of an update rule names the record it acted on.
    expect(
      describeRunTrigger({
        kind: 'manual',
        invocationKey: 'k',
        recordId: 'rec-9',
      }),
    ).toBe('Run by hand on record rec-9')
  })
})

describe('who may switch rules on', () => {
  test('a caller holding background; an absent background is false', () => {
    expect(
      mayRunInBackground({
        principal: 'user:a',
        read: true,
        invoke: ['*'],
        author: true,
      }),
    ).toBe(false)
    expect(
      mayRunInBackground({
        principal: 'user:a',
        read: true,
        invoke: [],
        author: false,
        background: true,
      } as never),
    ).toBe(true)
  })

  test('a rule is on only when describe says so; an absent state is off', () => {
    expect(
      ruleEnabled({ follow: { enabled: true, changedAtMs: 1 } }, 'follow'),
    ).toBe(true)
    expect(
      ruleEnabled({ follow: { enabled: false, changedAtMs: 1 } }, 'follow'),
    ).toBe(false)
    expect(ruleEnabled(undefined, 'follow')).toBe(false)
    expect(ruleEnabled({}, 'follow')).toBe(false)
  })
})

describe('the rule states a dialog draws', () => {
  test('a patch answer wins over an older describe, and an older patch answer does not', () => {
    const described = {
      a: { enabled: true, changedAtMs: 5, runAs: 'user:x' },
      b: { enabled: false, changedAtMs: 9 },
    }
    const authored = {
      a: { enabled: false, changedAtMs: 7, runAs: 'user:y' },
      b: { enabled: true, changedAtMs: 3, runAs: 'user:y' },
      c: { enabled: true, changedAtMs: 1, runAs: 'user:y' },
    }
    expect(currentRuleStates(described, authored)).toEqual({
      a: { enabled: false, changedAtMs: 7, runAs: 'user:y' },
      b: { enabled: false, changedAtMs: 9 },
      c: { enabled: true, changedAtMs: 1, runAs: 'user:y' },
    })
    expect(currentRuleStates(undefined, undefined)).toEqual({})
    expect(currentRuleStates(described, undefined)).toEqual(described)
  })
})

describe('the edges each reading turns on', () => {
  const check = (rule: RuleSpec, definition = trackerDefinition, s = schemas) =>
    ruleProblems(rule, { definition, schemas: s, mode: 'add' })

  test('a patch answer as recent as describe is the one drawn', () => {
    expect(
      currentRuleStates(
        { a: { enabled: false, changedAtMs: 5 } },
        { a: { enabled: true, changedAtMs: 5, runAs: 'user:y' } },
      ),
    ).toEqual({ a: { enabled: true, changedAtMs: 5, runAs: 'user:y' } })
  })

  test('a schedule at the floor, or from a real start time, is well formed', () => {
    expect(
      check({ ...nightly, trigger: { kind: 'schedule', intervalMinutes: 5 } }),
    ).toEqual([])
    expect(
      check({
        ...nightly,
        trigger: {
          kind: 'schedule',
          intervalMinutes: 60,
          startAtMs: Date.UTC(2026, 10, 1),
        },
      }),
    ).toEqual([])
    expect(
      check({
        ...nightly,
        trigger: {
          kind: 'schedule',
          intervalMinutes: 60,
          startAtMs: Number.POSITIVE_INFINITY,
        },
      }),
    ).toEqual(['The start time is not a time.'])
  })

  test('fields and sources the triggering collection has raise nothing', () => {
    expect(
      check({
        ...onDone,
        trigger: {
          kind: 'record_updated',
          collectionKey: 'tasks',
          fieldKeys: ['status'],
        },
      }),
    ).toEqual([])
    expect(
      check({
        ...onDone,
        inputs: { assignee: { source: 'trigger_field', fieldKey: 'assignee' } },
      }),
    ).toEqual([])
  })

  test('states are checked only against a lifecycle field resolved as a choice', () => {
    const archived: RuleSpec = {
      ...onDone,
      trigger: { kind: 'transition', collectionKey: 'tasks', to: 'archived' },
    }
    // Unresolved schemas, a schema without the lifecycle field, or one that
    // resolved it as text: the server is the one to say whether the state exists.
    expect(check(archived, trackerDefinition, [])).toEqual([])
    const without = {
      ...tasksSchema,
      fields: tasksSchema.fields.filter((field) => field.key !== 'status'),
    }
    expect(check(archived, trackerDefinition, [without, peopleSchema])).toEqual(
      [],
    )
    const asText = {
      ...tasksSchema,
      fields: tasksSchema.fields.map((field) =>
        field.key === 'status'
          ? { ...field, fieldType: { kind: 'text' as const } }
          : field,
      ),
    }
    expect(check(archived, trackerDefinition, [asText, peopleSchema])).toEqual(
      [],
    )
  })

  test('a new key beside other rules is new', () => {
    expect(check({ ...nightly, key: 'weekly_review' }, withRules)).toEqual([])
  })

  test('three names read as a list, and a missing collection or field by its key', () => {
    expect(
      describeTrigger(
        {
          kind: 'record_updated',
          collectionKey: 'tasks',
          fieldKeys: ['status', 'due_at', 'title'],
        },
        withRules,
        schemas,
      ),
    ).toBe('When Status, Due or Title changes on a Tasks record')
    expect(
      describeTrigger(
        {
          kind: 'transition',
          collectionKey: 'tasks',
          to: 'done',
          from: ['next', 'in_progress', 'waiting'],
        },
        withRules,
        schemas,
      ),
    ).toBe(
      'When a Tasks record moves from next, in_progress or waiting to done',
    )
    expect(
      describeTrigger(
        { kind: 'record_created', collectionKey: 'projects' },
        withRules,
        schemas,
      ),
    ).toBe('When a projects record is created')
    expect(
      describeTrigger(
        {
          kind: 'record_updated',
          collectionKey: 'tasks',
          fieldKeys: ['status', 'colour'],
        },
        withRules,
        [],
      ),
    ).toBe('When status or colour changes on a Tasks record')
    expect(
      describeTrigger(
        {
          kind: 'record_updated',
          collectionKey: 'tasks',
          fieldKeys: ['status', 'colour'],
        },
        withRules,
        schemas,
      ),
    ).toBe('When Status or colour changes on a Tasks record')
  })

  test('a skip for another reason is no loop, and a retry reads the last attempt', () => {
    const skipped = runOf({
      status: 'skipped',
      code: 'capability_grant_denied',
      message: 'revoked',
    })
    expect(isLoopSkip(skipped)).toBe(false)
    expect(describeRunStatus(skipped)).toBe(
      'Skipped: revoked (capability_grant_denied)',
    )
    const unfinished = {
      ...finishedAttempt,
      attempt: 2,
      finishedAtMs: undefined,
      outcomeCode: undefined,
    }
    const failed = {
      status: 'failed' as const,
      code: 'capability_precondition_failed',
      message: 'not open',
    }
    expect(
      canRetry(runOf({ ...failed, attempts: [finishedAttempt, unfinished] })),
    ).toBe(false)
    expect(
      canRetry(
        runOf({
          ...failed,
          attempts: [
            { ...unfinished, attempt: 1 },
            { ...finishedAttempt, attempt: 2 },
          ],
        }),
      ),
    ).toBe(true)
  })
})

describe('effect and dependencies (AUTO-02, AUTO-03)', () => {
  const base = {
    runId: 'caprun:1',
    instanceId: 'tracker/main',
    ruleKey: 'nightly_review',
    definitionId: 'capdef:abc',
    trigger: { kind: 'schedule' as const, slot: 1, slotStartMs: 0 },
    runAs: 'user:travis',
    cause: { depth: 0, chain: [] },
    nextAttemptAtMs: 0,
    createdAtMs: 0,
  }
  const attempt = {
    attempt: 1,
    invocationKey: 'k',
    journalId: 'j',
    startedAtMs: 1,
  }

  test('only a failed or dead run with an unfinished last attempt has an unknown effect', () => {
    const dead = {
      ...base,
      status: 'dead',
      code: 'x',
      message: 'm',
      attempts: [attempt],
    } as RuleRun
    expect(effectUnknown(dead)).toBe(true)
    expect(describeEffect(dead)).toContain('Effect unknown')
    expect(canRetry(dead)).toBe(false)
    const finished = {
      ...dead,
      attempts: [{ ...attempt, finishedAtMs: 2 }],
    } as RuleRun
    expect(effectUnknown(finished)).toBe(false)
    const leased = {
      ...base,
      status: 'leased',
      leaseExpiresAtMs: 9,
      attempts: [attempt],
    } as RuleRun
    expect(effectUnknown(leased)).toBe(false)
  })

  test('a module not yet read, or whose read failed, is not available', () => {
    const definition = {
      ...withRules,
      actions: withRules.actions.map((action) =>
        action.key === 'add'
          ? {
              ...action,
              implementation: {
                moduleId: 'capmod:m',
                export: 'effects',
                writes: [],
              },
            }
          : action,
      ),
    }
    const grant = { principal: 'p', read: true, invoke: ['*'], author: false }
    const status = (module: Parameters<typeof ruleDependencies>[1]['module']) =>
      ruleDependencies(nightly, {
        definition,
        grant,
        state: undefined,
        module,
      }).find((one) => one.id === 'module')?.status
    expect(status(undefined)).toBe('unknown')
    expect(status({ state: 'failed', message: 'down' })).toBe('unknown')
    expect(status({ state: 'missing' })).toBe('unavailable')
    expect(
      status({
        state: 'found',
        module: {
          moduleId: 'capmod:m',
          language: 'wasm',
          source: { kind: 'wat', text: '' },
          exports: ['other'],
        },
      }),
    ).toBe('unavailable')
    expect(
      status({
        state: 'found',
        module: {
          moduleId: 'capmod:m',
          language: 'wasm',
          source: { kind: 'wat', text: '' },
          exports: ['effects'],
        },
      }),
    ).toBe('available')
    const missingAction = { ...nightly, actionKey: 'gone' }
    expect(
      ruleDependencies(missingAction, {
        definition,
        grant,
        state: undefined,
      })[0]?.status,
    ).toBe('unavailable')
  })
})

describe('a rule budget states only served limits', () => {
  const schedule = { kind: 'schedule' as const, intervalMinutes: 1440 }
  const event = onDone.trigger

  test('served: the attempts, the chain depth and the schedule floor are the server numbers', () => {
    expect(
      ruleBudget(event, {
        state: 'served',
        limits: { ...served, maxAttempts: 8, maxChainDepth: 2 },
      }),
    ).toBe('Up to 8 attempts a run, a chain of rules stops at depth 2')
    expect(
      ruleBudget(
        { kind: 'schedule', intervalMinutes: 3 },
        { state: 'served', limits: served },
      ),
    ).toBe(
      'Up to 5 attempts a run, a chain of rules stops at depth 3, at most one run every 5 minutes; a missed slot is not made up',
    )
  })

  test('while being read, and when unreadable, it names no limit number', () => {
    const loading = ruleBudget(schedule, { state: 'loading' })
    expect(loading).toBe(
      'Reading the attempt and chain limits Theorem applies, at most one run every 1440 minutes; a missed slot is not made up',
    )
    const failed = ruleBudget(event, { state: 'failed' })
    expect(failed).toBe(
      'The attempt and chain limits Theorem applies could not be read',
    )
    for (const text of [loading, failed])
      expect(text).not.toMatch(/attempts a run|depth \d/)
  })
})
