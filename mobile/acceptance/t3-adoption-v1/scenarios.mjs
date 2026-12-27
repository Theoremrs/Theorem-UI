import assert from 'node:assert/strict';
import { equal, unchanged, one, committedSelection, noReplay, contained, squircle, generatedCases } from './oracles.mjs';

const test = (id, title, fixture, run) => ({ id, title, fixture, run });
const threadKey = value => ({ environmentId: value.environmentId, conversationId: value.conversationId });
const awaitUI = async f => { await f.settle(); return f.observe(); };
const accepted = result => assert.equal(result.status, 'accepted', 'successful control must be accepted');

export const scenarios = [
  test('MT3-T01', 'Chat send survives lost acknowledgement without duplicate work', 'chat', async f => {
    await f.fault('drop-next-command-response', { afterCommit: true });
    await f.ui('type-draft', { text: 'one durable message' });
    const send = await f.ui('send');
    assert.ok(send.commandId);
    await f.ui('relaunch'); await f.fault('clear'); await f.ui('reconnect');
    await awaitUI(f);
    const owner = await f.owner('conversation');
    one(owner.messages, m => m.commandId === send.commandId && m.text === 'one durable message', 'one durable message');
    noReplay(owner.runStarts, send.commandId);
    equal((await f.observe()).messages.map(m => m.id), owner.messages.map(m => m.id));
  }),
  test('MT3-T02', 'Draft and canonical selection survive navigation, resize and relaunch', 'chat', async f => {
    const initial = await f.observe(); const text = 'Preserve 日本語, café and 🙂';
    await f.ui('type-draft', { text });
    for (const view of ['git', 'settings', 'computer', 'chat']) await f.ui('open-view', { view });
    await f.ui('resize', { width: 500, height: 800 }); await f.ui('resize', { width: 1024, height: 768 });
    await f.ui('relaunch'); const actual = await awaitUI(f);
    equal(threadKey(actual), threadKey(initial)); equal(actual.draft, text);
    equal((await f.owner('conversation')).messages.length, 0, 'typing/navigation is not a send');
  }),
  test('MT3-T03', 'Detach preserves execution; explicit Stop controls the intended run', 'running-chat', async f => {
    const before = await f.owner('run');
    await f.ui('open-view', { view: 'settings' }); await f.ui('background'); await f.ui('relaunch');
    const detached = await f.owner('run'); equal(detached.stopCommands, before.stopCommands); equal(detached.status, 'running');
    await f.ui('open-view', { view: 'chat' }); const stop = await f.ui('stop-run'); accepted(stop);
    await awaitUI(f); const after = await f.owner('run');
    assert.equal(after.stopCommands.length, before.stopCommands.length + 1); equal(after.stopCommands.at(-1).runId, before.runId);
    equal(after.status, 'stopped');
  }),
  test('MT3-T04', 'Approval race settles once and reconnect never replays a decision', 'approval', async f => {
    const approval = await f.owner('approval');
    await f.host('decide-approval', { approvalId: approval.id, choice: 'approve', actor: 'second-client' });
    const stale = await f.ui('decide-approval', { approvalId: approval.id, choice: 'approve' });
    assert.ok(['already-resolved', 'stale'].includes(stale.status));
    await f.ui('background'); await f.ui('reconnect'); const view = await awaitUI(f);
    const final = await f.owner('approval'); equal(final.decisions.length, 1); equal(final.effects.length, 1);
    assert.ok(!view.actionableApprovalIds.includes(approval.id));
    const next = await f.host('new-approval'); accepted(await f.ui('decide-approval', { approvalId: next.id, choice: 'approve' }));
    await awaitUI(f);
    equal((await f.owner('approval', { id: next.id })).decisions.length, 1, 'valid current approval works');
  }),
  test('MT3-T05', 'Whole-file commit includes selected content and preserves unrelated index', 'git-selection', async f => {
    const before = await f.git('primary');
    const result = await f.ui('commit-selected', { repository: 'primary', paths: ['selected.txt'], message: 'Selected only', expectedHead: before.head }); accepted(result);
    await awaitUI(f); committedSelection(before, await f.git('primary'), ['selected.txt']);
  }),
  test('MT3-T06', 'Related repository mutation preserves every target identity', 'git-two-repositories', async f => {
    const primary = await f.git('primary'); const related = await f.git('related'); const thread = await f.owner('thread');
    await f.ui('select-repository', { repository: 'related' });
    accepted(await f.ui('commit-selected', { repository: 'related', paths: ['selected.txt'], message: 'Related only', expectedHead: related.head }));
    await awaitUI(f); unchanged(primary, await f.git('primary')); committedSelection(related, await f.git('related'), ['selected.txt']);
    equal((await f.owner('thread')).branch, thread.branch, 'related repo cannot rewrite parent thread branch');
    const receipt = await f.owner('last-scm-receipt');
    equal(receipt.target, related.identity, 'environment/workspace/repository/checkout target is exact');
  }),
  test('MT3-T07', 'Stale Git HEAD cannot apply a previously previewed mutation', 'git-selection', async f => {
    const before = await f.git('primary'); await f.ui('open-commit', { repository: 'primary' });
    await f.host('advance-head', { repository: 'primary' }); const advanced = await f.git('primary');
    const result = await f.ui('commit-selected', { repository: 'primary', paths: ['selected.txt'], message: 'Stale', expectedHead: before.head });
    equal(result.status, 'stale'); unchanged(advanced, await f.git('primary'));
    accepted(await f.ui('commit-selected', { repository: 'primary', paths: ['selected.txt'], message: 'Fresh', expectedHead: advanced.head }));
    await awaitUI(f);
    assert.notEqual((await f.git('primary')).head, advanced.head, 'fresh successful control');
  }),
  test('MT3-T08', 'Non-fast-forward push remains rejected without force or replay', 'git-diverged', async f => {
    const before = await f.git('remote');
    equal((await f.ui('push', { repository: 'primary' })).status, 'non-fast-forward');
    await f.ui('reconnect'); unchanged(before, await f.git('remote'));
    const audit = await f.owner('scm-command-audit'); assert.equal(audit.filter(x => x.force).length, 0);
    equal(audit.filter(x => x.operation === 'push').length, 1);
    await f.host('prepare-fast-forward', { repository: 'primary' }); accepted(await f.ui('push', { repository: 'primary' }));
    await awaitUI(f);
    equal((await f.git('remote')).head, (await f.git('primary')).head);
  }),
  test('MT3-T09', 'Settings preserve scope, effective state and offline failure', 'scoped-settings', async f => {
    const before = await f.owner('settings');
    accepted(await f.ui('set-setting', { scope: 'client', key: 'density', value: 'compact' }));
    await awaitUI(f);
    unchanged(before, await f.owner('settings'), 'client preference cannot mutate environment');
    accepted(await f.ui('set-setting', { scope: 'project', target: 'project-A', key: 'fixture.mode', value: 'on' }));
    await awaitUI(f); await f.ui('relaunch'); equal((await awaitUI(f)).settings.local.density, 'compact');
    const stored = await f.owner('settings'); equal(stored.projects['project-A']['fixture.mode'], 'on'); equal(stored.projects['project-B'], before.projects['project-B']);
    await f.fault('environment-offline', { target: 'environment-A' });
    const failed = await f.ui('set-setting', { scope: 'environment', target: 'environment-A', key: 'fixture.mode', value: 'off' });
    assert.ok(['unavailable', 'pending-unconfirmed'].includes(failed.status));
    unchanged(stored, await f.owner('settings'), 'unavailable target cannot fall back to another scope');
    assert.notEqual((await f.observe()).settings.remoteWriteStatus, 'saved');
  }),
  test('MT3-T10', 'Threads remain environment-scoped; rename/archive honor active-run semantics', 'two-environments-same-local-id', async f => {
    await f.ui('select-thread', { environment: 'environment-A', id: 'shared-local-id' });
    accepted(await f.ui('rename-thread', { title: 'A renamed' }));
    await awaitUI(f);
    equal((await f.owner('thread')).title, 'A renamed', 'successful rename applies to the selected owner');
    equal((await f.owner('thread', { environment: 'environment-B', id: 'shared-local-id' })).title, 'B original');
    equal((await f.ui('archive-thread')).status, 'active-run-blocked');
    equal((await f.owner('run')).status, 'running');
    await f.host('finish-run'); accepted(await f.ui('archive-thread'));
    await awaitUI(f); assert.equal((await f.owner('thread')).archived, true); accepted(await f.ui('restore-thread'));
    await awaitUI(f);
    equal((await f.owner('thread')).archived, false);
  }),
  test('MT3-T11', 'Resting composer is a native Liquid Glass continuous-corner squircle', 'native-composer-rest', async f => {
    await f.ui('dismiss-keyboard'); const view = await awaitUI(f); squircle(view);
    equal(view.draft, ''); assert.ok(view.controls.accessibleNames.includes('Attach'));
    assert.ok(view.controls.accessibleNames.some(name => /model|recipient/i.test(name)));
    assert.equal(typeof view.capabilities.voice, 'boolean', 'voice capability must be supplied by a real provider');
    const voiceControls = view.controls.accessibleNames.filter(name => /microphone|dictat|voice/i.test(name));
    if (view.capabilities.voice) assert.ok(voiceControls.length > 0, 'real voice capability has a labelled control');
    else {
      equal(voiceControls, [], 'do not show a nonfunctional microphone');
      assert.ok(view.controls.accessibleNames.includes('Send'), 'normal Send is exposed without voice');
    }
    assert.ok(view.evidence.screenshot, 'capture native rendering for separate human review');
  }),
  test('MT3-T12', 'Keyboard and text growth preserve selection, draft and unobstructed controls', 'native-composer-rest', async f => {
    await f.ui('type-draft', { text: 'Long draft\n'.repeat(24) }); await f.ui('set-selection', { start: 7, end: 14 });
    const before = await f.observe();
    for (const textScale of [1, 1.6, 2]) {
      await f.ui('set-text-scale', { value: textScale }); await f.ui('show-keyboard'); const view = await awaitUI(f);
      equal(view.draft, before.draft); equal(view.selection, before.selection); equal(view.input.instanceId, before.input.instanceId);
      contained(view.composer, view.unobstructedViewport); contained(view.controls, view.composer);
      assert.equal(view.input.scrollEnabled, true);
    }
  }),
  test('MT3-T13', 'Accessibility material changes retain usable actions and the mounted editor', 'native-composer-rest', async f => {
    await f.ui('type-draft', { text: 'Keep this draft' }); const before = await f.observe();
    await f.ui('set-accessibility', { reduceTransparency: true, reduceMotion: true }); const after = await awaitUI(f);
    equal(after.material, 'opaque'); equal(after.draft, before.draft); equal(after.input.instanceId, before.input.instanceId);
    assert.ok(after.focusOrder.includes('composer-input') && after.focusOrder.includes('send'));
    equal(after.hiddenEssentialActions, []); accepted(await f.ui('send', { inputMethod: 'accessibility-action' }));
    await awaitUI(f);
    one((await f.owner('conversation')).messages, x => x.text === 'Keep this draft', 'accessible successful send');
  }),
  test('MT3-T14', 'Terminal persists after detach; stale disconnected input is never replayed', 'terminal', async f => {
    await f.ui('attach-terminal'); await f.ui('terminal-input', { data: "printf 'terminal-ok\\n'\n" });
    await f.ui('resize-terminal', { cols: 80, rows: 24 }); await awaitUI(f); await f.ui('close-terminal');
    const detached = await f.owner('terminal'); equal(detached.running, true); assert.ok(detached.output.includes('terminal-ok'));
    await f.ui('attach-terminal'); await f.fault('terminal-offline');
    await f.ui('terminal-input', { data: 'STALE_INPUT_SENTINEL\n' }); await f.fault('clear'); await f.ui('reconnect');
    await awaitUI(f);
    const after = await f.owner('terminal'); assert.ok(!after.receivedInput.includes('STALE_INPUT_SENTINEL'));
    equal(after.sessionId, detached.sessionId); equal(after.cols, 80); equal(after.rows, 24);
  }),
  test('MT3-T15', 'Branch occupancy and worktree selection protect other checkouts', 'git-worktrees', async f => {
    const occupied = await f.git('occupied-worktree');
    equal((await f.ui('checkout-branch', { repository: 'primary', branch: 'occupied' })).status, 'branch-in-use');
    unchanged(occupied, await f.git('occupied-worktree'));
    accepted(await f.ui('create-worktree', { repository: 'primary', branch: 'mobile-task' }));
    await awaitUI(f);
    const worktree = await f.git('created-worktree'); equal(worktree.branch, 'mobile-task');
    unchanged(occupied, await f.git('occupied-worktree')); equal((await f.observe()).checkoutId, worktree.identity.checkoutId);
  }),
  test('MT3-T16', 'Pull-request actions bind current head and expose conflicts', 'fixture-pr', async f => {
    const before = await f.owner('pull-request'); await f.ui('open-pr');
    await f.host('advance-pr-head'); equal((await f.ui('merge-pr', { expectedHead: before.head })).status, 'stale');
    await f.host('set-pr-conflict', { value: true }); const conflict = await f.owner('pull-request');
    equal((await f.ui('merge-pr', { expectedHead: conflict.head })).status, 'conflicted'); equal((await f.owner('pull-request')).merged, false);
    await f.host('set-pr-conflict', { value: false }); const fresh = await f.owner('pull-request');
    accepted(await f.ui('merge-pr', { expectedHead: fresh.head, method: fresh.allowedMergeMethods[0] }));
    await awaitUI(f);
    equal((await f.owner('pull-request')).mergeEffects.length, 1);
  }),
  test('MT3-T17', 'General conversation and object references survive T3 UI adoption', 'no-repository-chat', async f => {
    const ref = await f.host('create-object-reference', { mode: 'pinned' });
    await f.ui('attach-reference', { reference: ref }); await f.ui('type-draft', { text: 'Explain this' }); accepted(await f.ui('send'));
    await awaitUI(f);
    const message = one((await f.owner('conversation')).messages, m => m.text === 'Explain this', 'ordinary conversation works');
    equal(message.references, [ref]); equal(message.workspaceRequired, false);
    await f.ui('open-reference', { reference: ref }); const view = await awaitUI(f);
    equal(view.objectId, ref.objectId); equal(view.objectRevision, ref.revision);
  }),
  test('MT3-T18', 'Unknown SCM outcomes are reconciled or remain explicitly unresolved', 'git-selection', async f => {
    const before = await f.git('primary');
    await f.fault('drop-scm-response-and-delay-receipt', { afterEffect: true });
    const result = await f.ui('commit-selected', { repository: 'primary', paths: ['selected.txt'], message: 'Uncertain once', expectedHead: before.head });
    assert.ok(result.commandId); await f.ui('background'); await f.ui('relaunch'); await f.ui('reconnect');
    const uncertain = await awaitUI(f); equal(uncertain.scmOutcome, 'unconfirmed');
    committedSelection(before, await f.git('primary'), ['selected.txt']);
    await f.ui('reconcile-command', { commandId: result.commandId });
    await awaitUI(f);
    equal((await f.git('primary')).commitCount, before.commitCount + 1, 'reconciliation cannot create a second commit');
    await f.fault('release-receipt'); await f.ui('reconcile-command', { commandId: result.commandId });
    equal((await awaitUI(f)).scmOutcome, 'confirmed');
    noReplay((await f.owner('scm-command-audit')).filter(x => x.effectCommitted), result.commandId);
  }),
];

