// IMP-COR-013: native edits are fenced by the revision they inspected, a
// stale proposal is refused or reconciled by a declared policy and never
// overwrites, a selection says where it went, a derivative publishes only
// against its input generation, and a follower recovers from the owner's
// cursor instead of reading a gap as "no change". Every refusal below has a
// positive control: the same flow, with the fault removed, is accepted.
import { describe, expect, test } from 'bun:test'
import { appDocumentFixture } from '../../../../test/blocks/app-documents'
import { AppDocument } from '../../theorem/apps'
import {
  AppEditRefused,
  appDocumentOwner,
  appRevision,
  documentAppHost,
  documentAppState,
  documentOwnerFeed,
  editAppSource,
} from '../document-app'
import {
  bindEdit,
  editCommitted,
  editReceipt,
  editReceiptIdHolds,
  editReceiptProblem,
  isPlainSuccess,
  readEditReceipt,
  readSelectionRebind,
  selectionRebindProblem,
} from './context'
import type {
  ActorRef,
  EditAndSelectionReceipt,
  EditReceiptParts,
  OwnerEvent,
  SelectionRef,
  SelectorOutcome,
} from './context'
import { digestOf } from './digest'
import { DerivativeFence } from './derivative-fence'
import { OwnerConflict, OwnerRefusal, fenceEdit, stage, stageEffects } from './edit-fence'
import type { EditOwner, OwnerCommit, SelectionRebinder } from './edit-fence'
import { Operations, settleEdit } from './operations'
import { FeedViolation, OwnerFeedFollower } from './owner-feed'
import type { OwnerFeed } from './owner-feed'
import { ARTIFACT_RUNTIME_SCHEMA } from './types'
import type { ArtifactSourceRef, ReferenceLocation, ReferenceResource } from './types'

// ── A stand-in native owner ─────────────────────────────────────────────────
//
// FixtureNativeOwner holds one document of named regions and numbers every
// change on a feed it shares with other documents, so positions are
// increasing and not contiguous, as the real owner's are. It decides a commit
// by the revision it is given and nothing else, and logs each attempt.

interface FixtureEdit {
  set: Record<string, string>
}

const HUMAN: ActorRef = { id: 'person', origin: 'editor' }
const AGENT: ActorRef = { id: 'agent', origin: 'agent', run: 'run-1' }
const FEED = 'fixture'

class FixtureNativeOwner implements EditOwner<FixtureEdit> {
  readonly document: ReferenceResource
  readonly events: Array<OwnerEvent> = []
  readonly attempts: Array<{ expected: number; actor: string }> = []
  /** Runs before each commit decides: a way to put another editor's commit in the race. */
  beforeCommit?: () => Promise<void>
  /** Failures to throw, one per commit attempt, before the commit is decided. */
  readonly failures: Array<Error> = []
  /** When set, a commit waits for it before it is decided. */
  hold?: Promise<void>
  /** Whether a conflict says what the head is, or leaves the fence to ask. */
  conflictsNameTheHead = true
  private position = 1
  private revision = 1
  private readonly regionText = new Map<string, string>()

  constructor(
    readonly id: string,
    regions: Record<string, string>,
  ) {
    this.document = { kind: 'graph-object', objectId: id, objectType: 'document' }
    for (const [name, text] of Object.entries(regions)) this.regionText.set(name, text)
  }

  text(region: string): string | undefined {
    return this.regionText.get(region)
  }

  get currentRevision(): number {
    return this.revision
  }

  private async documentDigest() {
    return digestOf([...this.regionText.entries()].sort(([a], [b]) => a.localeCompare(b)))
  }

  private async at(revision: number): Promise<ReferenceLocation> {
    return {
      resource: this.document,
      revision,
      revisionKind: 'native_document',
      contentDigest: await this.documentDigest(),
    }
  }

  async head() {
    return this.at(this.revision)
  }

  async region(name: string, revision = this.revision): Promise<ReferenceLocation> {
    const text = this.regionText.get(name)
    return {
      resource: this.document,
      revision,
      revisionKind: 'native_document',
      anchor: { kind: 'region', id: name },
      ...(text !== undefined && { contentDigest: await digestOf(text) }),
    }
  }

  async regions(locations: ReadonlyArray<ReferenceLocation>) {
    return Promise.all(
      locations.map(async (location) =>
        location.anchor === undefined
          ? await this.documentDigest()
          : this.regionText.has(location.anchor.id)
            ? await digestOf(this.regionText.get(location.anchor.id))
            : undefined,
      ),
    )
  }

  cursorAt(revision: ReferenceLocation) {
    return { feed: FEED, after: String(revision.revision) }
  }

  /**
   * A change to a document this holder's feed does not deliver: the owner's
   * position moves, and no event with that position is ever sent here.
   */
  otherDocument(): void {
    this.position += 1
  }

  async commit(edit: FixtureEdit, expected: ReferenceLocation, actor: ActorRef): Promise<OwnerCommit> {
    await this.beforeCommit?.()
    await this.hold
    const failure = this.failures.shift()
    if (failure) throw failure
    this.attempts.push({ expected: Number(expected.revision), actor: actor.id })
    if (Number(expected.revision) !== this.revision)
      throw new OwnerConflict(this.conflictsNameTheHead ? await this.head() : undefined)
    for (const [name, text] of Object.entries(edit.set)) this.regionText.set(name, text)
    this.position += 1
    this.revision = this.position
    const revision = await this.at(this.revision)
    const changed = await Promise.all(Object.keys(edit.set).map((name) => this.region(name)))
    const event: OwnerEvent = {
      feed: FEED,
      sequence: String(this.position),
      actor,
      document: this.document,
      revision,
      operation: 'revise',
      changed,
    }
    this.events.push(event)
    return { revision, changed, event }
  }

  feed(): OwnerFeed {
    return {
      feed: FEED,
      read: async (after, limit) => {
        const later = this.events.filter((event) => BigInt(event.sequence) > BigInt(after))
        return { events: later.slice(0, limit), more: later.length > limit }
      },
    }
  }

  /** A person's commit, made through the same owner and the same fence as an agent's. */
  async person(set: Record<string, string>): Promise<EditAndSelectionReceipt> {
    return fenceEdit(this, { actor: HUMAN, edit: { set }, expectedRevision: await this.head() })
  }
}

const documentOf = () =>
  new FixtureNativeOwner('doc-1', { a: 'alpha', b: 'beta', c: 'gamma' })

const cell = (region: string, offset: number): SelectionRef => ({
  schema: 'fixture.cell',
  version: '1',
  value: { region, offset },
})

/** The fixture artifact's own rebinder: it knows what its regions are. */
const fixtureRebinder: SelectionRebinder = ({ from, changed }) => {
  const region = (from.value as { region: string }).region
  const touched = changed.find((location) => location.anchor?.id === region)
  if (!touched) return { outcome: 'preserved', to: [from] }
  if (touched.contentDigest === undefined) return { outcome: 'removed', to: [] }
  return { outcome: 'replaced', to: [cell(region, 0)] }
}

/** A proposal an agent prepared by reading region `a` of the document at its head. */
async function preparedByAgent(owner: FixtureNativeOwner, set: Record<string, string>) {
  const expectedRevision = await owner.head()
  return {
    actor: AGENT,
    edit: { set },
    expectedRevision,
    selection: cell('a', 3),
    reads: [await owner.region('a')],
  }
}

const refusalOf = (receipt: EditAndSelectionReceipt) =>
  receipt.disposition.kind === 'rejected' ? receipt.disposition.refusal.code : undefined

// ── AT-COR-013-01: a stale proposal is never a silent overwrite ─────────────

