// SOURCING: Automerge updateText edits the existing text object on both
// branches. These actors belong only to this temporary three-way merge;
// fixed identities make simultaneous insertions resolve consistently.
import * as A from '@automerge/automerge'

export function mergeText(base: string, ours: string, theirs: string): string {
  if (ours === theirs || base === theirs) return ours
  if (base === ours) return theirs
  const origin = A.from({ text: base }, { actor: '01' })
  const branch = (actor: string, text: string) =>
    A.change(A.clone(origin, { actor }), (doc) => {
      A.updateText(doc, ['text'], text)
    })
  return A.merge(branch('02', ours), branch('03', theirs)).text
}