export const properties = [
  test('MT3-P01', 'Duplicate/reordered deliveries and restart converge without cursor loss', 'event-recovery', async (f, c) => {
    await f.fault('hold-events');
    for (let i = 0; i < c.repeats + 2; i++) await f.host('append-message', { text: `${c.text}-${i}` });
    await f.fault('deliver-held-events', { order: 'reverse', duplicates: c.repeats, leaveGap: true });
    await f.ui('relaunch'); await f.fault('clear'); await f.ui('reconnect'); const view = await awaitUI(f);
    const owner = await f.owner('conversation');
    equal(view.messages.map(x => [x.id, x.text]), owner.messages.map(x => [x.id, x.text]));
    equal(view.appliedCursor, owner.eventCursor); equal(new Set(view.messages.map(x => x.id)).size, view.messages.length);
  }),
  test('MT3-P02', 'Repeated delivery of one durable command has one effect', 'chat', async (f, c) => {
    await f.fault('duplicate-command-delivery', { copies: c.repeats });
    await f.ui('type-draft', { text: c.text }); const sent = await f.ui('send');
    await f.ui('relaunch'); await f.fault('clear'); await f.ui('reconnect'); await awaitUI(f);
    const state = await f.owner('conversation'); one(state.messages, m => m.commandId === sent.commandId && m.text === c.text, 'one message'); noReplay(state.runStarts, sent.commandId);
  }),
  test('MT3-P03', 'Generated settings writes never bleed across scopes or environments', 'scoped-settings', async (f, c) => {
    const before = await f.owner('settings'); const request = { scope: c.scope, key: 'fixture.density', value: c.value };
    if (c.scope === 'environment') request.target = 'environment-A';
    if (c.scope === 'project') request.target = 'project-A';
    accepted(await f.ui('set-setting', request)); await awaitUI(f); await f.ui('relaunch'); await awaitUI(f); const after = await f.owner('settings');
    const expected = structuredClone(before);
    if (c.scope === 'environment') expected.environments['environment-A'][request.key] = c.value;
    if (c.scope === 'project') expected.projects['project-A'][request.key] = c.value;
    equal(after, expected); equal((await f.observe()).settings.effective[request.key], c.value);
  }),
  test('MT3-P04', 'Generated navigation sequences preserve a Unicode draft and thread identity', 'chat', async (f, c) => {
    const before = await f.observe(); await f.ui('type-draft', { text: c.text });
    for (const action of c.actions) {
      if (action === 'resize') await f.ui('resize', { width: 500 + c.repeats * 70, height: 820 });
      else if (action === 'background' || action === 'relaunch') await f.ui(action);
      else await f.ui('open-view', { view: action });
    }
    await f.ui('open-view', { view: 'chat' }); const after = await awaitUI(f);
    equal(threadKey(after), threadKey(before)); equal(after.draft, c.text); equal((await f.owner('conversation')).messages.length, 0);
  }),
];

export function expandedSuite(seed = 20261206, count = 12) {
  return [...scenarios, ...properties.flatMap(p => generatedCases(seed, count).map((input, index) => ({ ...p, caseIndex: index, input })))];
}