describe('AT-COR-013-01 an agent prepares an edit, a person changes the document, the stale proposal is submitted', () => {
  test('control: with nobody in between, the proposal is applied on the revision it inspected', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    const receipt = await fenceEdit(owner, proposal)
    expect(receipt.disposition).toEqual({ kind: 'applied' })
    expect(receipt.expectedRevision.revision).toBe(1)
    expect(receipt.headRevision.revision).toBe(1)
    expect(receipt.resultingRevision?.revision).toBe(2)
    expect(owner.text('a')).toBe('agent text')
    // The owner was asked once, against the inspected revision.
    expect(owner.attempts).toEqual([{ expected: 1, actor: 'agent' }])
    // The document did not move under the selection but the edit did: with no rebinder it says so.
    expect(receipt.selection?.outcome).toBe('ambiguous')
    expect(receipt.selection?.basis).toBe('undeclared')
  })

  test('with no reconciliation declared, the stale proposal is refused and the person\'s edit stands', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    await owner.person({ c: 'person text' })
    const receipt = await fenceEdit(owner, proposal)
    expect(refusalOf(receipt)).toBe('revision_conflict')
    expect(editCommitted(receipt)).toBe(false)
    expect(receipt.resultingRevision).toBeUndefined()
    expect(receipt.expectedRevision.revision).toBe(1)
    expect(receipt.headRevision.revision).toBe(2)
    expect(owner.text('a')).toBe('alpha')
    expect(owner.text('c')).toBe('person text')
    // One attempt for the person, one for the agent, and the agent's named the revision it inspected.
    expect(owner.attempts.map((attempt) => attempt.expected)).toEqual([1, 1])
  })

  test('a declared read-set reconciliation lands the edit on the newer revision when the regions it read are untouched', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    await owner.person({ c: 'person text' })
    const receipt = await fenceEdit(owner, { ...proposal, reconcile: 'read_set_untouched' })
    expect(receipt.disposition).toEqual({ kind: 'reconciled', policy: 'read_set_untouched' })
    expect(owner.text('a')).toBe('agent text')
    expect(owner.text('c')).toBe('person text')
    expect(receipt.expectedRevision.revision).toBe(1)
    expect(receipt.headRevision.revision).toBe(2)
    expect(receipt.resultingRevision?.revision).toBe(3)
    // The first attempt used the inspected revision; only after the owner said it had moved was the head used.
    expect(owner.attempts.map((attempt) => attempt.expected)).toEqual([1, 1, 2])
  })

  test('the reconciliation refuses, naming what changed, when the person changed a region the proposal read', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    await owner.person({ a: 'person rewrote alpha' })
    const receipt = await fenceEdit(owner, { ...proposal, reconcile: 'read_set_untouched' })
    expect(refusalOf(receipt)).toBe('read_set_changed')
    expect(owner.text('a')).toBe('person rewrote alpha')
    expect(receipt.changed).toHaveLength(1)
    expect(receipt.changed[0]?.anchor).toEqual({ kind: 'region', id: 'a' })
    expect(receipt.changed[0]?.revision).toBe(2)
    expect(receipt.changed[0]?.contentDigest).toBe(await digestOf('person rewrote alpha'))
    // The owner decided once for the person and once for the agent: the stale proposal was never retried.
    expect(owner.attempts).toHaveLength(2)
  })

  test('a region that is gone from the head is named as changed, with no digest', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    await owner.person({ c: 'person text' })
    // The owner no longer has the region the proposal read.
    owner.regions = async (locations) => locations.map(() => undefined)
    const receipt = await fenceEdit(owner, { ...proposal, reconcile: 'read_set_untouched' })
    expect(refusalOf(receipt)).toBe('read_set_changed')
    expect(receipt.changed[0]?.anchor).toEqual({ kind: 'region', id: 'a' })
    expect(receipt.changed[0]?.contentDigest).toBeUndefined()
    expect(owner.text('a')).toBe('alpha')
  })

  test('a conflict that does not name the head is resolved by asking the owner for it', async () => {
    const owner = documentOf()
    owner.conflictsNameTheHead = false
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    await owner.person({ c: 'person text' })
    const receipt = await fenceEdit(owner, { ...proposal, reconcile: 'read_set_untouched' })
    expect(receipt.disposition.kind).toBe('reconciled')
    expect(receipt.headRevision.revision).toBe(2)
  })

  test('a third editor racing the reconciliation is judged again, and a document that keeps moving is refused', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    await owner.person({ c: 'one' })
    // Between the check and each commit, someone else commits to another region.
    let races = 1
    owner.beforeCommit = async () => {
      if (races-- > 0) {
        owner.beforeCommit = undefined
        await owner.person({ b: 'raced' })
      }
    }
    const raced = await fenceEdit(owner, { ...proposal, reconcile: 'read_set_untouched' })
    expect(raced.disposition.kind).toBe('reconciled')
    expect(owner.text('b')).toBe('raced')
    expect(owner.text('a')).toBe('agent text')

    const busy = documentOf()
    const stale = await preparedByAgent(busy, { a: 'agent text' })
    await busy.person({ c: 'one' })
    busy.beforeCommit = async () => {
      const set = { c: `moved ${busy.currentRevision}` }
      const { beforeCommit } = busy
      busy.beforeCommit = undefined
      await fenceEdit(busy, { actor: HUMAN, edit: { set }, expectedRevision: await busy.head() })
      busy.beforeCommit = beforeCommit
    }
    const refused = await fenceEdit(busy, { ...stale, reconcile: 'read_set_untouched' })
    expect(refusalOf(refused)).toBe('revision_conflict')
    expect(busy.text('a')).toBe('alpha')
  })

  test('the owner\'s own refusal is a receipt; a failure that may have committed is thrown, not turned into a refusal', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    owner.failures.push(new OwnerRefusal('This document is read-only'))
    const refused = await fenceEdit(owner, proposal)
    expect(refusalOf(refused)).toBe('owner_refused')
    expect(refused.disposition.kind === 'rejected' && refused.disposition.refusal.detail).toBe(
      'This document is read-only',
    )
    owner.failures.push(new Error('connection reset'))
    await expect(fenceEdit(owner, proposal)).rejects.toThrow('connection reset')
    // Control: with no fault the same proposal is applied.
    expect((await fenceEdit(owner, proposal)).disposition.kind).toBe('applied')
  })

  test('fenceEdit forwards a caller-owned idempotencyKey to owner.commit and rejects blank keys', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    const seenKeys: Array<string | undefined> = []
    const tracked: EditOwner<FixtureEdit> = {
      document: owner.document,
      head: () => owner.head(),
      regions: (locations) => owner.regions(locations),
      cursorAt: (revision) => owner.cursorAt(revision),
      commit: (edit, expected, actor, options) => {
        seenKeys.push(options?.idempotencyKey)
        return owner.commit(edit, expected, actor)
      },
    }
    await expect(
      fenceEdit(tracked, { ...proposal, idempotencyKey: '   ' }),
    ).rejects.toThrow('idempotency key must not be empty')
    expect(seenKeys).toEqual([])
    const receipt = await fenceEdit(tracked, { ...proposal, idempotencyKey: '  op-fence-key-1  ' })
    expect(receipt.disposition.kind).toBe('applied')
    expect(seenKeys).toEqual(['op-fence-key-1'])
  })

  test('a proposal that is not bound to a pinned native revision of the document is not a proposal', async () => {
    const owner = documentOf()
    const proposal = await preparedByAgent(owner, { a: 'agent text' })
    const { revision: _revision, revisionKind: _kind, ...floating } = proposal.expectedRevision
    await expect(fenceEdit(owner, { ...proposal, expectedRevision: floating })).rejects.toThrow('does not pin')
    const { revision: _unnumbered, ...unnumbered } = proposal.expectedRevision
    await expect(fenceEdit(owner, { ...proposal, expectedRevision: unnumbered })).rejects.toThrow('not bound to a revision')
    const other = { ...proposal.expectedRevision, resource: { ...owner.document, objectId: 'doc-2' } as ReferenceResource }
    await expect(fenceEdit(owner, { ...proposal, expectedRevision: other })).rejects.toThrow('another document')
    await expect(fenceEdit(owner, { ...proposal, reconcile: 'read_set_untouched', reads: [] })).rejects.toThrow(
      'needs the regions',
    )
    const { contentDigest: _digest, ...undigested } = proposal.reads[0]!
    await expect(
      fenceEdit(owner, { ...proposal, reconcile: 'read_set_untouched', reads: [undigested] }),
    ).rejects.toThrow('digest')
    expect(owner.attempts).toEqual([])
    expect((await fenceEdit(owner, proposal)).disposition.kind).toBe('applied')
  })

  describe('the selection is refreshed, and ambiguous topology is visible', () => {
    test('with no rebinder a moved document leaves the selection ambiguous, never preserved', async () => {
      const owner = documentOf()
      const proposal = await preparedByAgent(owner, { a: 'agent text' })
      await owner.person({ c: 'person text' })
      const receipt = await fenceEdit(owner, proposal)
      expect(receipt.selection?.outcome).toBe('ambiguous')
      expect(receipt.selection?.basis).toBe('undeclared')
      expect(receipt.selection?.reason).toContain('revision 1 to 2')
      expect(receipt.selection?.reason).toContain('fixture.cell')
      expect(receipt.selection?.from).toEqual(cell('a', 3))
    })

    test('the artifact\'s rebinder says preserved, replaced, split, removed or ambiguous, and the host carries it', async () => {
      const outcomes: Array<[SelectorOutcome, SelectionRebinder]> = [
        ['preserved', ({ from }) => ({ outcome: 'preserved', to: [from] })],
        ['replaced', () => ({ outcome: 'replaced', to: [cell('a', 0)] })],
        ['split', () => ({ outcome: 'split', to: [cell('a1', 0), cell('a2', 0)] })],
        ['removed', () => ({ outcome: 'removed', to: [] })],
        [
          'ambiguous',
          () => ({ outcome: 'ambiguous', to: [cell('a', 0), cell('b', 0)], reason: 'a and b were merged' }),
        ],
      ]
      for (const [outcome, rebind] of outcomes) {
        const owner = documentOf()
        const proposal = await preparedByAgent(owner, { a: 'agent text' })
        await owner.person({ c: 'person text' })
        const receipt = await fenceEdit(owner, { ...proposal, rebind })
        expect(receipt.selection?.outcome).toBe(outcome)
        expect(receipt.selection?.basis).toBe('domain')
        expect(selectionRebindProblem(receipt.selection!)).toBeUndefined()
      }
    })

    test('an ambiguous answer keeps its candidates and its reason', async () => {
      const owner = documentOf()
      const proposal = await preparedByAgent(owner, { a: 'agent text' })
      await owner.person({ a: 'person rewrote alpha' })
      const receipt = await fenceEdit(owner, {
        ...proposal,
        reconcile: 'read_set_untouched',
        rebind: ({ from, changed }) => ({
          outcome: 'ambiguous',
          to: [from, cell('b', 0)],
          reason: `${changed.length} region(s) of the selection's cell changed under it`,
        }),
      })
      expect(receipt.selection?.to).toHaveLength(2)
      expect(receipt.selection?.reason).toBe("1 region(s) of the selection's cell changed under it")
      expect(refusalOf(receipt)).toBe('read_set_changed')
    })

    test('a rebinder that sees what moved places the selection from the regions that changed', async () => {
      const owner = documentOf()
      const proposal = await preparedByAgent(owner, { a: 'agent text' })
      await owner.person({ a: 'person rewrote alpha' })
      const refused = await fenceEdit(owner, {
        ...proposal,
        reconcile: 'read_set_untouched',
        rebind: fixtureRebinder,
      })
      expect(refused.selection).toMatchObject({ outcome: 'replaced', basis: 'domain' })
      const untouched = documentOf()
      const stale = await preparedByAgent(untouched, { a: 'agent text' })
      await untouched.person({ c: 'person text' })
      const landed = await fenceEdit(untouched, { ...stale, reconcile: 'read_set_untouched', rebind: fixtureRebinder })
      // The edit changed region a itself, so the selection in it is replaced, not preserved.
      expect(landed.selection).toMatchObject({ outcome: 'replaced', basis: 'domain' })
    })

    test('a rebinder that throws or contradicts itself leaves the selection ambiguous with the reason', async () => {
      const owner = documentOf()
      const proposal = await preparedByAgent(owner, { a: 'agent text' })
      await owner.person({ c: 'person text' })
      const threw = await fenceEdit(owner, {
        ...proposal,
        rebind: () => {
          throw new Error('no map for this schema')
        },
      })
      expect(threw.selection?.outcome).toBe('ambiguous')
      expect(threw.selection?.reason).toContain('no map for this schema')
      const lied = await fenceEdit(owner, {
        ...proposal,
        rebind: () => ({ outcome: 'preserved', to: [cell('elsewhere', 9)] }),
      })
      expect(lied.selection?.outcome).toBe('ambiguous')
      expect(lied.selection?.reason).toContain('refused')
    })

    test('control: a document that did not move leaves the selection preserved, unmoved', async () => {
      const owner = documentOf()
      owner.failures.push(new OwnerRefusal('read-only'))
      const proposal = await preparedByAgent(owner, { a: 'agent text' })
      const receipt = await fenceEdit(owner, proposal)
      expect(refusalOf(receipt)).toBe('owner_refused')
      expect(receipt.selection).toEqual({ outcome: 'preserved', basis: 'unmoved', from: cell('a', 3), to: [cell('a', 3)] })
    })
  })

  describe('the receipt cannot say what did not happen', () => {
    const base = async (): Promise<EditReceiptParts> => {
      const owner = documentOf()
      const { schema: _schema, id: _id, ...parts } = await fenceEdit(owner, await preparedByAgent(owner, { a: 'agent text' }))
      return parts
    }
    const stale = async (): Promise<EditReceiptParts> => {
      const owner = documentOf()
      const proposal = await preparedByAgent(owner, { a: 'agent text' })
      await owner.person({ c: 'person text' })
      const { schema: _schema, id: _id, ...parts } = await fenceEdit(owner, proposal)
      return parts
    }

    test('control: what the fence produces passes, and survives a JSON round trip with its id', async () => {
      const owner = documentOf()
      const receipt = await fenceEdit(owner, await preparedByAgent(owner, { a: 'agent text' }))
      expect(editReceiptProblem((({ schema: _s, id: _i, ...parts }) => parts)(receipt))).toBeUndefined()
      const read = readEditReceipt(JSON.parse(JSON.stringify(receipt)))
      expect(read).toEqual(receipt)
      expect(await editReceiptIdHolds(receipt)).toBe(true)
      expect(receipt.schema).toBe(ARTIFACT_RUNTIME_SCHEMA)
    })

    test('an edit cannot be edited from refused to applied under the same id', async () => {
      const owner = documentOf()
      const proposal = await preparedByAgent(owner, { a: 'agent text' })
      await owner.person({ c: 'person text' })
      const refused = await fenceEdit(owner, proposal)
      const forged = { ...refused, disposition: { kind: 'applied' as const } }
      expect(await editReceiptIdHolds(forged)).toBe(false)
      // And the forgery does not read back: applied on a moved head, with no revision made.
      expect(readEditReceipt(JSON.parse(JSON.stringify(forged)))).toBeUndefined()
    })

    test('contradictions are refused', async () => {
      const applied = await base()
      const refused = await stale()
      const moved = refused.headRevision
      const cases: Array<[string, EditReceiptParts, string]> = [
        ['an application on a head it did not expect', { ...applied, headRevision: moved }, 'a moved head is reconciled'],
        ['an application with no revision made', (({ resultingRevision: _r, ...rest }) => rest)(applied), 'names the revision it made'],
        ['a refusal that made a revision', { ...refused, resultingRevision: applied.resultingRevision }, 'made no revision'],
        ['an event for an edit that was not committed', { ...refused, event: applied.event }, 'only a committed edit has an owner event'],
        [
          'a committed edit that changed nothing it can name',
          { ...applied, changed: [] },
          'names the references it changed',
        ],
        [
          'an event whose cursor resumes after it',
          { ...applied, cursor: { feed: FEED, after: applied.event!.sequence } },
          'resumes after the event',
        ],
        [
          'a reconciliation of a head that did not move',
          { ...applied, disposition: { kind: 'reconciled', policy: 'read_set_untouched' } },
          'whose expected revision had moved',
        ],
        [
          'an unmoved selection in a document that moved',
          { ...refused, selection: { outcome: 'preserved', basis: 'unmoved', from: cell('a', 3), to: [cell('a', 3)] } },
          'unmoved only when the document did not move',
        ],
        [
          'a preserved selection with nobody to say so',
          { ...refused, selection: { outcome: 'preserved', basis: 'undeclared', from: cell('a', 3), to: [cell('a', 3)] } },
          'can only say ambiguous',
        ],
        [
          'a revision conflict on a head that did not move',
          { ...applied, resultingRevision: undefined, event: undefined, disposition: { kind: 'rejected', refusal: { code: 'revision_conflict', detail: 'x' } } },
          'means the head moved',
        ],
      ]
      for (const [what, parts, problem] of cases) {
        const text = editReceiptProblem(parts)
        expect([what, text]).toEqual([what, expect.stringContaining(problem)])
        await expect(editReceipt(parts)).rejects.toThrow('refused')
      }
    })

    test('a selection rebinding says exactly what each outcome means', () => {
      const from = cell('a', 3)
      const ok = (outcome: 'preserved' | 'replaced' | 'split' | 'removed' | 'ambiguous', to: Array<SelectionRef>, reason?: string) => ({
        outcome,
        basis: 'domain' as const,
        from,
        to,
        ...(reason && { reason }),
      })
      expect(selectionRebindProblem(ok('preserved', [from]))).toBeUndefined()
      expect(selectionRebindProblem(ok('replaced', [cell('a', 0)]))).toBeUndefined()
      expect(selectionRebindProblem(ok('split', [cell('a', 0), cell('a', 1)]))).toBeUndefined()
      expect(selectionRebindProblem(ok('removed', []))).toBeUndefined()
      expect(selectionRebindProblem(ok('ambiguous', [], 'why'))).toBeUndefined()
      expect(selectionRebindProblem(ok('preserved', [cell('a', 0)]))).toContain('exactly')
      expect(selectionRebindProblem(ok('replaced', [from]))).toContain('different')
      expect(selectionRebindProblem(ok('split', [cell('a', 0)]))).toContain('at least two')
      expect(selectionRebindProblem(ok('removed', [cell('a', 0)]))).toContain('no selection')
      expect(selectionRebindProblem(ok('ambiguous', []))).toContain('says why')
      expect(readSelectionRebind(JSON.parse(JSON.stringify(ok('split', [cell('a', 0), cell('a', 1)]))))).toBeDefined()
      expect(readSelectionRebind({ ...ok('preserved', [from]), extra: 1 })).toBeUndefined()
    })
  })

  describe('an operation that edits a document is bound to the revision it inspected', () => {
    const source: ArtifactSourceRef = { kind: 'document', documentId: 'app-1', position: '1', contentDigest: 'c1' }
    const document: ReferenceResource = { kind: 'graph-object', objectId: 'doc-1', objectType: 'document' }
    const pinned = (revision: number): ReferenceLocation => ({
      resource: document,
      revision,
      revisionKind: 'native_document',
      contentDigest: `sha256:${String(revision).padStart(64, '0')}`,
    })
    const define = (operations: Operations, count: { runs: number }) => {
      for (const name of ['set-cell', 'read-cell'])
        operations.define({
          name,
          version: '1',
          summary: name,
          input: {},
          output: {},
          reproducibility: 'deterministic',
          recovery: ['rerun'],
          ...(name === 'set-cell' && { edit: { document, reconcile: 'read_set_untouched' as const } }),
          run: (input: unknown) => {
            count.runs++
            return { echoed: input }
          },
        })
    }

    test('it refuses to run without the revision it inspected, and a plain operation refuses one', async () => {
      const operations = new Operations({ source })
      define(operations, { runs: 0 })
      await expect(operations.invoke('set-cell', { cell: 'a1' })).rejects.toThrow('inspected')
      await expect(operations.invoke('read-cell', { cell: 'a1' }, { expectedRevision: pinned(1) })).rejects.toThrow(
        'does not edit a document',
      )
      expect((await operations.invoke('read-cell', { cell: 'a1' })).reused).toBe(false)
      const { revisionKind: _kind, ...unkinded } = pinned(1)
      await expect(operations.invoke('set-cell', {}, { expectedRevision: unkinded })).rejects.toThrow('does not pin')
      await expect(
        operations.invoke('set-cell', {}, { expectedRevision: { ...pinned(1), resource: { ...document, objectId: 'other' } } }),
      ).rejects.toThrow('another document')
    })

    test('a deterministic read is reused; the same edit asked twice is two proposals, each run', async () => {
      const operations = new Operations({ source })
      const count = { runs: 0 }
      define(operations, count)
      await operations.invoke('read-cell', { cell: 'a1' })
      expect((await operations.invoke('read-cell', { cell: 'a1' })).reused).toBe(true)
      expect(count.runs).toBe(1)
      const first = await operations.invoke('set-cell', { cell: 'a1' }, { expectedRevision: pinned(1) })
      const second = await operations.invoke('set-cell', { cell: 'a1' }, { expectedRevision: pinned(1) })
      expect([first.reused, second.reused]).toEqual([false, false])
      expect(count.runs).toBe(3)
      expect(first.edit?.expectedRevision.revision).toBe(1)
      expect(first.edit?.reconcile).toBe('read_set_untouched')
    })

    test('the proposal is another result against another revision or selector', async () => {
      const operations = new Operations({ source })
      define(operations, { runs: 0 })
      const a = await operations.invoke('set-cell', { cell: 'a1' }, { expectedRevision: pinned(1), selection: cell('a', 1) })
      const b = await operations.invoke('set-cell', { cell: 'a1' }, { expectedRevision: pinned(2), selection: cell('a', 1) })
      const c = await operations.invoke('set-cell', { cell: 'a1' }, { expectedRevision: pinned(1), selection: cell('a', 2) })
      const again = await operations.invoke('set-cell', { cell: 'a1' }, { expectedRevision: pinned(1), selection: cell('a', 1) })
      expect(new Set([a.result.id, b.result.id, c.result.id]).size).toBe(3)
      expect(again.result.id).toBe(a.result.id)
      expect(a.edit?.selection).toEqual(cell('a', 1))
      expect(await operations.explain('set-cell', { cell: 'a1' }, a.result)).toEqual({ reusable: false, changed: ['edit'] })
    })

    test('a receipt settles the proposal it answers, and a refusal leaves the output only proposed', async () => {
      const owner = documentOf()
      const operations = new Operations({ source })
      const edit = { document: owner.document, reconcile: 'read_set_untouched' as const }
      operations.define({
        name: 'set-a',
        version: '1',
        summary: 'set region a',
        input: {},
        output: {},
        reproducibility: 'recorded',
        recovery: ['reopen'],
        edit,
        run: (input: unknown) => input,
      })
      const expectedRevision = await owner.head()
      const invocation = await operations.invoke('set-a', { set: { a: 'op text' } }, { expectedRevision })
      const receipt = await fenceEdit(owner, {
        actor: AGENT,
        edit: invocation.output as FixtureEdit,
        expectedRevision,
        reads: [await owner.region('a')],
        reconcile: 'read_set_untouched',
      })
      const settled = settleEdit(invocation, receipt)
      expect(settled.committed).toBe(true)
      expect(settled.committed && settled.output).toEqual({ set: { a: 'op text' } })
      expect(settled.committed && settled.result.id).toBe(invocation.result.id)

      // A later proposal, inspected at the new head; a person changes what it read before it is submitted.
      const later = await owner.head()
      const laterReads = [await owner.region('a')]
      const late = await operations.invoke('set-a', { set: { a: 'late' } }, { expectedRevision: later })
      await owner.person({ a: 'person text' })
      const refused = await fenceEdit(owner, {
        actor: AGENT,
        edit: late.output as FixtureEdit,
        expectedRevision: later,
        reads: laterReads,
        reconcile: 'read_set_untouched',
      })
      expect(refusalOf(refused)).toBe('read_set_changed')
      const unsettled = settleEdit(late, refused)
      expect(unsettled.committed).toBe(false)
      // The output stays what it was, a proposal; it is not offered as a result of the document.
      expect(!unsettled.committed && unsettled.proposed).toBe(late)
      expect('output' in unsettled).toBe(false)
      expect(owner.text('a')).toBe('person text')
    })

    test('a receipt for another document, another revision, or a reconciliation the operation never declared is refused', async () => {
      const owner = documentOf()
      const operations = new Operations({ source })
      operations.define({
        name: 'set-strict',
        version: '1',
        summary: 'an edit that declares no reconciliation',
        input: {},
        output: {},
        reproducibility: 'recorded',
        recovery: ['reopen'],
        edit: { document: owner.document },
        run: (input: unknown) => input,
      })
      const expectedRevision = await owner.head()
      const invocation = await operations.invoke('set-strict', { set: { a: 'x' } }, { expectedRevision })
      await owner.person({ c: 'person text' })
      const reconciled = await fenceEdit(owner, {
        actor: AGENT,
        edit: { set: { a: 'x' } },
        expectedRevision,
        reads: [await owner.region('a')],
        reconcile: 'read_set_untouched',
      })
      expect(reconciled.disposition.kind).toBe('reconciled')
      expect(() => settleEdit(invocation, reconciled)).toThrow('declared none')
      // Control: an operation that declared the policy accepts the same receipt.
      operations.define({
        name: 'set-declared',
        version: '1',
        summary: 'an edit that declares it',
        input: {},
        output: {},
        reproducibility: 'recorded',
        recovery: ['reopen'],
        edit: { document: owner.document, reconcile: 'read_set_untouched' },
        run: (input: unknown) => input,
      })
      const declared = await operations.invoke('set-declared', { set: { a: 'x' } }, { expectedRevision })
      expect(settleEdit(declared, reconciled).committed).toBe(true)
      // Another expected revision, and another document.
      const later = await operations.invoke('set-declared', { set: { a: 'x' } }, { expectedRevision: await owner.head() })
      expect(() => settleEdit(later, reconciled)).toThrow('another revision')
      const elsewhere = new FixtureNativeOwner('doc-2', { a: 'alpha' })
      const foreign = await fenceEdit(elsewhere, await preparedByAgent(elsewhere, { a: 'y' }))
      expect(() => settleEdit(declared, foreign)).toThrow('another document')
      expect(() => settleEdit({ output: 1, result: declared.result, reused: false }, reconciled)).toThrow('proposed no edit')
    })

    test('bindEdit refuses a selection too large to carry', () => {
      const huge: SelectionRef = { schema: 'fixture.cell', version: '1', value: 'x'.repeat(3000) }
      expect(() => bindEdit({ document }, pinned(1), huge)).toThrow('larger than 2 KB')
      expect(bindEdit({ document }, pinned(1), cell('a', 1)).reconcile).toBe('none')
    })
  })
})

