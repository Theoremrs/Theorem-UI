// SOURCING: Comprehensive Gate Reuse (`BS-012`..`BS-017`) unit & integration
// tests covering SDK extraction with exported operations & remapped member IDs,
// multi-placement sharing vs independence, durable shutdown/reopen, headless
// nested QuickJS composition (`C3 -> C2 -> fn`) with immutable revision pinning,
// overrides/optional slots/authorized promotion/move/remove/fork, unified 4-kind
// program admission + intact unsupported project + stale basis conflict,
// port type/cycle/delayed feedback (`z^-1`)/cancellation/child-failure/resource
// bounds/subscription cleanup, two-phase blob->catalog fault injection, lagging
// projection rebuild, 3-way structural merge, typed `/api/apps/v1/*` client,
// and discoverable `blocks.reuse` operation.
import { afterEach, describe, expect, test } from 'bun:test'
import { appDocumentFixture } from '../../../../test/blocks/app-documents'
import { backend } from '../../../../test/blocks/artifact-backend'
import { appArtifacts } from '@/lib/theorem/app-artifacts'
import { AppDocument } from '@/lib/theorem/apps'
import { clientSurfaceTurnOptions } from '@/lib/theorem/client-surface'
import { buildArtifactBundle } from '@/lib/customize/authoring'
import {
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
} from '@/lib/customize/contracts'
import { Construction } from '@/lib/blocks/sdk/construction'
import {
  CONSTRUCTION_ACTS,
  defineConstructionOperations,
} from '@/lib/blocks/sdk/construction-ops'
import {
  DurableConstruction,
  constructionRun,
  reopenConstruction,
} from '@/lib/blocks/sdk/durable'
import { MASS_DEFINITION, massMove } from '@/lib/blocks/sdk/mass'
import type { ObjectRef } from '@/lib/blocks/sdk/types'
import {
  BLOCKS_REUSE_OPERATE,
  BlockReuseCatalog,
  ReuseRefusalError,
  admitProgram,
  answerBlockReuseRequest,
  createBlockReuseClient,
  createMemoryReuseStorage,
  executeRevisionHeadless,
  mergeCompositions,
  useBlockReuseStore,
  validateCompositionGraph,
} from './index'
import type { MergeableCompositionDoc } from './types'

afterEach(() => {
  useBlockReuseStore.getState().reset()
})

const TOP_LEVEL_DIR_GROUPER_JS = `
export function groupChanges(input, settings) {
  var otherLabel = (settings && settings.otherLabel) || 'Other';
  var files = Array.isArray(input) ? input : (input && Array.isArray(input.files) ? input.files : []);
  var groups = {};
  for (var i = 0; i < files.length; i++) {
    var entry = files[i];
    var p = typeof entry === 'string' ? entry : entry.path;
    var parts = p.split('/');
    var key = parts.length > 1 ? parts[0] : otherLabel;
    if (!groups[key]) groups[key] = [];
    groups[key].push(p);
  }
  return { groups: groups, count: files.length, otherLabel: otherLabel };
}
`

const EXTENSION_GROUPER_REV2_JS = `
export function groupChanges(input, settings) {
  var fallback = (settings && settings.otherLabel) || 'NoExt';
  var files = Array.isArray(input) ? input : (input && Array.isArray(input.files) ? input.files : []);
  var groups = {};
  for (var i = 0; i < files.length; i++) {
    var entry = files[i];
    var p = typeof entry === 'string' ? entry : entry.path;
    var base = p.split('/').pop() || p;
    var dot = base.lastIndexOf('.');
    var key = dot > 0 ? base.slice(dot + 1) : fallback;
    if (!groups[key]) groups[key] = [];
    groups[key].push(p);
  }
  return { groups: groups, count: files.length, rule: 'by-extension' };
}
`

