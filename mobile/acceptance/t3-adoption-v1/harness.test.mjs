// These check the acceptance checker only. They are never product evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { committedSelection, contained, squircle, noReplay, generatedCases } from './oracles.mjs';
import { scenarios, properties } from './scenarios.mjs';

const before = { head: 'a', commitCount: 1, tree: { 'selected.txt': 'old', 'staged.txt': 'old-staged', 'other.txt': 'old-other' },
  worktree: { 'selected.txt': 'new', 'staged.txt': 'new-staged', 'other.txt': 'new-other' },
  index: { 'selected.txt': 'old', 'staged.txt': 'new-staged', 'other.txt': 'old-other' } };
const good = () => ({ ...structuredClone(before), head: 'b', commitCount: 2,
  tree: { ...before.tree, 'selected.txt': 'new' }, index: { ...before.index, 'selected.txt': 'new' } });

test('checker accepts valid selected commit and rejects all-staged mutant', () => {
  assert.doesNotThrow(() => committedSelection(before, good(), ['selected.txt']));
  const bad = good(); bad.tree['staged.txt'] = 'new-staged';
  assert.throws(() => committedSelection(before, bad, ['selected.txt']), /unselected/);
});
test('checker rejects no-op, duplicate commit and destroyed index mutants', () => {
  assert.throws(() => committedSelection(before, before, ['selected.txt']), /advance HEAD/);
  const duplicate = good(); duplicate.commitCount = 3;
  assert.throws(() => committedSelection(before, duplicate, ['selected.txt']), /one physical commit/);
  const lost = good(); lost.index['staged.txt'] = 'old-staged';
  assert.throws(() => committedSelection(before, lost, ['selected.txt']), /staged content changed/);
  const phantomIndex = good(); phantomIndex.index['phantom.txt'] = 'unexpected';
  assert.throws(() => committedSelection(before, phantomIndex, ['selected.txt']), /staged content changed/);
  const selectedIndex = good(); selectedIndex.index['selected.txt'] = 'old';
  assert.throws(() => committedSelection(before, selectedIndex, ['selected.txt']), /selected index differs/);
  const phantomFile = good(); phantomFile.worktree['phantom.txt'] = 'unexpected';
  assert.throws(() => committedSelection(before, phantomFile, ['selected.txt']), /complete worktree/);
});
test('effect checker requires a positive effect and rejects duplicate effects', () => {
  assert.doesNotThrow(() => noReplay([{ commandId: 'c' }], 'c'));
  assert.throws(() => noReplay([], 'c'));
  assert.throws(() => noReplay([{ commandId: 'c' }, { commandId: 'c' }], 'c'));
});
test('geometry checker rejects clipping, capsule and toolbar-above-input mutants', () => {
  const shape = { keyboardVisible: false, material: 'native-liquid-glass', composer: { x: 0, y: 0, width: 360, height: 110, cornerCurve: 'continuous', cornerRadius: 24 }, input: { x: 15, y: 10, width: 330, height: 35 }, controls: { x: 15, y: 55, width: 330, height: 40 } };
  assert.doesNotThrow(() => squircle(shape));
  const capsule = structuredClone(shape); capsule.composer.cornerRadius = 55; assert.throws(() => squircle(capsule), /capsule/);
  const inverted = structuredClone(shape); inverted.controls.y = 0; assert.throws(() => squircle(inverted), /below/);
  assert.throws(() => contained({ x: 0, y: 90, width: 20, height: 40 }, { x: 0, y: 0, width: 100, height: 100 }), /clipped/);
});
test('seed generator is deterministic, varied and includes only supported domains', () => {
  assert.deepEqual(generatedCases(20261206, 50), generatedCases(20261206, 50));
  assert.notDeepEqual(generatedCases(20261206, 50), generatedCases(20261207, 50));
  const inputs = generatedCases(20261206, 50);
  assert.equal(new Set(inputs.map(x => x.text)).size, 50);
  assert.equal(new Set(inputs.map(x => x.scope)).size, 3);
  assert.ok(inputs.some(x => /[^\x00-\x7F]/.test(x.text)));
});
test('catalog has 18 fixed and 4 property IDs without duplicates', () => {
  assert.equal(scenarios.length, 18); assert.equal(properties.length, 4);
  assert.equal(new Set([...scenarios, ...properties].map(x => x.id)).size, 22);
});
test('missing production adapter exits BLOCKED and reports zero executed scenarios', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mt3-checker-'));
  try {
    const env = { ...process.env }; delete env.THEOREM_MOBILE_ACCEPTANCE_ADAPTER;
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('./run.mjs', import.meta.url)), '--evidence-dir', dir], { env, encoding: 'utf8' });
    assert.equal(run.status, 2); assert.match(run.stderr, /BLOCKED/);
    const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
    assert.equal(report.runs.length, 0); assert.equal(report.counts.blocked, 22); assert.equal(report.counts.passed, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
