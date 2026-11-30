// SOURCING: none: bun:test over completion-effect.ts. Local model-level evidence for SIM-032 and
// SIM-041; no animation is drawn here and no browser measures focus.
import { describe, expect, test } from 'bun:test'
import { accepted, refused } from '../environment/result'
import type { Completion } from '../environment/result'
import {
  MAX_EFFECT_MS,
  completionEffect,
  effectFor,
  intentView,
} from './completion-effect'
import type { IntentState } from './completion-effect'
import type { OperationAnswer } from './run-view'

const answers = { workspaceId: 'w1', requestId: 'r1' }

describe('SIM-032 completion effect', () => {
  const run = (state: string, observation = 'current') =>
    ({ runId: 'run-1', state, observation }) as Parameters<
      typeof completionEffect
    >[0]

  test('it starts only after the owner says completed and the view is current', () => {
    for (const state of [
      'preparing',
      'running',
      'pause_requested',
      'cancel_requested',
      'cancelled',
      'failed',
      'unknown',
    ])
      expect(completionEffect(run(state), false).presentation).toBe('none')
    expect(
      completionEffect(run('completed', 'stale'), false).presentation,
    ).toBe('none')
    expect(
      completionEffect(run('completed', 'connecting'), false).presentation,
    ).toBe('none')
    expect(completionEffect(run('completed'), false).presentation).toBe(
      'animated',
    )
  })

  test('it never changes state, takes focus or moves controls, and is bounded', () => {
    const plan = completionEffect(run('completed'), false)
    expect(plan).toMatchObject({
      mutatesState: false,
      takesFocus: false,
      movesControls: false,
    })
    expect(plan.durationMs).toBeGreaterThan(0)
    expect(plan.durationMs).toBeLessThanOrEqual(MAX_EFFECT_MS)
  })

  test('reduced motion gives a static form with the same label and no duration', () => {
    const moving = completionEffect(run('completed'), false)
    const still = completionEffect(run('completed'), true)
    expect(still.presentation).toBe('static')
    expect(still.durationMs).toBe(0)
    expect(still.label).toBe(moving.label)
    expect(still.label).toBe('Run run-1 completed')
  })

  test('planning reads the run and leaves it as it was', () => {
    const view = Object.freeze({
      runId: 'run-1',
      state: 'completed',
      observation: 'current',
    }) as Parameters<typeof completionEffect>[0]
    expect(() => completionEffect(view, false)).not.toThrow()
    expect(view.state).toBe('completed')
  })
})

describe('SIM-041 intent and effect follow the owner outcome', () => {
  test('no answer yet is proposed, not success', () => {
    expect(intentView(undefined)).toMatchObject({
      state: 'proposed',
      success: false,
    })
    expect(effectFor(undefined, 'Saved', false).presentation).toBe('none')
  })

  test('an accepted completion applies and earns the effect, static when motion is reduced', () => {
    const done: Completion<string> = accepted(answers, 'ok')
    expect(intentView(done)).toMatchObject({ state: 'applied', success: true })
    expect(effectFor(done, 'Saved', false).presentation).toBe('animated')
    expect(effectFor(done, 'Saved', true).presentation).toBe('static')
  })

  test('a refused completion is rejected, with the owner reason and no effect', () => {
    const done = refused(answers, 'forbidden', 'You cannot change this run')
    expect(intentView(done)).toEqual({
      state: 'rejected',
      note: 'You cannot change this run',
      success: false,
    })
    expect(effectFor(done, 'Saved', false).presentation).toBe('none')
  })

  test('uncertain and failed completions keep their own state and no effect', () => {
    const uncertain: Completion<never> = {
      ...answers,
      outcome: 'uncertain',
      reason: 'connection dropped',
    }
    const failed: Completion<never> = {
      ...answers,
      outcome: 'failed',
      reason: 'read failed',
    }
    expect(intentView(uncertain).state).toBe('uncertain')
    expect(intentView(failed).state).toBe('failed')
    expect(effectFor(uncertain, 'Saved', false).presentation).toBe('none')
    expect(effectFor(failed, 'Saved', false).presentation).toBe('none')
  })

  test('every owner outcome word maps to its own state and only accepted or completed is success', () => {
    const table: Array<[OperationAnswer['outcome'], IntentState, boolean]> = [
      ['completed', 'applied', true],
      ['accepted', 'applied', true],
      ['rejected', 'rejected', false],
      ['conflict', 'conflicted', false],
      ['cancelled', 'cancelled', false],
      ['failed', 'failed', false],
      ['uncertain', 'uncertain', false],
    ]
    for (const [outcome, state, success] of table) {
      const answer: OperationAnswer = { outcome }
      const view = intentView(answer)
      expect(view.state).toBe(state)
      expect(view.success).toBe(success)
      expect(effectFor(answer, 'Saved', false).presentation).toBe(
        success ? 'animated' : 'none',
      )
    }
  })

  test('a conflict says it conflicted and plays nothing', () => {
    const conflict: OperationAnswer = {
      outcome: 'conflict',
      reason: 'The run moved on',
    }
    expect(intentView(conflict)).toEqual({
      state: 'conflicted',
      note: 'The run moved on',
      success: false,
    })
    expect(effectFor(conflict, 'Saved', false)).toMatchObject({
      presentation: 'none',
      durationMs: 0,
    })
  })
})