describe('BS-012: Block Extraction, Surviving Operations/Settings/Wires, Remapped IDs & Multi-Placement', () => {
  test('SDK Construction extraction preserves exported operations, typed settings, interior wires, remapped member IDs, and survives reopen', async () => {
    const source = {
      kind: 'document' as const,
      documentId: 'reuse-sdk-doc',
      position: '1',
      contentDigest: 'sha256:reuse-sdk-doc',
    }
    const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
    const PAIR_EXPORTED = { id: 'user.example/pair-with-ops', version: '1' }

    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source,
    })
    construction.define(massMove)
    defineConstructionOperations(construction)
    construction.instantiate({ id: 'mass/a', definition: MASS, args: { x: 0, y: 0 } })
    construction.instantiate({ id: 'mass/b', definition: MASS, args: { x: 1, y: 1 } })
    const refOf = (id: string): ObjectRef => {
      const obj = construction.object(id)!
      return { id: obj.id, definition: obj.definition }
    }
    construction.relate({
      kind: 'signal-connection',
      id: 'wire/ab',
      from: { object: refOf('mass/a'), port: 'position' },
      to: { object: refOf('mass/b'), port: 'target' },
    })

    const extracted = await construction.dispatch(CONSTRUCTION_ACTS.extract, {
      target: refOf('mass/a'),
      args: {
        definition: PAIR_EXPORTED,
        members: [refOf('mass/a'), refOf('mass/b')],
        exportOperations: [
          { name: 'pair.moveA', memberId: 'mass/a', memberOperation: 'mass.move' },
        ],
        settings: [
          { name: 'otherLabel', label: 'Root label', kind: 'text', default: 'Other' },
        ],
      },
      entry: 'agent',
    })
    expect(extracted.outcome).toBe('accepted')
    const [decl] = construction.extracted()
    expect(decl?.operations).toEqual([
      { name: 'pair.moveA', memberId: 'mass/a', memberOperation: 'mass.move' },
    ])
    expect(decl?.settings).toEqual([
      { name: 'otherLabel', label: 'Root label', kind: 'text', default: 'Other' },
    ])
    expect(decl?.interiorWires).toHaveLength(1)
    expect(construction.definition(PAIR_EXPORTED.id)?.operations).toEqual([
      'pair.moveA',
    ])

    // Instantiate two outer instances I and J: distinct remapped member IDs, isolated states
    construction.instantiate({ id: 'pair/I', definition: PAIR_EXPORTED })
    construction.instantiate({ id: 'pair/J', definition: PAIR_EXPORTED })
    expect(construction.remappedMemberId('pair/I', 'mass/a')).toBe('pair/I::mass/a')
    expect(construction.remappedMemberId('pair/J', 'mass/a')).toBe('pair/J::mass/a')

    const moveReceipt = await construction.dispatch('pair.moveA', {
      target: refOf('pair/I'),
      args: { x: 4, y: -2 },
      entry: 'agent',
    })
    expect(moveReceipt.outcome).toBe('accepted')
    expect(
      (moveReceipt.output as { 'x-change'?: { routedMemberId?: string } })?.[
        'x-change'
      ]?.routedMemberId,
    ).toBe('pair/I::mass/a')
    expect(construction.state('pair/I')).toEqual({
      members: {
        'mass/a': { position: { x: 4, y: -2 } },
        'mass/b': { position: { x: 0, y: 0 } },
      },
      settings: { otherLabel: 'Other' },
    })
    // Independent instance J is completely untouched
    expect(construction.state('pair/J')).toEqual({
      members: {
        'mass/a': { position: { x: 0, y: 0 } },
        'mass/b': { position: { x: 0, y: 0 } },
      },
      settings: { otherLabel: 'Other' },
    })

    // Durable save & reopen retains exported operation, settings, interior wires, and states
    const fixture = await appDocumentFixture()
    const snapshot = await new AppDocument(
      'reuse-app-doc',
      fixture.api,
      fixture.change,
    ).load()
    const fake = backend()
    const store = appArtifacts(snapshot, fake.store)
    const durable = new DurableConstruction({
      construction,
      store,
      artifact: 'reuse-sdk-artifact',
    })
    await durable.saved()
    durable.dispose()

    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: 'reuse-sdk-artifact' }).id,
      definitions: [MASS_DEFINITION],
      register: (c) => {
        c.define(massMove)
        defineConstructionOperations(c)
      },
      source,
    })
    expect(reopened.status).toBe('opened')
    if (reopened.status !== 'opened') return
    expect(reopened.construction.definition(PAIR_EXPORTED.id)?.operations).toEqual([
      'pair.moveA',
    ])
    expect(reopened.construction.state('pair/I')).toEqual(
      construction.state('pair/I'),
    )
    expect(reopened.construction.state('pair/J')).toEqual(
      construction.state('pair/J'),
    )
    // Exported operation remains callable on the reopened construction without touching J
    const afterReopenRef = reopened.construction.object('pair/I')!
    const reopenedMove = await reopened.construction.dispatch('pair.moveA', {
      target: { id: afterReopenRef.id, definition: afterReopenRef.definition },
      args: { x: 9, y: 3 },
      entry: 'agent',
    })
    expect(reopenedMove.outcome).toBe('accepted')
    expect(reopened.construction.state('pair/I')).toEqual({
      members: {
        'mass/a': { position: { x: 9, y: 3 } },
        'mass/b': { position: { x: 0, y: 0 } },
      },
      settings: { otherLabel: 'Other' },
    })
    expect(reopened.construction.state('pair/J')).toEqual({
      members: {
        'mass/a': { position: { x: 0, y: 0 } },
        'mass/b': { position: { x: 0, y: 0 } },
      },
      settings: { otherLabel: 'Other' },
    })
  })

  test('Catalog extraction + shared instance I (P_I1, P_I2) vs independent J (P_J) survives shutdown and reopen', async () => {
    const storage = createMemoryReuseStorage()
    const catalog = new BlockReuseCatalog({ storage })

    const bundle = await buildArtifactBundle({
      moduleId: 'user.dir-grouper',
      version: '1.0.0',
      roleId: REVIEW_ROLE_ID,
      roleVersion: REVIEW_ROLE_VERSION,
      entryPoint: 'index.js',
      exportFunction: 'groupChanges',
      files: {
        'index.js': TOP_LEVEL_DIR_GROUPER_JS,
        'index.html': '<!doctype html><html><body><div id="root"></div></body></html>',
      },
      settingsSchema: [
        { name: 'otherLabel', label: 'Root label', kind: 'text', default: 'Other' },
      ],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    const extracted = await catalog.extractFromCustomizeBundle({
      bundle,
      definitionId: 'block.dir-grouper',
    })
    expect(extracted.operations.map((o) => o.name)).toContain('refresh')
    expect(extracted.operations.map((o) => o.name)).toContain('groupChanges')
    expect(extracted.defaults).toEqual({ otherLabel: 'Other' })
    expect(extracted.interiorWires.length).toBeGreaterThan(0)

    const instI = catalog.createInstance({
      instanceId: 'I',
      definitionId: extracted.definitionId,
    })
    const instJ = catalog.createInstance({
      instanceId: 'J',
      definitionId: extracted.definitionId,
    })
    expect(instI.memberInstances.grouper?.remappedId).toBe('I::grouper')
    expect(instJ.memberInstances.grouper?.remappedId).toBe('J::grouper')
    expect(instI.stateSlotId).not.toBe(instJ.stateSlotId)

    catalog.createPlacement({
      placementId: 'P_I1',
      instanceId: 'I',
      parentId: 'pane-left',
      slotId: 'primary',
    })
    catalog.createPlacement({
      placementId: 'P_I2',
      instanceId: 'I',
      parentId: 'pane-right',
      slotId: 'mirror',
    })
    catalog.createPlacement({
      placementId: 'P_J',
      instanceId: 'J',
      parentId: 'pane-bottom',
      slotId: 'independent',
    })

    let pI1Notified = 0
    let pI2Notified = 0
    let pJNotified = 0
    const u1 = catalog.subscribePlacement('P_I1', () => {
      pI1Notified += 1
    })
    const u2 = catalog.subscribePlacement('P_I2', () => {
      pI2Notified += 1
    })
    const u3 = catalog.subscribePlacement('P_J', () => {
      pJNotified += 1
    })

    // Edit setting & invoke refresh through P_I1
    catalog.setInstanceSettings('I', { otherLabel: 'LooseFiles' })
    const receipt = await catalog.invokeInstanceOperation(
      'I',
      'refresh',
      ['README.md', 'src/core.rs', 'src/sub/mod.rs'],
      { placementId: 'P_I1' },
    )
    expect(receipt.ownerInvocationCount).toBe(1)
    expect(receipt.routedMemberIds).toEqual(['I::grouper'])
    expect(receipt.output).toEqual({
      groups: {
        LooseFiles: ['README.md'],
        src: ['src/core.rs', 'src/sub/mod.rs'],
      },
      count: 3,
      otherLabel: 'LooseFiles',
    })
    expect(pI1Notified).toBe(2)
    expect(pI2Notified).toBe(2)
    expect(pJNotified).toBe(0)
    expect(catalog.getInstance('J')?.invocationCount).toBe(0)
    expect(catalog.getEffectiveSettings('J')).toEqual({ otherLabel: 'Other' })

    u1()
    u2()
    u3()
    expect(catalog.activeSubscriptionCount()).toBe(0)

    // Simulate full shutdown and fresh reopen
    const reopened = new BlockReuseCatalog({ storage })
    expect(reopened.getEffectiveSettings('I')).toEqual({
      otherLabel: 'LooseFiles',
    })
    expect(reopened.getEffectiveSettings('J')).toEqual({ otherLabel: 'Other' })
    expect(reopened.getInstance('I')?.invocationCount).toBe(1)
    expect(reopened.getInstance('J')?.invocationCount).toBe(0)
    expect(reopened.listPlacements('I').map((p) => p.placementId).sort()).toEqual([
      'P_I1',
      'P_I2',
    ])

    // Invoke J independently after reopen
    const jReceipt = await reopened.invokeInstanceOperation(
      'J',
      'refresh',
      ['LICENSE', 'docs/api.md'],
      { placementId: 'P_J' },
    )
    expect(jReceipt.ownerInvocationCount).toBe(1)
    expect(jReceipt.output).toEqual({
      groups: { Other: ['LICENSE'], docs: ['docs/api.md'] },
      count: 2,
      otherLabel: 'Other',
    })
    expect(reopened.getInstance('I')?.invocationCount).toBe(1)
  })
})