// ── Staged effects across owners ────────────────────────────────────────────

describe('staged effects across owners are never claimed atomic', () => {
  const stageOn = async (owner: FixtureNativeOwner, set: Record<string, string>, undo?: Record<string, string>) =>
    stage(
      owner,
      { actor: AGENT, edit: { set }, expectedRevision: await owner.head() },
      undo && (() => ({ actor: AGENT, edit: { set: undo } })),
    )

  test('control: every stage commits', async () => {
    const first = documentOf()
    const second = new FixtureNativeOwner('doc-2', { a: 'one' })
    const staged = await stageEffects([await stageOn(first, { a: 'x' }, { a: 'alpha' }), await stageOn(second, { a: 'y' }, { a: 'one' })])
    expect(staged.status).toBe('committed')
    expect(staged.atomic).toBe(false)
    expect(staged.stages.map((one) => one.receipt.boundary.kind)).toEqual(['staged', 'staged'])
    expect(staged.stages.map((one) => one.receipt.disposition.kind)).toEqual(['applied', 'applied'])
    expect(staged.notAttempted).toBe(0)
  })

  test('a refused later stage compensates the earlier one, and both receipts are kept', async () => {
    const first = documentOf()
    const second = new FixtureNativeOwner('doc-2', { a: 'one' })
    const plan = [await stageOn(first, { a: 'x' }, { a: 'alpha' }), await stageOn(second, { a: 'y' }, { a: 'one' })]
    await second.person({ a: 'person got there first' })
    const staged = await stageEffects(plan)
    expect(staged.status).toBe('compensated')
    expect(staged.atomic).toBe(false)
    expect(first.text('a')).toBe('alpha')
    expect(second.text('a')).toBe('person got there first')
    expect(refusalOf(staged.stages[1]!.receipt)).toBe('revision_conflict')
    expect(staged.stages[0]!.receipt.disposition.kind).toBe('applied')
    expect(staged.stages[0]!.compensation?.disposition.kind).toBe('applied')
    expect(staged.stages[0]!.compensation?.expectedRevision.revision).toBe(staged.stages[0]!.receipt.resultingRevision?.revision)
  })

  test('the first stage refused means nothing was done', async () => {
    const first = documentOf()
    const second = new FixtureNativeOwner('doc-2', { a: 'one' })
    const plan = [await stageOn(first, { a: 'x' }), await stageOn(second, { a: 'y' })]
    await first.person({ c: 'person' })
    const staged = await stageEffects(plan)
    expect(staged.status).toBe('rejected')
    expect(staged.notAttempted).toBe(1)
    expect(second.text('a')).toBe('one')
  })

  test('a stage with no counter-edit, or one a person got in front of, leaves the group partially applied', async () => {
    const first = documentOf()
    const second = new FixtureNativeOwner('doc-2', { a: 'one' })
    const plan = [await stageOn(first, { a: 'x' }), await stageOn(second, { a: 'y' })]
    await second.person({ a: 'person' })
    const noUndo = await stageEffects(plan)
    expect(noUndo.status).toBe('partially_applied')
    expect(first.text('a')).toBe('x')

    const third = documentOf()
    const fourth = new FixtureNativeOwner('doc-4', { a: 'one' })
    const guarded = [await stageOn(third, { a: 'x' }, { a: 'alpha' }), await stageOn(fourth, { a: 'y' }, { a: 'one' })]
    await fourth.person({ a: 'person' })
    // A person edits the first stage's document after it committed, before the unwind.
    fourth.beforeCommit = async () => {
      fourth.beforeCommit = undefined
      await third.person({ a: 'person edited the staged region' })
    }
    const unwound = await stageEffects(guarded)
    expect(unwound.status).toBe('partially_applied')
    expect(refusalOf(unwound.stages[0]!.compensation!)).toBe('revision_conflict')
    // The compensation did not overwrite the person.
    expect(third.text('a')).toBe('person edited the staged region')
  })

  test('a stage whose outcome is unknown is not compensated around', async () => {
    const first = documentOf()
    const second = new FixtureNativeOwner('doc-2', { a: 'one' })
    const plan = [await stageOn(first, { a: 'x' }, { a: 'alpha' }), await stageOn(second, { a: 'y' }, { a: 'one' })]
    second.failures.push(new Error('connection reset'))
    const staged = await stageEffects(plan)
    expect(staged.status).toBe('partially_applied')
    expect(staged.unresolved).toEqual({ stage: 1, detail: 'connection reset' })
    expect(staged.stages[0]!.compensation).toBeUndefined()
    expect(first.text('a')).toBe('x')
  })
})

