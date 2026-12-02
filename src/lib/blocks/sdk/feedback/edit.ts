// SOURCING: `Construction.preview`/`dispatch`/`undo` (the one validated edit
// path and the one undo), the operation's own descriptor (`effect`, `units`, and
// its preconditions, through `Construction.describe`), and the definition's
// accessible words for the object it edits. This module decides nothing about
// the model: it says what an edit would do before it is made, commits it through
// the one path, and says what came back when it is undone — in the artifact's own
// words, naming the values.
//
// A consequence is DECLARED by the artifact, never inferred by this layer: only
// the artifact knows that shortening a rod starts its run again. What this module
// guarantees is that the consequence is shown before the edit, and that the undo
// is a new revision (not a rewind), with the value it went back to.
import type { IntegerText } from '@theorem/runtime'
import type { Construction } from '../construction'
import type { Entry, Outcome, Receipt, Preview } from '../operations'
import type { Reason } from '../refusal'
import { refuse } from '../refusal'
import { EFFECTS } from '../types'
import type { Effect, ObjectRef } from '../types'

/** What an edit would do, said before anything changes. */
export interface EditPreview {
  /** Whether the scene would accept it. */
  accepted: boolean
  /** The state the edit would make, on an accepted preview. */
  state?: unknown
  /** What would be different, in the artifact's own words. */
  consequences: ReadonlyArray<string>
  /** Why it would not be accepted. */
  refusal?: Reason
  /** Whether the edit is one undo when it is made. */
  undoable: boolean
  /** What a person reads: the edit, and what it would change. */
  words: string
}

/** What an edit did. */
export interface EditResult {
  outcome: Outcome
  receipt: Receipt
  /** The state it made, on an accepted edit. */
  state?: unknown
  consequences: ReadonlyArray<string>
  /** Whether the scene now holds it as one undoable edit. */
  undoable: boolean
  /** What a person reads. */
  words: string
  refusal?: Reason
}

/** What going back gave, in the artifact's own words. */
export interface EditUndo {
  /** The act that was undone, as the receipt named it. */
  operation: { name: string; version?: string }
  /** The revision the undo made: a new one, never the old number again. */
  revision: IntegerText
  /** The objects it put back, with the value each now has. */
  restored: ReadonlyArray<{ object: ObjectRef; words: string }>
  /** What a person reads. */
  words: string
}

/** What an edit is, and what it changes besides its own object. */
export interface EditFeedbackOptions {
  construction: Construction
  /** The edit's act: a construction-effect operation, the same one every entry reaches. */
  operation: string
  /** The object it edits, by durable identity. */
  target: string
  /** Which entry path a commit is recorded as. */
  entry?: Entry
  /**
   * What this edit changes about what a person is watching, in the artifact's
   * words (`the swing starts again at the new length`). Declared by the artifact:
   * only it knows what its own run does when a construction changes.
   */
  consequence?: (given: {
    before: unknown
    after: unknown
  }) => ReadonlyArray<string>
  /** An extension a view defines, carried unread. */
  'x-edit'?: unknown
}

/**
 * One object's edits: what one would do, the act that makes it, and the words
 * that say what an undo gave back. It holds nothing: the undo stack is the
 * construction's, and the values it names are read from the scene.
 */
export class EditFeedback {
  readonly object: ObjectRef

  constructor(private readonly options: EditFeedbackOptions) {
    const instance = options.construction.object(options.target)
    if (!instance)
      throw refuse(
        'unknown-target',
        `There is no object ${options.target} to edit in this construction.`,
      )
    this.object = { id: instance.id, definition: instance.definition }
  }

  private get construction(): Construction {
    return this.options.construction
  }

  /** The definition's own word for the object, and the unit each field is in. */
  private words(): { label: string; units: Record<string, string> } {
    const definition = this.construction.definition(this.object.definition.id)
    return {
      label: definition?.accessibility?.label ?? this.object.id,
      units: {
        ...(this.construction.describe(this.options.operation)?.units ?? {}),
      },
    }
  }

  /** What the edit would do, before anything is applied. */
  async preview(args: unknown): Promise<EditPreview> {
    const before = this.construction.object(this.object.id)?.state
    const preview: Preview = await this.construction.preview(
      this.options.operation,
      {
        target: structuredClone(this.object),
        args,
        entry: this.options.entry ?? 'pointer',
      },
    )
    const undoable = this.isUndoable()
    if (!preview.accepted)
      return {
        accepted: false,
        consequences: [],
        refusal: preview.refusal,
        undoable,
        words: `${this.label()} would not change: ${preview.refusal.message}`,
      }
    const consequences = this.consequencesOf(before, preview.state)
    return {
      accepted: true,
      state: preview.state,
      consequences,
      undoable,
      words:
        consequences.length > 0
          ? consequences.join(' ')
          : `${this.label()} would stay as it is.`,
    }
  }