describe('BS-013: Headless Nested Composition Outside Review & Immutable Revision Pinning', () => {
  test('nests extracted function inside C2 and C2 inside C3, survives reopen, and keeps rev1 pinned after rev2 changes grouping rule dynamically', async () => {
    const storage = createMemoryReuseStorage()
    const catalog = new BlockReuseCatalog({ storage })

    // 1. Admit grouping function rev1 (top-level directory)
    const { revision: grouperRev1 } = await admitProgram(catalog, {
      definitionId: 'fn.path-grouper',
      kind: 'headless_function',
      entryPoint: 'grouper.js',
      exportName: 'groupChanges',
      files: { 'grouper.js': TOP_LEVEL_DIR_GROUPER_JS },
      settingsSchema: [
        { name: 'otherLabel', label: 'Other', kind: 'text', default: 'Root' },
      ],
      ports: [
        { id: 'records', direction: 'in', valueType: 'json' },
        { id: 'grouped', direction: 'out', valueType: 'json' },
      ],
    })
    expect(grouperRev1.executable).toBe(true)

    // 2. Admit summarizer function for C2
    const { revision: summarizerRev } = await admitProgram(catalog, {
      definitionId: 'fn.group-summarizer',
      kind: 'headless_function',
      entryPoint: 'sum.js',
      exportName: 'summarize',
      files: {
        'sum.js': `
          export function summarize(grouped) {
            var keys = Object.keys(grouped.groups).sort();
            var counts = {};
            for (var i = 0; i < keys.length; i++) {
              counts[keys[i]] = grouped.groups[keys[i]].length;
            }
            return { groupNames: keys, counts: counts, total: grouped.count };
          }
        `,
      },
      ports: [
        { id: 'grouped', direction: 'in', valueType: 'json' },
        { id: 'summary', direction: 'out', valueType: 'json' },
      ],
    })

    // 3. Admit formatter function for outer C3
    const { revision: formatterRev } = await admitProgram(catalog, {
      definitionId: 'fn.summary-tagger',
      kind: 'headless_function',
      entryPoint: 'tag.js',
      exportName: 'tagSummary',
      files: {
        'tag.js': `
          export function tagSummary(summary, settings) {
            var prefix = (settings && settings.tag) || 'report';
            return {
              tag: prefix + ':' + summary.groupNames.join(','),
              counts: summary.counts,
              total: summary.total
            };
          }
        `,
      },
      ports: [
        { id: 'summary', direction: 'in', valueType: 'json' },
        { id: 'tagged', direction: 'out', valueType: 'json' },
      ],
    })

    // 4. Compose C2 (grouperRev1 -> summarizerRev)
    const c2Rev = await catalog.registerComposition({
      definitionId: 'comp.C2',
      graph: {
        compositionId: 'comp.C2',
        exportedOperation: 'summarizePaths',
        outputNodeId: 'sum',
        nodes: [
          {
            nodeId: 'grp',
            definitionId: grouperRev1.definitionId,
            revisionId: grouperRev1.revisionId,
            exportName: 'groupChanges',
          },
          {
            nodeId: 'sum',
            definitionId: summarizerRev.definitionId,
            revisionId: summarizerRev.revisionId,
            exportName: 'summarize',
          },
        ],
        edges: [
          {
            id: 'e1',
            fromNodeId: 'grp',
            fromPort: 'grouped',
            toNodeId: 'sum',
            toPort: 'grouped',
          },
        ],
      },
      ports: [
        { id: 'records', direction: 'in', valueType: 'json' },
        { id: 'summary', direction: 'out', valueType: 'json' },
      ],
    })

    // 5. Nest C2 inside C3 (C2 -> formatterRev)
    const c3Rev = await catalog.registerComposition({
      definitionId: 'comp.C3',
      graph: {
        compositionId: 'comp.C3',
        exportedOperation: 'buildTaggedReport',
        outputNodeId: 'fmt',
        nodes: [
          {
            nodeId: 'innerC2',
            definitionId: c2Rev.definitionId,
            revisionId: c2Rev.revisionId,
            operation: 'summarizePaths',
          },
          {
            nodeId: 'fmt',
            definitionId: formatterRev.definitionId,
            revisionId: formatterRev.revisionId,
            exportName: 'tagSummary',
          },
        ],
        edges: [
          {
            id: 'e2',
            fromNodeId: 'innerC2',
            fromPort: 'summary',
            toNodeId: 'fmt',
            toPort: 'summary',
          },
        ],
      },
      defaults: { tag: 'nested-v1' },
    })

    // Fresh arbitrary path records outside Review
    const freshRecords = [
      'Cargo.toml',
      'crates/engine/lib.rs',
      'crates/engine/mod.rs',
      'docs/spec.md',
    ]

    // 6. Evolve grouper to rev2 with an arbitrary post-freeze rule (group by file extension!)
    const grouperRev2 = await catalog.updateDefinition('fn.path-grouper', {
      version: '2.0.0',
      files: { 'grouper.js': EXTENSION_GROUPER_REV2_JS },
    })
    expect(grouperRev2.revisionId).not.toBe(grouperRev1.revisionId)

    // 7. Shutdown & reopen in fresh catalog
    const reopened = new BlockReuseCatalog({ storage })

    // Execute nested C3 headlessly after reopen: MUST still run pinned rev1!
    const c3Result = await reopened.executePinned(
      { definitionId: 'comp.C3', revisionId: c3Rev.revisionId },
      freshRecords,
      { operationName: 'buildTaggedReport' },
    )
    expect(c3Result.ok).toBe(true)
    expect(c3Result.output).toEqual({
      tag: 'nested-v1:Root,crates,docs',
      counts: { Root: 1, crates: 2, docs: 1 },
      total: 4,
    })
    // Operation identity preserved across nesting & reopen
    expect(c3Result.operationId).toContain('comp.C3')
    expect(c3Result.trace.some((t) => t.memberPath.join('/') === 'comp.C3/innerC2/grp')).toBe(
      true,
    )

    // Execute rev1 vs rev2 directly over the exact same fresh records
    const rev1Direct = await reopened.executePinned(
      { definitionId: 'fn.path-grouper', revisionId: grouperRev1.revisionId },
      freshRecords,
    )
    const rev2Direct = await reopened.executePinned(
      { definitionId: 'fn.path-grouper', revisionId: grouperRev2.revisionId },
      freshRecords,
    )
    expect((rev1Direct.output as { groups: Record<string, string[]> }).groups).toEqual({
      Root: ['Cargo.toml'],
      crates: ['crates/engine/lib.rs', 'crates/engine/mod.rs'],
      docs: ['docs/spec.md'],
    })
    expect((rev2Direct.output as { groups: Record<string, string[]> }).groups).toEqual({
      toml: ['Cargo.toml'],
      rs: ['crates/engine/lib.rs', 'crates/engine/mod.rs'],
      md: ['docs/spec.md'],
    })
  })
})