// ── AT-COR-013-02: a cancelled derivative, and a follower that missed events ─

describe('AT-COR-013-02 cancel a generation halfway, reconnect after missing collaboration events', () => {
  const produces: ArtifactSourceRef = { kind: 'document', documentId: 'app-1', position: '1', contentDigest: 'c1' }
  const begin = async (fence: DerivativeFence, owner: FixtureNativeOwner) =>
    fence.begin({
      actor: AGENT,
      base: await owner.head(),
      inputs: [await owner.region('a')],
      produces: { source: produces },
      scope: 'region a, rewritten in full',
    })

  test('control: a run that finishes publishes one owner commit', async () => {
    const owner = documentOf()
    const run = await begin(new DerivativeFence(), owner)
    run.record('half')
    const receipt = await run.publish(owner, { edit: { set: { a: 'finished' } } })
    expect(receipt.disposition.kind).toBe('applied')
    expect(run.state).toBe('published')
    expect(owner.text('a')).toBe('finished')
  })

  test('a run cancelled halfway writes nothing; what it had is kept as a marked partial result', async () => {
    const owner = documentOf()
    const run = await begin(new DerivativeFence(), owner)
    expect(run.record('first half of the rewrite')).toBe(true)
    expect(run.cancel('the person pressed stop')).toEqual({ kind: 'cancelled' })
    expect(run.signal.aborted).toBe(true)
    expect(run.record('second half')).toBe(false)
    // Nothing reached the owner, and no region holds any of it.
    expect(owner.attempts).toEqual([])
    expect(owner.currentRevision).toBe(1)
    expect(['a', 'b', 'c'].map((region) => owner.text(region))).toEqual(['alpha', 'beta', 'gamma'])

    const kept = await run.retainPartial(owner)
    expect(kept.disposition.kind).toBe('partial')
    if (kept.disposition.kind !== 'partial') throw new Error('unreachable')
    const { result } = kept.disposition
    expect(result.semantics).toMatchObject({
      lifecycle: 'partially_completed',
      coverage: { kind: 'partial', scope: 'region a, rewritten in full', reason: 'the person pressed stop' },
      termination: { kind: 'cancelled' },
    })
    expect(isPlainSuccess(result.semantics!)).toBe(false)
    expect(kept.resultingRevision).toBeUndefined()
    expect(kept.changed).toEqual([])
    expect(kept.headRevision.revision).toBe(1)
    expect(result.content).toBe(await digestOf('first half of the rewrite'))
    expect(owner.attempts).toEqual([])
    // It reads back as the partial receipt it is.
    expect(readEditReceipt(JSON.parse(JSON.stringify(kept)))).toEqual(kept)
  })

  test('a cancelled run cannot publish afterwards, and says why in a receipt', async () => {
    const owner = documentOf()
    const run = await begin(new DerivativeFence(), owner)
    run.cancel('stopped')
    const receipt = await run.publish(owner, { edit: { set: { a: 'late write' } } })
    expect(refusalOf(receipt)).toBe('cancelled')
    expect(owner.attempts).toEqual([])
    expect(owner.text('a')).toBe('alpha')
  })

  test('retaining a partial needs a stopped run, and a run that produced nothing has nothing to retain', async () => {
    const owner = documentOf()
    const running = await begin(new DerivativeFence(), owner)
    await expect(running.retainPartial(owner)).rejects.toThrow('cancelled or superseded')
    running.cancel('stopped before it made anything')
    expect(refusalOf(await running.retainPartial(owner))).toBe('cancelled')
  })

  test('cancelling while the owner commit is in flight is too late, and the receipt says what the owner did', async () => {
    const owner = documentOf()
    let release!: () => void
    owner.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const run = await begin(new DerivativeFence(), owner)
    const publishing = run.publish(owner, { edit: { set: { a: 'finished' } } })
    const outcome = run.cancel('too late')
    expect(outcome.kind).toBe('too_late')
    expect(run.state).toBe('publishing')
    release()
    const receipt = await publishing
    expect(receipt.disposition.kind).toBe('applied')
    expect(outcome.kind === 'too_late' && (await outcome.publication).id).toBe(receipt.id)
    expect(run.state).toBe('published')
    expect(run.cancel('again')).toEqual({ kind: 'finished', state: 'published' })
  })

  test('a person changing what the run read supersedes its generation; changing something else does not', async () => {
    const stale = documentOf()
    const run = await begin(new DerivativeFence(), stale)
    await stale.person({ a: 'person rewrote the input' })
    const refused = await run.publish(stale, { edit: { set: { a: 'derived from the old input' } } })
    expect(refusalOf(refused)).toBe('generation_superseded')
    expect(run.state).toBe('superseded')
    expect(stale.text('a')).toBe('person rewrote the input')
    expect(refused.changed[0]?.anchor).toEqual({ kind: 'region', id: 'a' })
    // Nothing the run made is published: it is a result for the old generation only.
    await expect(run.publish(stale, { edit: { set: { a: 'again' } } }).then((receipt) => receipt)).resolves.toMatchObject({
      disposition: { kind: 'rejected', refusal: { code: 'generation_superseded' } },
    })

    const fresh = documentOf()
    const fine = await begin(new DerivativeFence(), fresh)
    await fresh.person({ c: 'something the run never read' })
    const landed = await fine.publish(fresh, { edit: { set: { a: 'derived' } } })
    expect(landed.disposition).toEqual({ kind: 'reconciled', policy: 'read_set_untouched' })
    expect(fresh.text('c')).toBe('something the run never read')
    expect(fresh.text('a')).toBe('derived')
  })

  test('a newer run for the same document supersedes the older one, whose signal aborts', async () => {
    const owner = documentOf()
    const fence = new DerivativeFence()
    const older = await begin(fence, owner)
    older.record('older draft')
    const newer = await begin(fence, owner)
    expect(newer.epoch).toBe(older.epoch + 1)
    expect(older.state).toBe('superseded')
    expect(older.signal.aborted).toBe(true)
    expect(refusalOf(await older.publish(owner, { edit: { set: { a: 'older' } } }))).toBe('generation_superseded')
    expect(owner.attempts).toEqual([])
    const kept = await older.retainPartial(owner)
    expect(kept.disposition.kind).toBe('partial')
    expect((await newer.publish(owner, { edit: { set: { a: 'newer' } } })).disposition.kind).toBe('applied')
    expect(owner.text('a')).toBe('newer')
  })

  test('a publication that threw may have landed: the run says so and refuses to publish again', async () => {
    const owner = documentOf()
    const run = await begin(new DerivativeFence(), owner)
    owner.failures.push(new Error('connection reset'))
    await expect(run.publish(owner, { edit: { set: { a: 'finished' } } })).rejects.toThrow('connection reset')
    expect(run.state).toBe('effect_unknown')
    await expect(run.publish(owner, { edit: { set: { a: 'finished' } } })).rejects.toThrow('not known')
  })

  test('a derivative that reads nothing, or reads another document, is not a derivative', async () => {
    const owner = documentOf()
    const fence = new DerivativeFence()
    const base = await owner.head()
    expect(() => fence.begin({ actor: AGENT, base, inputs: [], produces: { source: produces }, scope: 's' })).toThrow('at least one region')
    const { contentDigest: _digest, ...undigested } = await owner.region('a')
    expect(() => fence.begin({ actor: AGENT, base, inputs: [undigested], produces: { source: produces }, scope: 's' })).toThrow('digest')
    const elsewhere = new FixtureNativeOwner('doc-2', { a: 'one' })
    expect(() =>
      fence.begin({ actor: AGENT, base, inputs: [{ ...base, resource: elsewhere.document }], produces: { source: produces }, scope: 's' }),
    ).toThrow('another document')
  })

  describe('a follower recovers from the owner cursor and never reads a gap as no change', () => {
    /** The feed delivers 2, 3, 5 and 8; positions 4, 6 and 7 belong to documents it does not deliver. */
    const busyOwner = async () => {
      const owner = documentOf()
      await owner.person({ a: 'two' }) // 2
      await owner.person({ b: 'three' }) // 3
      owner.otherDocument() // 4
      await owner.person({ c: 'five' }) // 5
      owner.otherDocument() // 6
      owner.otherDocument() // 7
      await owner.person({ a: 'eight' }) // 8
      return owner
    }

    test('after a reconnect it is unverified, reads the pages it missed in order, and is current only when the owner says nothing more', async () => {
      const owner = await busyOwner()
      const seen: Array<string> = []
      const follower = new OwnerFeedFollower(owner.feed(), {
        pageSize: 2,
        apply: (events) => {
          seen.push(...events.map((event) => event.sequence))
        },
      })
      // The live stream delivered 3 and 8 and dropped what was between.
      follower.expect('3')
      follower.expect('8')
      follower.resynced()
      expect(follower.standing).toEqual({
        kind: 'unverified',
        cursor: { feed: FEED, after: '0' },
        reasons: ['start', 'resynced', 'expected_event_pending'],
      })
      const standing = await follower.catchUp()
      // Positions are not contiguous: 4, 6 and 7 are never delivered here, and 5 is the one a count would have missed.
      expect(seen).toEqual(['2', '3', '5', '8'])
      expect(standing).toEqual({ kind: 'current', cursor: { feed: FEED, after: '8' } })
    })

    test('an event the live stream announced that the owner has not delivered keeps it unverified', async () => {
      const owner = await busyOwner()
      const follower = new OwnerFeedFollower(owner.feed())
      follower.expect('11')
      const standing = await follower.catchUp()
      expect(standing.kind).toBe('unverified')
      expect(standing.kind === 'unverified' && standing.reasons).toEqual(['expected_event_pending'])
      expect(standing.cursor.after).toBe('8')
      // Control: once the owner has it, the same follower becomes current.
      owner.otherDocument()
      owner.otherDocument()
      owner.otherDocument()
      await owner.person({ c: 'eleven' })
      expect(owner.events.at(-1)?.sequence).toBe('12')
    })

    test('control: an empty page from the cursor is the owner\'s positive answer that nothing changed', async () => {
      const owner = documentOf()
      const follower = new OwnerFeedFollower(owner.feed())
      expect(follower.standing.kind).toBe('unverified')
      expect(await follower.catchUp()).toEqual({ kind: 'current', cursor: { feed: FEED, after: '0' } })
      follower.disconnected()
      expect(follower.standing.kind).toBe('unverified')
      expect((await follower.catchUp()).kind).toBe('current')
    })

    test('a disconnect during the read is not forgotten by the read', async () => {
      const owner = await busyOwner()
      const feed = owner.feed()
      const follower = new OwnerFeedFollower({
        feed: FEED,
        read: async (after, limit) => {
          follower.disconnected()
          return feed.read(after, limit)
        },
      })
      const standing = await follower.catchUp()
      expect(standing.kind).toBe('unverified')
      expect(standing.kind === 'unverified' && standing.reasons).toContain('disconnected')
      expect(standing.cursor.after).toBe('8')
    })

    test('events are taken before the cursor moves: a failed apply redelivers them', async () => {
      const owner = await busyOwner()
      let failures = 1
      const seen: Array<string> = []
      const follower = new OwnerFeedFollower(owner.feed(), {
        pageSize: 2,
        apply: (events) => {
          if (failures-- > 0) throw new Error('could not apply')
          seen.push(...events.map((event) => event.sequence))
        },
      })
      await expect(follower.catchUp()).rejects.toThrow('could not apply')
      expect(follower.cursor.after).toBe('0')
      expect(follower.standing.kind).toBe('unverified')
      await follower.catchUp()
      expect(seen).toEqual(['2', '3', '5', '8'])
    })

    test('a receipt\'s cursor resumes before the concurrent event and its own, and the feed delivers both', async () => {
      const owner = documentOf()
      const proposal = await preparedByAgent(owner, { a: 'agent text' })
      await owner.person({ c: 'person text' })
      const receipt = await fenceEdit(owner, { ...proposal, reconcile: 'read_set_untouched' })
      expect(receipt.event?.sequence).toBe('3')
      expect(receipt.cursor).toEqual({ feed: FEED, after: '1' })
      const seen: Array<string> = []
      const reading = new OwnerFeedFollower(owner.feed(), {
        after: receipt.cursor.after,
        apply: (events) => {
          seen.push(...events.map((event) => `${event.actor.id}@${event.sequence}`))
        },
      })
      reading.expect(receipt.event!.sequence)
      expect(await reading.catchUp()).toEqual({ kind: 'current', cursor: { feed: FEED, after: '3' } })
      expect(seen).toEqual(['person@2', 'agent@3'])
    })

    test('an event a receipt announced that the feed never delivers is a disagreement, and one it has not delivered yet is pending', async () => {
      const owner = documentOf()
      await owner.person({ a: 'two' })
      await owner.person({ b: 'three' })
      const [two, three] = owner.events as [OwnerEvent, OwnerEvent]
      // The owner delivers positions 2 and 4, passing over 3 where a receipt said an event was.
      const passedOver = new OwnerFeedFollower({
        feed: FEED,
        read: async () => ({ events: [two, { ...three, sequence: '4' }], more: false }),
      })
      passedOver.expect('3')
      const missing = await passedOver.catchUp()
      expect(missing.kind === 'unverified' && missing.reasons).toEqual(['expected_event_missing'])
      // Control: the same feed delivering 3 leaves nothing missing.
      const delivered = new OwnerFeedFollower(owner.feed())
      delivered.expect('3')
      expect((await delivered.catchUp()).kind).toBe('current')
      // An event announced past what the owner has yet is pending, not missing.
      const early = new OwnerFeedFollower(owner.feed())
      early.expect('9')
      const pending = await early.catchUp()
      expect(pending.kind === 'unverified' && pending.reasons).toEqual(['expected_event_pending'])
      expect(pending.cursor.after).toBe('3')
    })

    test('a receipt with no owner position leaves the follower unable to say it has seen the edit until it reads', async () => {
      const owner = documentOf()
      const follower = new OwnerFeedFollower(owner.feed())
      await follower.catchUp()
      expect(follower.standing.kind).toBe('current')
      follower.unsequenced()
      expect(follower.standing.kind).toBe('unverified')
      await owner.person({ a: 'edited' })
      expect((await follower.catchUp()).kind).toBe('current')
      expect(follower.cursor.after).toBe('2')
    })

    test('an owner that breaks its own contract is refused, not trusted', async () => {
      const owner = await busyOwner()
      const outOfOrder = new OwnerFeedFollower({
        feed: FEED,
        read: async () => ({ events: [owner.events[1]!, owner.events[0]!], more: false }),
      })
      await expect(outOfOrder.catchUp()).rejects.toThrow(FeedViolation)
      const endless = new OwnerFeedFollower({ feed: FEED, read: async () => ({ events: [], more: true }) })
      await expect(endless.catchUp()).rejects.toThrow('delivered nothing')
      const stranger = new OwnerFeedFollower({
        feed: FEED,
        read: async () => ({ events: [{ ...owner.events[0]!, feed: 'another-feed' }], more: false }),
      })
      await expect(stranger.catchUp()).rejects.toThrow('not on this feed')
    })

    test('concurrent catch-ups share one read', async () => {
      const owner = await busyOwner()
      let reads = 0
      const feed = owner.feed()
      const follower = new OwnerFeedFollower({
        feed: FEED,
        read: async (after, limit) => {
          reads++
          return feed.read(after, limit)
        },
      })
      const [first, second] = await Promise.all([follower.catchUp(), follower.catchUp()])
      expect(reads).toBe(1)
      expect(first).toEqual(second)
    })
  })
})

