// SOURCING: translated from pingdotgg/t3code@faa1e25734893046e25bd2838e74dbc9857e4075
// apps/web/src/lib/diffCollapse.ts (MIT License, Copyright (c) 2026 T3 Tools Inc.;
// see docs/plans/theorem-code-1.0/LICENSE-T3CODE and LEDGER.md row C04).

export function areAllDiffFilesCollapsed(
  fileKeys: readonly string[],
  collapsed: ReadonlySet<string>,
): boolean {
  return fileKeys.length > 0 && fileKeys.every((key) => collapsed.has(key))
}

export function toggleAllDiffFiles(
  fileKeys: readonly string[],
  collapsed: ReadonlySet<string>,
): Set<string> {
  if (areAllDiffFilesCollapsed(fileKeys, collapsed)) {
    const next = new Set(collapsed)
    for (const key of fileKeys) next.delete(key)
    return next
  }
  const next = new Set(collapsed)
  for (const key of fileKeys) next.add(key)
  return next
}

export function withNewFilesFolded(
  previousKeys: readonly string[],
  nextKeys: readonly string[],
  collapsed: ReadonlySet<string>,
  foldNew: boolean,
): Set<string> {
  const prevSet = new Set(previousKeys)
  const next = new Set(collapsed)
  if (!foldNew) return next
  for (const key of nextKeys) {
    if (!prevSet.has(key)) next.add(key)
  }
  return next
}