describe('BS-014: Overrides, Optional Slots, Authorized Promotion, Move/Remove Placement & Fork Lineage', () => {
  test('preserves overrides & slots across compatible updates, enforces promotion authority, moves/removes placements safely, and isolates forks', async () => {
    const catalog = new BlockReuseCatalog()
    const { revision: defV1 } = await admitProgram(catalog, {
      definitionId: 'block.inspector',
      kind: 'headless_function',
      entryPoint: 'index.js',
      exportName: 'run',
      files: { 'index.js': 'export function run(x, s) { return { x, s }; }' },
      settingsSchema: [
        { name: 'otherLabel', label: 'Other', kind: 'text', default: 'Other' },
        { name: 'accent', label: 'Accent', kind: 'text', default: 'slate' },
        { name: 'limit', label: 'Limit', kind: 'number', default: 50 },
      ],
      slotsSchema: [
        { slotId: 'footer', label: 'Footer slot', required: false, maxItems: 1 },
      ],
    })

    catalog.createInstance({
      instanceId: 'I',
      definitionId: 'block.inspector',
      followPolicy: 'compatible',
    })
    catalog.createInstance({
      instanceId: 'J',
      definitionId: 'block.inspector',
      followPolicy: 'compatible',
    })
    catalog.createPlacement({
      placementId: 'P_I1',
      instanceId: 'I',
      parentId: 'workspace-a',
      slotId: 'main',
    })
    catalog.createPlacement({
      placementId: 'P_I2',
      instanceId: 'I',
      parentId: 'workspace-b',
      slotId: 'aside',
    })

    // Per-instance overrides + filled optional slot
    catalog.setInstanceSettings('I', {
      otherLabel: 'TopLevel',
      accent: 'amber',
    })
    catalog.fillInstanceSlot('I', 'footer', 'child-summary-1')

    // Compatible main definition update (changes `limit` default to 100)
    const defV2 = await catalog.updateDefinition('block.inspector', {
      defaults: { limit: 100 },
    })
    expect(catalog.getInstance('I')?.revisionPin.revisionId).toBe(defV2.revisionId)
    expect(catalog.getEffectiveSettings('I')).toEqual({
      otherLabel: 'TopLevel',
      accent: 'amber',
      limit: 100,
    })
    expect(catalog.getInstance('I')?.filledSlots.footer).toEqual({
      childInstanceId: 'child-summary-1',
    })

    // Preview promotion (`impact()`) lists every affected instance
    const impact = catalog.previewPromotion('block.inspector', 'I', ['otherLabel'])
    expect(impact.affectedInstances).toEqual(['I', 'J'])
    expect(impact.currentDefaults.otherLabel).toBe('Other')
    expect(impact.proposedDefaults.otherLabel).toBe('TopLevel')

    // Negative control: unauthorized promotion refused with permission_denied & zero mutation
    const revBeforeUnauthorized = catalog.getLatestRevision('block.inspector')!.revisionId
    await expect(
      catalog.promoteOverridesToDefinition({
        definitionId: 'block.inspector',
        instanceId: 'I',
        settingKeys: ['otherLabel'],
        authority: {
          actor: 'bob',
          canEditDefinition: false,
          scope: 'shared',
          hasSharedGrant: false,
        },
      }),
    ).rejects.toMatchObject({ code: 'permission_denied' })
    expect(catalog.getLatestRevision('block.inspector')!.revisionId).toBe(
      revBeforeUnauthorized,
    )
    expect(catalog.getEffectiveSettings('J').otherLabel).toBe('Other')

    // Authorized promotion promotes ONLY `otherLabel`, leaving unrelated `accent` untouched!
    const promoted = await catalog.promoteOverridesToDefinition({
      definitionId: 'block.inspector',
      instanceId: 'I',
      settingKeys: ['otherLabel'],
      authority: {
        actor: 'alice',
        canEditDefinition: true,
        scope: 'shared',
        hasSharedGrant: true,
      },
    })
    expect(promoted.revision.defaults.otherLabel).toBe('TopLevel')
    expect(promoted.revision.defaults.accent).toBe('slate')
    expect(catalog.getEffectiveSettings('J')).toEqual({
      otherLabel: 'TopLevel',
      accent: 'slate',
      limit: 100,
    })
    // I still keeps its unrelated override `accent: 'amber'` and filled slot!
    expect(catalog.getInstance('I')?.settingsOverrides).toEqual({
      accent: 'amber',
    })
    expect(catalog.getInstance('I')?.filledSlots.footer).toEqual({
      childInstanceId: 'child-summary-1',
    })

    // Move P_I1 retains instance I, state, and filled slot
    const moved = catalog.movePlacement('P_I1', {
      parentId: 'workspace-c',
      slotId: 'dock',
    })
    expect(moved.instanceId).toBe('I')
    expect(moved.parentId).toBe('workspace-c')
    expect(moved.slotId).toBe('dock')
    expect(catalog.getInstance('I')?.filledSlots.footer).toEqual({
      childInstanceId: 'child-summary-1',
    })

    // Remove P_I2 detaches P_I2 subscriptions WITHOUT destroying I, P_I1, state, or slot
    catalog.subscribePlacement('P_I2', () => {})
    expect(catalog.placementSubscriptionCount('P_I2')).toBe(1)
    const removed = catalog.removePlacement('P_I2')
    expect(removed).toEqual({
      removed: true,
      instanceId: 'I',
      remainingPlacements: ['P_I1'],
    })
    expect(catalog.placementSubscriptionCount('P_I2')).toBe(0)
    expect(catalog.getInstance('I')).toBeDefined()
    expect(catalog.getPlacement('P_I1')).toBeDefined()
    expect(catalog.getInstance('I')?.filledSlots.footer).toEqual({
      childInstanceId: 'child-summary-1',
    })

    // Fork lineage: new definitionId, recorded forkedFrom, immune to later parent edits
    const forked = await catalog.forkDefinition({
      sourceDefinitionId: 'block.inspector',
      sourceRevisionId: defV1.revisionId,
      newDefinitionId: 'block.inspector-fork',
    })
    expect(forked.definitionId).toBe('block.inspector-fork')
    expect(forked.forkedFrom).toEqual({
      definitionId: 'block.inspector',
      revisionId: defV1.revisionId,
    })
    expect(forked.defaults.otherLabel).toBe('Other')

    // Parent updates after fork NEVER track into the fork
    await catalog.updateDefinition('block.inspector', {
      defaults: { otherLabel: 'ParentChangedAgain', limit: 999 },
    })
    const forkAfterParentUpdate = catalog.getLatestRevision('block.inspector-fork')!
    expect(forkAfterParentUpdate.revisionId).toBe(forked.revisionId)
    expect(forkAfterParentUpdate.defaults.otherLabel).toBe('Other')
    expect(forkAfterParentUpdate.defaults.limit).toBe(50)
  })
})

