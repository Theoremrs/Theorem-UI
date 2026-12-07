import assert from 'node:assert/strict';

export class Blocked extends Error {
  constructor(message) { super(message); this.name = 'Blocked'; }
}

export function equal(actual, expected, message) {
  assert.deepEqual(actual, expected, message);
}

export function unchanged(before, after, message) { equal(after, before, message); }

export function one(items, predicate, message) {
  const found = items.filter(predicate);
  assert.equal(found.length, 1, message);
  return found[0];
}

export function committedSelection(before, after, selectedPaths) {
  const selected = new Set(selectedPaths);
  assert.notEqual(after.head, before.head, 'successful control: commit must advance HEAD');
  assert.equal(after.commitCount, before.commitCount + 1, 'exactly one physical commit');
  const paths = new Set([...Object.keys(before.tree), ...Object.keys(after.tree)]);
  for (const path of paths) {
    if (!selected.has(path)) equal(after.tree[path], before.tree[path], `unselected ${path} entered commit`);
  }
  for (const path of selected) {
    equal(after.tree[path], before.worktree[path], `selected content ${path}`);
    equal(after.index[path], after.tree[path], `selected index differs from committed content: ${path}`);
  }
  const indexPaths = new Set([...Object.keys(before.index), ...Object.keys(after.index)]);
  for (const path of indexPaths) {
    if (!selected.has(path)) equal(after.index[path], before.index[path], `unrelated staged content changed: ${path}`);
  }
  equal(after.worktree, before.worktree, 'commit changed complete worktree contents');
}

export function noReplay(effects, commandId) {
  assert.equal(effects.filter(e => e.commandId === commandId).length, 1, 'one confirmed physical effect per command');
}

export function contained(inner, outer, message = 'clipped or obstructed control') {
  for (const key of ['x', 'y', 'width', 'height']) assert.ok(Number.isFinite(inner[key]) && Number.isFinite(outer[key]), `finite ${key}`);
  assert.ok(inner.width > 0 && inner.height > 0, 'nonempty geometry');
  assert.ok(inner.x >= outer.x - 1 && inner.y >= outer.y - 1 &&
    inner.x + inner.width <= outer.x + outer.width + 1 &&
    inner.y + inner.height <= outer.y + outer.height + 1, message);
}

export function squircle(view) {
  const { composer, input, controls, material, keyboardVisible } = view;
  assert.equal(keyboardVisible, false, 'resting fixture must dismiss keyboard');
  assert.ok(composer.width > composer.height * 2, 'wide composer, not a small square launcher');
  assert.equal(composer.cornerCurve, 'continuous', 'continuous corners required');
  assert.ok(composer.cornerRadius > 0 && composer.cornerRadius < composer.height * 0.45, 'visible side segments; not capsule endcaps');
  assert.equal(material, 'native-liquid-glass', 'supported system fixture uses native material');
  assert.ok(controls.y >= input.y + input.height - 1, 'controls must sit below writing area');
  contained(input, composer); contained(controls, composer);
}

export function rng(seed) {
  let value = seed >>> 0;
  return () => { value += 0x6D2B79F5; let n = value; n = Math.imul(n ^ n >>> 15, n | 1); n ^= n + Math.imul(n ^ n >>> 7, n | 61); return ((n ^ n >>> 14) >>> 0) / 4294967296; };
}

export function sample(random, values) { return values[Math.floor(random() * values.length)]; }

export function generatedCases(seed, count) {
  const random = rng(seed);
  const labels = ['alpha', '日本語', 'مرحبا', 'café', '🙂', 'line\nline', ' space '];
  return Array.from({ length: count }, (_, index) => ({
    seed: (Math.floor(random() * 0x100000000) ^ index) >>> 0,
    text: `${sample(random, labels)}-${index}-${Math.floor(random() * 1e7)}`,
    repeats: 2 + Math.floor(random() * 4),
    actions: Array.from({ length: 4 + Math.floor(random() * 9) }, () => sample(random, ['chat', 'git', 'settings', 'computer', 'resize', 'background', 'relaunch'])),
    scope: sample(random, ['client', 'environment', 'project']),
    value: sample(random, ['compact', 'comfortable']),
  }));
}
