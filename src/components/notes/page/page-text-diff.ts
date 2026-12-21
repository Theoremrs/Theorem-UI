// SOURCING: @theorem/automerge-editorjs (the session's text writes).
//
// Writing a block's text to a new value by changing only the characters that differ. What is common to the
// old and new text at either end is not touched, so marks over it, other people's concurrent typing and the
// cursor all stay where they are, and the change a peer sees is the change that was made.
import type { PageSession } from '@theorem/automerge-editorjs'

/** The one stretch of `now` that must become `target`: where, how much to remove, what to put there. */
export function textDiff(
  now: string,
  target: string,
): { at: number; remove: number; insert: string } {
  let head = 0
  while (head < now.length && head < target.length && now[head] === target[head]) head += 1
  let tail = 0
  while (
    tail < now.length - head &&
    tail < target.length - head &&
    now[now.length - 1 - tail] === target[target.length - 1 - tail]
  ) {
    tail += 1
  }
  return {
    at: head,
    remove: now.length - head - tail,
    insert: target.slice(head, target.length - tail),
  }
}

/** Makes block `id`'s text read `target`, writing only the difference; true when anything was written. */
export function writeTextDiff(
  session: PageSession,
  id: string,
  now: string,
  target: string,
): boolean {
  const { at, remove, insert } = textDiff(now, target)
  if (remove > 0) session.deleteText(id, at, remove)
  if (insert.length > 0) session.insertText(id, at, insert)
  return remove > 0 || insert.length > 0
}