describe('BS-015: Unified 4-Kind Program Admission, Intact Unsupported Project & Stale Basis CAS', () => {
  test('admits value, headless_function, visual_component, and source_project via one contract, preserves unsupported project intact, and refuses stale checkout imports', async () => {
    const catalog = new BlockReuseCatalog()

    // 1. Value
    const valRes = await admitProgram(catalog, {
      definitionId: 'prog.const-threshold',
      kind: 'value',
      value: { maxLatencyMs: 5, label: 'p95' },
    })
    expect(valRes.admission.executable).toBe(true)
    expect(valRes.admission.callableOperations.map((o) => o.name)).toEqual(['read'])
    const valOut = await catalog.executePinned(
      { definitionId: valRes.admission.definitionId, revisionId: valRes.admission.revisionId },
      null,
    )
    expect(valOut.output).toEqual({ maxLatencyMs: 5, label: 'p95' })

    // 2. Headless function
    const fnRes = await admitProgram(catalog, {
      definitionId: 'prog.double',
      kind: 'headless_function',
      entryPoint: 'fn.ts',
      exportName: 'double',
      files: { 'fn.ts': 'export function double(n: number) { return n * 2; }' },
      smokeInput: 21,
    })
    expect(fnRes.admission.executable).toBe(true)
    expect(fnRes.admission.callableOperations.map((o) => o.name)).toEqual(['double'])

    // Negative control: lying metadata claiming non-existent export does NOT invent callable export
    const lyingRes = await admitProgram(catalog, {
      definitionId: 'prog.fake-export',
      kind: 'headless_function',
      entryPoint: 'fn.js',
      exportName: 'claimedButMissing',
      files: { 'fn.js': 'export const notAFunction = 42;' },
    })
    expect(lyingRes.admission.executable).toBe(false)
    expect(lyingRes.admission.callableOperations).toEqual([])
    expect(lyingRes.admission.unusableReason?.code).toBe('no_verified_callable_export')

    // 3. Visual component
    const compRes = await admitProgram(catalog, {
      definitionId: 'prog.badge-widget',
      kind: 'visual_component',
      entryPoint: 'widget.js',
      exportName: 'renderModel',
      files: {
        'index.html': '<!doctype html><html><body><div id="app"></div></body></html>',
        'widget.js': 'export function renderModel(data, s) { return { title: s.title, data }; }',
      },
      settingsSchema: [{ name: 'title', label: 'Title', kind: 'text', default: 'Badge' }],
    })
    expect(compRes.admission.executable).toBe(true)
    expect(compRes.admission.compatibleTargets).toEqual(['web'])
    expect(compRes.admission.callableOperations[0]?.verified).toBe(true)

    // 4. Multi-file source_project with manifest & relative require
    const projRes = await admitProgram(catalog, {
      definitionId: 'prog.multi-file-tool',
      kind: 'source_project',
      manifestPath: 'theorem-block.json',
      files: {
        'theorem-block.json': JSON.stringify({
          entryPoint: 'src/index.ts',
          runtime: 'quickjs',
        }),
        'src/helper.ts': 'export function norm(s: string) { return s.trim().toLowerCase(); }',
        'src/index.ts': `
          import { norm } from './helper';
          export function classify(items: string[]) {
            return items.map(norm);
          }
        `,
      },
      smokeInput: ['  Alpha ', 'BETA'],
    })
    expect(projRes.admission.executable).toBe(true)
    expect(projRes.admission.callableOperations.map((o) => o.name)).toEqual(['classify'])
    const projOut = await catalog.executePinned(
      { definitionId: 'prog.multi-file-tool', revisionId: projRes.admission.revisionId },
      ['  Hello ', 'WORLD'],
    )
    expect(projOut.output).toEqual(['hello', 'world'])

    // 5. Unsupported native Rust project: preserved intact, never invents callable export
    const nativeFiles = {
      'Cargo.toml': '[package]\nname = "native-tool"\nversion = "0.1.0"\n',
      'src/main.rs': 'fn main() { println!("native binary"); }\n',
    }
    const unsupportedRes = await admitProgram(catalog, {
      definitionId: 'prog.unsupported-rust',
      kind: 'source_project',
      files: nativeFiles,
    })
    expect(unsupportedRes.admission.executable).toBe(false)
    expect(unsupportedRes.admission.callableOperations).toEqual([])
    expect(unsupportedRes.admission.unusableReason).not.toBeNull()
    expect(unsupportedRes.admission.unusableReason?.failingDependency).toBe(
      'rust-toolchain-adapter',
    )
    expect(unsupportedRes.admission.preservedSourceDigest).toMatch(/^sha256:/)
    expect(unsupportedRes.admission.preservedFiles).toEqual(nativeFiles)
    // Recoverable verbatim from staged blob store
    const staged = catalog.getBlob(unsupportedRes.admission.preservedSourceDigest)
    expect(staged).toBeDefined()
    expect(JSON.parse(staged!.content).files).toEqual(nativeFiles)

    // 6. Stale checkout import CAS refusal (`stale_basis_conflict`)
    const rev1 = fnRes.admission.revisionId
    const rev2Res = await admitProgram(catalog, {
      definitionId: 'prog.double',
      kind: 'headless_function',
      expectedRevision: rev1,
      entryPoint: 'fn.ts',
      exportName: 'double',
      files: { 'fn.ts': 'export function double(n: number) { return n * 2 + 1; }' },
    })
    expect(rev2Res.admission.revisionId).not.toBe(rev1)

    const staleFiles = { 'fn.ts': 'export function double(n: number) { return n * 3; }' }
    let caught: ReuseRefusalError | null = null
    try {
      await admitProgram(catalog, {
        definitionId: 'prog.double',
        kind: 'headless_function',
        expectedRevision: rev1, // stale! head is now rev2
        entryPoint: 'fn.ts',
        exportName: 'double',
        files: staleFiles,
      })
    } catch (err) {
      caught = err as ReuseRefusalError
    }
    expect(caught).toBeInstanceOf(ReuseRefusalError)
    expect(caught?.code).toBe('stale_basis_conflict')
    expect(caught?.details.currentRevision).toBe(rev2Res.admission.revisionId)
    expect(caught?.details.baseRevision).toBe(rev1)
    expect(typeof caught?.details.preservedCandidateDigest).toBe('string')
    // Head remains rev2 untouched, while candidate edit is preserved in blob store!
    expect(catalog.getLatestRevision('prog.double')?.revisionId).toBe(
      rev2Res.admission.revisionId,
    )
    expect(
      catalog.getBlob(String(caught?.details.preservedCandidateDigest)),
    ).toBeDefined()
  })
})