  /** Applies the edit once: one revision, one undo entry, the same path a pointer takes. */
  async commit(args: unknown): Promise<EditResult> {
    const before = this.construction.object(this.object.id)?.state
    const receipt = await this.construction.dispatch(this.options.operation, {
      target: structuredClone(this.object),
      args,
      entry: this.options.entry ?? 'pointer',
    })
    if (receipt.outcome !== 'accepted')
      return {
        outcome: receipt.outcome,
        receipt,
        consequences: [],
        undoable: this.isUndoable(),
        ...(receipt.refusal && { refusal: receipt.refusal }),
        words:
          receipt.refusal?.message ?? `${this.label()} was ${receipt.outcome}.`,
      }
    const after = this.construction.object(this.object.id)?.state
    const consequences = this.consequencesOf(before, after)
    return {
      outcome: receipt.outcome,
      receipt,
      state: after,
      consequences,
      undoable: this.isUndoable(),
      words:
        consequences.length > 0
          ? consequences.join(' ')
          : `${this.label()} is unchanged.`,
    }
  }

  /**
   * Goes back one edit, as a new revision, and says what it put back. Nothing
   * is undone twice: a scene with nothing to undo answers nothing.
   */
  undo(): EditUndo | undefined {
    const undone = this.construction.undo()
    if (!undone) return undefined
    const restored = undone.restored.map((entry) => ({
      object: entry.object,
      words: this.said(entry.object, entry.state),
    }))
    return {
      operation: undone.operation,
      revision: undone.revision,
      restored,
      words:
        restored.length > 0
          ? `${undone.operation.name} undone: ${restored.map((one) => one.words).join(', ')}, at revision ${undone.revision}.`
          : `${undone.operation.name} undone at revision ${undone.revision}.`,
    }
  }

  /**
   * Whether this edit is one undoable act. It is the effects table's own answer
   * (`EFFECTS[effect].undo`), not a second policy: what a construction edit is
   * owed, an intervention is not.
   */
  private isUndoable(): boolean {
    const effect = this.construction.describe(this.options.operation)?.effect
    if (!effect) return false
    return EFFECTS[effect].undo
  }

  /** What changed between two states, in the artifact's own words and units. */
  private consequencesOf(
    before: unknown,
    after: unknown,
  ): ReadonlyArray<string> {
    if (after === undefined) return []
    const { label, units } = this.words()
    const changes = differences(before, after).map(({ field, from, to }) => {
      const unit = units[field]
      const say = (value: unknown) =>
        `${String(value)}${unit ? ` ${unit}` : ''}`
      // The field's name where the object's own label does not already say it.
      const named = label
        .toLowerCase()
        .includes(field.split('.').at(-1)!.toLowerCase())
        ? label
        : `${label} ${field}`
      return `${named} ${say(from)} → ${say(to)}`
    })
    const declared = this.options.consequence?.({ before, after }) ?? []
    return [...changes, ...declared]
  }

  /** An object's state as one sentence, from its own definition's words. */
  private said(object: ObjectRef, state: unknown): string {
    const definition = this.construction.definition(object.definition.id)
    const words = definition?.accessibility
    try {
      const written = words?.describe
        ? (words.describe as (state: unknown) => string)(state)
        : JSON.stringify(state)
      return `${words?.label ?? object.id}: ${written}`
    } catch {
      return `${words?.label ?? object.id}`
    }
  }

  private label(): string {
    return this.words().label
  }
}

/** The fields that changed between two flat states. */
function differences(
  before: unknown,
  after: unknown,
): Array<{ field: string; from: unknown; to: unknown }> {
  const was = flattened(before)
  const now = flattened(after)
  const changes: Array<{ field: string; from: unknown; to: unknown }> = []
  for (const field of new Set([...Object.keys(was), ...Object.keys(now)])) {
    const from = was[field]
    const to = now[field]
    if (JSON.stringify(from) === JSON.stringify(to)) continue
    changes.push({ field, from, to })
  }
  return changes
}

/** A state as its leaves: `position.x`, `length`. */
function flattened(state: unknown): Record<string, unknown> {
  const leaves: Record<string, unknown> = {}
  const walk = (value: unknown, path: string) => {
    if (value === null || typeof value !== 'object') {
      leaves[path] = value
      return
    }
    for (const [key, held] of Object.entries(value as Record<string, unknown>))
      walk(held, path ? `${path}.${key}` : key)
  }
  if (state !== undefined) walk(state, '')
  return leaves
}

/** Opens the edit feedback for one object. */
export function editable(options: EditFeedbackOptions): EditFeedback {
  return new EditFeedback(options)
}