// ── The App document owner: the same fence for the sandbox and the editor ───

describe('an App document\'s source edits go through the same fence', () => {
  const sandbox = async (store: Awaited<ReturnType<typeof appDocumentFixture>>) => {
    const app = new AppDocument('app-document', store.api, store.change)
    const snapshot = await app.load()
    const replica = documentAppState(app)
    await replica.ready
    const receipts: Array<EditAndSelectionReceipt> = []
    const host = documentAppHost(app, snapshot, replica.state, undefined, {
      onReceipt: (receipt) => receipts.push(receipt),
    })
    return { app, snapshot, replica, host, receipts }
  }

  test('control: nothing in between, the sandbox write is applied on the revision it read', async () => {
    const store = await appDocumentFixture()
    const { host, receipts, replica } = await sandbox(store)
    try {
      await host.client.write('index.html', '<p>Agent</p>')
      expect(store.saved().markdownProjection).toBe('<p>Agent</p>')
      expect(receipts).toHaveLength(1)
      const [receipt] = receipts
      expect(receipt?.disposition).toEqual({ kind: 'applied' })
      expect(receipt?.actor).toEqual({ id: 'app-sandbox', origin: 'theorem-ui.app-bridge' })
      expect(receipt?.expectedRevision.revision).toBe(1)
      expect(receipt?.resultingRevision?.revision).toBe(2)
      expect(receipt?.event?.sequence).toBe('2')
      expect(receipt?.cursor).toEqual({ feed: 'documents:theorem-document/2', after: '1' })
      expect(receipt?.changed[0]?.anchor).toEqual({ kind: 'region', id: 'source' })
    } finally {
      replica.dispose()
    }
  })

  test('a person changed the page since the sandbox read it: the write is refused, typed, and the person\'s page stands', async () => {
    const store = await appDocumentFixture()
    const { host, receipts, replica } = await sandbox(store)
    try {
      await store.remote('<p>Person</p>')
      const writes = store.writes.length
      const refusal = await host.client.write('index.html', '<p>Agent</p>').then(
        () => undefined,
        (error: unknown) => error,
      )
      expect(refusal).toBeInstanceOf(AppEditRefused)
      const { receipt } = refusal as AppEditRefused
      expect(receipt.disposition).toMatchObject({ kind: 'rejected', refusal: { code: 'read_set_changed' } })
      expect(receipt.changed[0]?.anchor).toEqual({ kind: 'region', id: 'source' })
      expect(store.saved().markdownProjection).toBe('<p>Person</p>')
      expect(store.writes).toHaveLength(writes)
      expect(receipts).toEqual([receipt])
      expect(receipt.headRevision.revision).toBe(2)
      expect(receipt.expectedRevision.revision).toBe(1)
    } finally {
      replica.dispose()
    }
  })

  test('a state write moved the revision but not the page: the declared reconciliation lands the sandbox write on the newer revision', async () => {
    const store = await appDocumentFixture()
    const { host, receipts, replica } = await sandbox(store)
    try {
      await replica.state.set('rows', 'firefox', { privacy: 'Edited' })
      expect(store.saved().summary.revision.position).toBe(2)
      await host.client.write('index.html', '<p>Agent</p>')
      expect(receipts[0]?.disposition).toEqual({ kind: 'reconciled', policy: 'read_set_untouched' })
      expect(receipts[0]?.expectedRevision.revision).toBe(1)
      expect(receipts[0]?.headRevision.revision).toBe(2)
      expect(receipts[0]?.resultingRevision?.revision).toBe(3)
      expect(store.saved().markdownProjection).toBe('<p>Agent</p>')
      // The state the other writer saved is still in the document.
      expect(replica.state.snapshot('rows')).toEqual({ firefox: { privacy: 'Edited' } })
    } finally {
      replica.dispose()
    }
  })

  test('an editor that declares no reconciliation is refused by the same revision move', async () => {
    const store = await appDocumentFixture()
    const { app, snapshot, replica } = await sandbox(store)
    try {
      await replica.state.set('rows', 'firefox', { privacy: 'Edited' })
      const refused = await editAppSource(app, snapshot, '<p>Editor</p>', { actor: { id: 'person', origin: 'editor' } })
      expect(refused.disposition).toMatchObject({ kind: 'rejected', refusal: { code: 'revision_conflict' } })
      expect(store.saved().markdownProjection).toBe('<p>Original</p>')
      // Control: the editor that re-reads and proposes again against the head is applied.
      const fresh = await app.load()
      const applied = await editAppSource(app, fresh, '<p>Editor</p>', { actor: { id: 'person', origin: 'editor' } })
      expect(applied.disposition).toEqual({ kind: 'applied' })
      expect(store.saved().markdownProjection).toBe('<p>Editor</p>')
    } finally {
      replica.dispose()
    }
  })

  test('an owner failure that may have committed is thrown, not reported as a refusal', async () => {
    const store = await appDocumentFixture()
    const { host, receipts, replica } = await sandbox(store)
    try {
      store.fail(true)
      await expect(host.client.write('index.html', '<p>Agent</p>')).rejects.toThrow()
      expect(receipts).toEqual([])
      store.fail(false)
      await host.client.write('index.html', '<p>Agent</p>')
      expect(receipts[0]?.disposition.kind).toBe('applied')
    } finally {
      replica.dispose()
    }
  })

  test('the owner\'s head and regions are read from the owner, and its feed maps to events a follower reads', async () => {
    const store = await appDocumentFixture()
    const app = new AppDocument('app-document', store.api, store.change)
    const owner = appDocumentOwner(app)
    const head = await owner.head()
    expect(head).toEqual(appRevision('app-document', store.saved().summary.revision))
    await store.remote('<p>Person</p>')
    const [source, whole, unknown] = await owner.regions([
      { ...head, anchor: { kind: 'region', id: 'source' } },
      head,
      { ...head, anchor: { kind: 'region', id: 'elsewhere' } },
    ])
    expect(source).toBe(await digestOfHtml('<p>Person</p>'))
    expect(whole).toBe(store.saved().summary.revision.contentDigest)
    expect(unknown).toBeUndefined()

    const pages = [
      {
        schema: 'theorem-document/changes/1',
        events: [1, 2].map((position) => ({
          position,
          documentId: 'app-document',
          revision: { position, contentDigest: `sha256:${'0'.repeat(63)}${position}` },
          operation: 'revise',
          actorId: position === 1 ? 'person' : 'agent',
          originSurface: position === 1 ? 'editor' : 'agent',
          projectionDigest: 'p',
        })),
        nextPosition: 2,
      },
      {
        schema: 'theorem-document/changes/1',
        events: [
          {
            position: 7,
            documentId: 'other',
            revision: { position: 7, contentDigest: `sha256:${'0'.repeat(63)}7` },
            operation: 'revise',
            actorId: 'person',
            originSurface: 'editor',
            projectionDigest: 'p',
          },
        ],
      },
    ]
    const asked: Array<number | undefined> = []
    const feed = documentOwnerFeed({
      changes: async (request) => {
        asked.push(request.afterPosition)
        return pages[request.afterPosition === 0 ? 0 : 1]!
      },
    })
    const seen: Array<string> = []
    const follower = new OwnerFeedFollower(feed, {
      pageSize: 2,
      apply: (events) => {
        seen.push(...events.map((event) => `${event.actor.id}/${event.actor.origin}@${event.sequence}`))
      },
    })
    expect(await follower.catchUp()).toEqual({
      kind: 'current',
      cursor: { feed: 'documents:theorem-document/2', after: '7' },
    })
    expect(asked).toEqual([0, 2])
    expect(seen).toEqual(['person/editor@1', 'agent/agent@2', 'person/editor@7'])
  })
})

async function digestOfHtml(html: string): Promise<string> {
  const { contentDigest } = await import('../../theorem/note-canonical')
  return contentDigest(new TextEncoder().encode(html))
}