describe('BS-016: Port Validation, Cycle Rejection, Delayed Feedback (z^-1), Cancellation, Child Failure & Resource Bounds', () => {
  test('rejects port type/unit mismatch and instantaneous zero-delay cycles with full cyclePath', async () => {
    const catalog = new BlockReuseCatalog()
    const { revision: numMeters } = await admitProgram(catalog, {
      definitionId: 'node.meters',
      kind: 'headless_function',
      entryPoint: 'm.js',
      exportName: 'run',
      files: { 'm.js': 'export function run(x) { return x; }' },
      ports: [
        { id: 'in', direction: 'in', valueType: 'number', unit: 'm' },
        { id: 'out', direction: 'out', valueType: 'number', unit: 'm' },
      ],
    })
    const { revision: strNode } = await admitProgram(catalog, {
      definitionId: 'node.text',
      kind: 'headless_function',
      entryPoint: 't.js',
      exportName: 'run',
      files: { 't.js': 'export function run(x) { return String(x); }' },
      ports: [
        { id: 'in', direction: 'in', valueType: 'string' },
        { id: 'out', direction: 'out', valueType: 'string' },
      ],
    })

    // Mismatched port types rejected
    const badType = validateCompositionGraph(
      {
        compositionId: 'bad-types',
        exportedOperation: 'run',
        nodes: [
          { nodeId: 'A', definitionId: numMeters.definitionId, revisionId: numMeters.revisionId },
          { nodeId: 'B', definitionId: strNode.definitionId, revisionId: strNode.revisionId },
        ],
        edges: [
          { id: 'w1', fromNodeId: 'A', fromPort: 'out', toNodeId: 'B', toPort: 'in' },
        ],
      },
      catalog,
    )
    expect(badType.ok).toBe(false)
    expect(badType.error?.code).toBe('port_type_mismatch')

    // Instantaneous zero-delay cycle rejected with full cyclePath
    const badCycle = validateCompositionGraph(
      {
        compositionId: 'bad-cycle',
        exportedOperation: 'run',
        nodes: [
          { nodeId: 'A', definitionId: numMeters.definitionId, revisionId: numMeters.revisionId },
          { nodeId: 'B', definitionId: numMeters.definitionId, revisionId: numMeters.revisionId },
        ],
        edges: [
          { id: 'w1', fromNodeId: 'A', fromPort: 'out', toNodeId: 'B', toPort: 'in', delaySteps: 0 },
          { id: 'w2', fromNodeId: 'B', fromPort: 'out', toNodeId: 'A', toPort: 'in' },
        ],
      },
      catalog,
    )
    expect(badCycle.ok).toBe(false)
    expect(badCycle.error?.code).toBe('instantaneous_cycle')
    expect(badCycle.error?.details.cyclePath).toEqual(['A', 'B', 'A'])
  })

  test('executes declared delayed feedback (z^-1) deterministically across multiple steps', async () => {
    const catalog = new BlockReuseCatalog()
    const { revision: adderRev } = await admitProgram(catalog, {
      definitionId: 'node.accumulator',
      kind: 'headless_function',
      entryPoint: 'acc.js',
      exportName: 'step',
      files: {
        'acc.js': 'export function step(ports) { return Number(ports.delta) + Number(ports.prev); }',
      },
      ports: [
        { id: 'delta', direction: 'in', valueType: 'number' },
        { id: 'prev', direction: 'in', valueType: 'number' },
        { id: 'sum', direction: 'out', valueType: 'number' },
      ],
    })

    const delayedComp = await catalog.registerComposition({
      definitionId: 'comp.delayed-accumulator',
      graph: {
        compositionId: 'comp.delayed-accumulator',
        exportedOperation: 'accumulate',
        outputNodeId: 'acc',
        nodes: [
          {
            nodeId: 'acc',
            definitionId: adderRev.definitionId,
            revisionId: adderRev.revisionId,
            exportName: 'step',
          },
        ],
        inputBindings: [{ toNodeId: 'acc', toPort: 'delta' }],
        edges: [
          {
            id: 'fb-z1',
            fromNodeId: 'acc',
            fromPort: 'sum',
            toNodeId: 'acc',
            toPort: 'prev',
            delaySteps: 1,
            initialValue: 10,
          },
        ],
      },
    })

    const res = await catalog.executePinned(
      { definitionId: delayedComp.definitionId, revisionId: delayedComp.revisionId },
      1,
      { steps: 4, stepInputs: [2, 3, 5, 7] },
    )
    // t=0: 10+2=12, t=1: 12+3=15, t=2: 15+5=20, t=3: 20+7=27
    expect(res.stepOutputs.map((s) => s.nodeOutputs.acc)).toEqual([12, 15, 20, 27])
    expect(res.output).toBe(27)
  })

  test('enforces AbortSignal & activationEpoch cancellation, child failure containment, resource limits, and zero leaked subscriptions', async () => {
    const catalog = new BlockReuseCatalog()
    const activeSubs = new Set<string>()
    const subscriptionTracker = {
      subscribe(id: string) {
        activeSubs.add(id)
        return () => {
          activeSubs.delete(id)
        }
      },
    }

    const { revision: okNode } = await admitProgram(catalog, {
      definitionId: 'node.ok',
      kind: 'headless_function',
      entryPoint: 'ok.js',
      exportName: 'run',
      files: { 'ok.js': 'export function run(x) { return x + 1; }' },
    })
    const { revision: failNode } = await admitProgram(catalog, {
      definitionId: 'node.fail',
      kind: 'headless_function',
      entryPoint: 'fail.js',
      exportName: 'run',
      files: { 'fail.js': 'export function run() { throw new Error("boom-child"); }' },
    })
    const { revision: loopNode } = await admitProgram(catalog, {
      definitionId: 'node.timeout',
      kind: 'headless_function',
      entryPoint: 'loop.js',
      exportName: 'run',
      files: { 'loop.js': 'export function run() { while (true) {} }' },
    })
    const { revision: memNode } = await admitProgram(catalog, {
      definitionId: 'node.oom',
      kind: 'headless_function',
      entryPoint: 'oom.js',
      exportName: 'run',
      files: {
        'oom.js': 'export function run() { var a = []; for (var i = 0; i < 1e7; i++) a.push("xxxxxxxxxx"); return a.length; }',
      },
    })

    // 1. Child failure containment + zero partial instance state commit
    const failComp = await catalog.registerComposition({
      definitionId: 'comp.fail-chain',
      graph: {
        compositionId: 'comp.fail-chain',
        exportedOperation: 'run',
        nodes: [
          { nodeId: 'n1', definitionId: okNode.definitionId, revisionId: okNode.revisionId },
          { nodeId: 'n2', definitionId: failNode.definitionId, revisionId: failNode.revisionId },
        ],
        edges: [
          { id: 'e1', fromNodeId: 'n1', fromPort: 'out', toNodeId: 'n2', toPort: 'in' },
        ],
      },
    })
    catalog.createInstance({
      instanceId: 'inst-atomic',
      definitionId: failComp.definitionId,
      initialState: { committed: 'initial-safe-state' },
    })
    await expect(
      catalog.invokeInstanceOperation('inst-atomic', 'run', 5, {
        subscriptionTracker,
      }),
    ).rejects.toMatchObject({ code: 'child_step_failed' })
    expect(catalog.getInstance('inst-atomic')?.stateSnapshot).toEqual({
      committed: 'initial-safe-state',
    })
    expect(catalog.getInstance('inst-atomic')?.invocationCount).toBe(0)
    expect(activeSubs.size).toBe(0)

    // 2. AbortSignal cancellation
    const controller = new AbortController()
    await expect(
      executeRevisionHeadless(
        catalog,
        { definitionId: okNode.definitionId, revisionId: okNode.revisionId },
        1,
        {
          signal: controller.signal,
          subscriptionTracker,
          onBeforeNodeStep: () => controller.abort(),
        },
      ),
    ).resolves.toMatchObject({ output: 2 }) // single leaf has no composition step hook; test via composition:

    const chainComp = await catalog.registerComposition({
      definitionId: 'comp.two-step',
      graph: {
        compositionId: 'comp.two-step',
        exportedOperation: 'run',
        nodes: [
          { nodeId: 'n1', definitionId: okNode.definitionId, revisionId: okNode.revisionId },
          { nodeId: 'n2', definitionId: okNode.definitionId, revisionId: okNode.revisionId },
        ],
        edges: [{ id: 'e1', fromNodeId: 'n1', fromPort: 'out', toNodeId: 'n2', toPort: 'in' }],
      },
    })
    const abortCtrl = new AbortController()
    await expect(
      executeRevisionHeadless(
        catalog,
        { definitionId: chainComp.definitionId, revisionId: chainComp.revisionId },
        1,
        {
          signal: abortCtrl.signal,
          subscriptionTracker,
          onBeforeNodeStep: ({ nodeId }) => {
            if (nodeId === 'n2') abortCtrl.abort()
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'cancelled_or_stale_epoch' })
    expect(activeSubs.size).toBe(0)

    // 3. Stale activationEpoch fences late completion
    let currentEpoch = 1
    await expect(
      executeRevisionHeadless(
        catalog,
        { definitionId: chainComp.definitionId, revisionId: chainComp.revisionId },
        1,
        {
          activationEpoch: 1,
          getCurrentEpoch: () => currentEpoch,
          subscriptionTracker,
          onBeforeNodeStep: ({ nodeId }) => {
            if (nodeId === 'n2') currentEpoch = 2
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'cancelled_or_stale_epoch' })
    expect(activeSubs.size).toBe(0)

    // 4. Resource bounds: steps, recursion, fanout, timeout, memory
    await expect(
      executeRevisionHeadless(
        catalog,
        { definitionId: chainComp.definitionId, revisionId: chainComp.revisionId },
        1,
        { limits: { maxSteps: 1 }, subscriptionTracker },
      ),
    ).rejects.toMatchObject({
      code: 'resource_limit_exceeded',
      details: { limitKind: 'steps' },
    })

    await expect(
      executeRevisionHeadless(
        catalog,
        { definitionId: chainComp.definitionId, revisionId: chainComp.revisionId },
        1,
        { limits: { maxRecursionDepth: 0 }, subscriptionTracker },
      ),
    ).rejects.toMatchObject({
      code: 'resource_limit_exceeded',
      details: { limitKind: 'recursion' },
    })

    const fanoutComp = await catalog.registerComposition({
      definitionId: 'comp.fanout',
      graph: {
        compositionId: 'comp.fanout',
        exportedOperation: 'run',
        nodes: [
          { nodeId: 'src', definitionId: okNode.definitionId, revisionId: okNode.revisionId },
          { nodeId: 'b1', definitionId: okNode.definitionId, revisionId: okNode.revisionId },
          { nodeId: 'b2', definitionId: okNode.definitionId, revisionId: okNode.revisionId },
          { nodeId: 'b3', definitionId: okNode.definitionId, revisionId: okNode.revisionId },
        ],
        edges: [
          { id: 'f1', fromNodeId: 'src', fromPort: 'out', toNodeId: 'b1', toPort: 'in' },
          { id: 'f2', fromNodeId: 'src', fromPort: 'out', toNodeId: 'b2', toPort: 'in' },
          { id: 'f3', fromNodeId: 'src', fromPort: 'out', toNodeId: 'b3', toPort: 'in' },
        ],
      },
    })
    await expect(
      executeRevisionHeadless(
        catalog,
        { definitionId: fanoutComp.definitionId, revisionId: fanoutComp.revisionId },
        1,
        { limits: { maxFanout: 2 }, subscriptionTracker },
      ),
    ).rejects.toMatchObject({
      code: 'resource_limit_exceeded',
      details: { limitKind: 'fanout' },
    })

    await expect(
      executeRevisionHeadless(
        catalog,
        { definitionId: loopNode.definitionId, revisionId: loopNode.revisionId },
        1,
        { limits: { timeoutMs: 40 }, subscriptionTracker },
      ),
    ).rejects.toMatchObject({
      code: 'resource_limit_exceeded',
      details: { limitKind: 'timeout' },
    })

    await expect(
      executeRevisionHeadless(
        catalog,
        { definitionId: memNode.definitionId, revisionId: memNode.revisionId },
        1,
        { limits: { memoryLimitBytes: 2 * 1024 * 1024 }, subscriptionTracker },
      ),
    ).rejects.toMatchObject({
      code: 'resource_limit_exceeded',
      details: { limitKind: 'memory' },
    })
    expect(activeSubs.size).toBe(0)
  })
})

describe('BS-017: Two-Phase Staging->Commit Fault, Projection Rebuild, 3-Way Merge & Schema Guard', () => {
  test('recovers cleanly from fault between blob staging and catalog commit, rebuilds lagging projection, and guards schema writes', async () => {
    const storage = createMemoryReuseStorage()
    const catalog = new BlockReuseCatalog({ storage })

    const { revision: rev1 } = await admitProgram(catalog, {
      definitionId: 'block.transactional',
      kind: 'headless_function',
      entryPoint: 'index.js',
      exportName: 'run',
      files: { 'index.js': 'export function run(x) { return x + 1; }' },
    })
    const acceptedRootBeforeFault = catalog.root

    // Phase 1 stages blob, then fault hits before Phase 2 catalog commit
    const candidateRev2 = {
      ...rev1,
      revisionId: 'rev-2-candidate',
      version: '2.0.0',
      schemaVersion: 2,
      files: { 'index.js': 'export function run(x) { return x + 100; }' },
      artifactDigests: [],
    }
    await expect(
      catalog.commitRevision(candidateRev2, {
        injectFaultBeforeCatalogCommit: true,
      }),
    ).rejects.toMatchObject({ code: 'catalog_commit_fault' })

    // Reopen after crash: MUST see prior accepted rev1 with zero dangling refs!
    const reopenedAfterFault = new BlockReuseCatalog({ storage })
    expect(reopenedAfterFault.root).toBe(acceptedRootBeforeFault)
    expect(
      reopenedAfterFault.getLatestRevision('block.transactional')?.revisionId,
    ).toBe(rev1.revisionId)
    expect(
      reopenedAfterFault.getRevision('block.transactional', 'rev-2-candidate'),
    ).toBeUndefined()

    // Retry commits cleanly!
    const committedRev2 = await reopenedAfterFault.commitRevision(candidateRev2)
    expect(committedRev2.revisionId).toBe('rev-2-candidate')
    expect(
      reopenedAfterFault.getLatestRevision('block.transactional')?.revisionId,
    ).toBe('rev-2-candidate')

    // Lagging projection refused until deterministic rebuild
    reopenedAfterFault.simulateProjectionLag()
    expect(() =>
      reopenedAfterFault.selectFromProjection('block.transactional'),
    ).toThrow(ReuseRefusalError)
    try {
      reopenedAfterFault.selectFromProjection('block.transactional')
    } catch (err) {
      expect((err as ReuseRefusalError).code).toBe('stale_projection')
    }

    const rebuilt = reopenedAfterFault.rebuildProjections()
    expect(rebuilt.projectedAtRoot).toBe(reopenedAfterFault.root)
    expect(
      reopenedAfterFault.selectFromProjection('block.transactional')
        .latestRevisionId,
    ).toBe('rev-2-candidate')

    // Incompatible historical view schema v1 cannot write to current schema v2
    reopenedAfterFault.createInstance({
      instanceId: 'inst-v2',
      definitionId: 'block.transactional',
    })
    expect(() =>
      reopenedAfterFault.setInstanceSettings(
        'inst-v2',
        { foo: 'bar' },
        { viewSchemaVersion: 1 },
      ),
    ).toThrow(ReuseRefusalError)
  })

  test('3-way structural merge retains non-overlapping move + predicate fix, and surfaces structured conflict on upstream required role deletion', () => {
    const base: MergeableCompositionDoc = {
      compositionId: 'comp.review-layout',
      revisionId: 'rev-base',
      schemaVersion: 1,
      roles: {
        'role.grouper': { roleId: 'role.grouper', required: true, label: 'Grouper' },
        'role.filter': { roleId: 'role.filter', required: true, label: 'Filter control' },
      },
      slots: {
        toolbar: { slotId: 'toolbar', roleId: 'role.filter', required: true, maxItems: 2 },
        sidebar: { slotId: 'sidebar', required: false, maxItems: 2 },
        main: { slotId: 'main', roleId: 'role.grouper', required: true, maxItems: 1 },
      },
      placements: {
        pFilter: {
          placementId: 'pFilter',
          instanceId: 'inst-filter',
          parentId: 'root',
          slotId: 'toolbar',
          roleId: 'role.filter',
          order: 0,
        },
        pGrouper: {
          placementId: 'pGrouper',
          instanceId: 'inst-grouper',
          parentId: 'root',
          slotId: 'main',
          roleId: 'role.grouper',
          order: 0,
        },
      },
      implementations: {
        'fn.grouper': {
          definitionId: 'fn.grouper',
          revisionId: 'rev-1',
          source: 'export function group(x) { return x; }',
          exportName: 'group',
        },
      },
      settings: { otherLabel: 'Other' },
    }

    // Left moves control placement `pFilter` to sidebar (while keeping toolbar non-required or adding sibling)
    const baseFlexible: MergeableCompositionDoc = {
      ...base,
      slots: {
        ...base.slots,
        toolbar: { slotId: 'toolbar', required: false, maxItems: 2 },
      },
    }
    const leftMovedControl: MergeableCompositionDoc = {
      ...baseFlexible,
      revisionId: 'rev-left',
      placements: {
        ...baseFlexible.placements,
        pFilter: {
          ...baseFlexible.placements.pFilter!,
          parentId: 'pane-2',
          slotId: 'sidebar',
          order: 1,
        },
      },
    }
    // Right repairs the grouping function predicate
    const rightFixedPredicate: MergeableCompositionDoc = {
      ...baseFlexible,
      revisionId: 'rev-right',
      implementations: {
        'fn.grouper': {
          definitionId: 'fn.grouper',
          revisionId: 'rev-2',
          source: 'export function group(x) { return x.filter(Boolean); }',
          exportName: 'group',
        },
      },
    }

    const cleanMerge = mergeCompositions(
      baseFlexible,
      leftMovedControl,
      rightFixedPredicate,
    )
    expect(cleanMerge.status).toBe('merged')
    if (cleanMerge.status === 'merged') {
      expect(cleanMerge.merged.placements.pFilter?.slotId).toBe('sidebar')
      expect(cleanMerge.merged.placements.pFilter?.parentId).toBe('pane-2')
      expect(cleanMerge.merged.implementations['fn.grouper']?.source).toContain(
        'filter(Boolean)',
      )
    }

    // Conflict: upstream deletes required role `role.filter` while local branch moves `pFilter`
    const rightDeletedRole: MergeableCompositionDoc = {
      ...baseFlexible,
      revisionId: 'rev-upstream-del',
      roles: {
        'role.grouper': baseFlexible.roles['role.grouper']!,
      },
    }
    const conflictMerge = mergeCompositions(
      baseFlexible,
      leftMovedControl,
      rightDeletedRole,
    )
    expect(conflictMerge.status).toBe('conflict')
    if (conflictMerge.status === 'conflict') {
      expect(conflictMerge.preservedLastUsableRevision).toBe('rev-base')
      expect(conflictMerge.conflicts.some((c) => c.code === 'role_deleted_conflict')).toBe(
        true,
      )
      expect(conflictMerge.preservedDocument.roles['role.filter']).toBeDefined()
    }
  })
})

describe('Typed /api/apps/v1/* Reuse Client & Discoverable blocks.reuse Agent Operation', () => {
  test('client calls native /api/apps/v1/* endpoints (never /mcp) and surfaces HTTP 409 stale_basis_conflict', async () => {
    const seenUrls: Array<string> = []
    const seenPostHeaders: Array<Record<string, string>> = []
    const client = createBlockReuseClient({
      baseUrl: 'https://theorem.local/api/apps/v1',
      getHeaders: () => ({
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-test-token',
      }),
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url)
        seenUrls.push(u)
        if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
          seenPostHeaders.push((init?.headers as Record<string, string>) ?? {})
        }
        if (u.endsWith('/reuse/admit')) {
          return new Response(
            JSON.stringify({
              code: 'stale_basis_conflict',
              message: 'Stale basis',
              currentRevision: 'rev-2',
              baseRevision: 'rev-1',
            }),
            { status: 409 },
          )
        }
        if (u.endsWith('/reuse/revisions') && (init?.method ?? 'GET') === 'POST') {
          return new Response(
            JSON.stringify({ digest: 'sha256:4242', bytes: '42' }),
            { status: 200 },
          )
        }
        if (u.includes('/reuse/revisions') && (init?.method ?? 'GET') === 'GET') {
          return new Response(
            JSON.stringify({
              revision: { definitionId: 'def-1', revisionId: 'rev-1' },
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/reuse/instances')) {
          return new Response(
            JSON.stringify({
              promotion: {
                preview: {
                  definitionId: 'def-1',
                  sourceInstanceId: 'inst-1',
                  settingKeys: ['otherLabel'],
                  affectedInstances: ['inst-1'],
                  affectedDeclarations: [],
                  currentDefaults: { otherLabel: 'Other' },
                  proposedDefaults: { otherLabel: 'Root' },
                },
                newRevision: { definitionId: 'def-1', revisionId: 'rev-2' },
              },
            }),
            { status: 200 },
          )
        }
        return new Response(
          JSON.stringify({ projectedAtRoot: 'sha256:abc', projectedAtSeq: 3 }),
          { status: 200 },
        )
      }) as typeof fetch,
    })

    const staged = await client.stageBlob({ text: 'hello' })
    expect(staged).toEqual({ digest: 'sha256:4242', bytes: 42 })
    const rebuilt = await client.rebuildProjections()
    expect(rebuilt).toEqual({ projectedAtRoot: 'sha256:abc', projectedAtSeq: 3 })
    const fetchedRev = await client.getRevision({
      definitionId: 'def-1',
      revisionId: 'rev-1',
    })
    expect(fetchedRev.revisionId).toBe('rev-1')
    const promoted = await client.promoteOverrides({
      definitionId: 'def-1',
      instanceId: 'inst-1',
      settingKeys: ['otherLabel'],
      authority: { actor: 'alice', canEditDefinition: true },
    })
    expect(promoted.impact.proposedDefaults.otherLabel).toBe('Root')
    expect(promoted.revision?.revisionId).toBe('rev-2')
    await expect(
      client.admitProgram({
        definitionId: 'x',
        kind: 'value',
        value: 1,
        expectedRevision: 'rev-1',
      }),
    ).rejects.toMatchObject({ code: 'stale_basis_conflict' })
    expect(seenUrls.every((u) => u.includes('/api/apps/v1/') && !u.includes('/mcp'))).toBe(
      true,
    )
    expect(
      seenPostHeaders.every(
        (h) => h['x-csrf-token'] === 'csrf-test-token' && Boolean(h['idempotency-key']),
      ),
    ).toBe(true)
  })

  test('blocks.reuse operation is discoverable in clientSurfaceTurnOptions when active and executes reuse actions', async () => {
    // Inactive by default so default turns stay within cap
    expect(
      clientSurfaceTurnOptions().clientOperations.some(
        (op) => op.name === BLOCKS_REUSE_OPERATE,
      ),
    ).toBe(false)

    useBlockReuseStore.getState().setActiveForTurn(true)
    expect(
      clientSurfaceTurnOptions().clientOperations.some(
        (op) => op.name === BLOCKS_REUSE_OPERATE,
      ),
    ).toBe(true)

    const catalog = new BlockReuseCatalog()
    const admitted = await answerBlockReuseRequest(
      {
        runId: 'r1',
        requestRef: 'req-1',
        operation: BLOCKS_REUSE_OPERATE,
        expectedRevision: 0,
        args: {
          action: 'admit',
          program: {
            definitionId: 'agent.fn',
            kind: 'headless_function',
            entryPoint: 'index.js',
            exportName: 'greet',
            files: { 'index.js': 'export function greet(name) { return "hi:" + name; }' },
          },
        },
      },
      catalog,
    )
    expect(admitted.outcome).toBe('applied')
    const revId = String(admitted.result?.revisionId)

    const executed = await answerBlockReuseRequest(
      {
        runId: 'r1',
        requestRef: 'req-2',
        operation: BLOCKS_REUSE_OPERATE,
        expectedRevision: 1,
        args: {
          action: 'execute_pinned',
          definitionId: 'agent.fn',
          revisionId: revId,
          input: 'theorem',
        },
      },
      catalog,
    )
    expect(executed.outcome).toBe('applied')
    expect((executed.result?.execution as { output: unknown })?.output).toBe(
      'hi:theorem',
    )
  })
})
