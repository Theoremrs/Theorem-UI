# Page admission judges a push by each block's final kind

For the owner of the server (`rustyredcore_THG/crates/theorem-doc-session`). The client does not need this fixed to
work (it now sends such changes apart), but the rule refuses a legal history and any other client, or an older
version of this one, can hit it.

## The rule

`src/page/admission.rs`, `Batch::check` takes every op of an incoming push. For an op whose path is
`blocks/<id>/attrs/<field>` (a **set or a delete**) it calls `Batch::check_attr(id, field)`:

```rust
let accepted = self.accepted_spec(id);   // the kind the block was ACCEPTED as, before this push
let staged   = self.staged_spec(id);     // the kind the block has AFTER every change of the push
let Some(class) = declared(accepted).or_else(|| declared(staged)) else {
    return Err(AdmissionError::UndeclaredField { block, kind, field });   // projection_mismatch / undeclared_field
};
```

`staged_kind` reads the `kind` of the block from `self.staged`, the whole document after all the incoming changes
are applied. It is not the kind the block had when the op was written. So a field is allowed when the kind the
block was accepted as declares it **or** the kind it ends the push as declares it, and nothing in between counts.

## Why it refuses a legal history

Each change below is legal alone, applied in order:

1. `changeKind(p, list, {style})` writes `attrs/style` while `p` is a list. The list declares `style`.
2. `undo()` sets the kind back to `paragraph` and deletes `attrs/style`.

Sent as two pushes, both are accepted (push 1: accepted kind paragraph, staged kind list, `style` declared by the
list; push 2: accepted kind list, `style` declared by the list). Sent as **one** push (accepted kind paragraph,
staged kind paragraph), the `style` set in change 1 and the `style` delete in change 2 are both judged against a
paragraph, which does not declare it: `the batch writes style of block p, which paragraph does not declare`. The
client answers 400 and the note stays "Not saved".

The same holds for a heading's `level`, for "Turn into" twice (list, then heading: the list's `style` is judged
against a heading), and for a Markdown shortcut followed by its undo.

Whether two changes travel together depends on timing (the client debounces for 800 ms, and joins what it holds
when the network is slow or the tab was in the background). So the same person doing the same thing is refused or
accepted by chance.

### The pairs (modelled in `src/lib/sync/automerge/kind-pairs.test.ts` over real `PageSession` changes)

| in one push | refused together |
| --- | --- |
| List, then Cmd+Z | yes |
| Heading 1, then Cmd+Z | yes |
| List, then Heading (Turn into twice) | yes |
| Markdown shortcut (marker deleted, kind changed), then Cmd+Z | yes |
| List, Cmd+Z, redo (ends as a list) | no |
| List, then the block deleted | no |
| List, then its text edited | no |
| a paste (blocks made with their fields), then Cmd+Z | no |
| Heading, then a different block turned into a list | no |
| Heading 1, then Heading 2 (level only) | no |

`origin/main` of the UI does not reach this from a person's keys: no Notes menu, shortcut or undo there changes a block's
kind. The one caller outside the `wire-check` script is the chat composer's draft (`composer-draft.ts`), whose drafts
are never sent through page admission, so a draft's kind change and its undo are not judged by this rule. Every kind
change a person can make in the Notes editor is new on `claude/editorcn-main-20261221`.

## The smallest server fix

Judge each attr op against the kind staged **at that op**, not at the end. The simplest sound change inside
`check_attr`'s contract: for an attr **delete** (and a set that is overwritten by a later set or delete in the same
push) do not require a declaration, because the op leaves no field behind; and judge only the attrs that exist in
the staged block (the net result), against the staged kind. Concretely: walk the incoming ops, and only the fields
still present under `blocks/<id>/attrs` in `self.staged` after the push are checked (plus a protection check, still
by the accepted kind, for fields that were present before). A field written and then removed within the push, or
made undeclared by a kind change that also removed it, cannot reach the document, so it cannot violate the roster.

Smaller still, if per-op staging is too much: skip `UndeclaredField` for an attr that is absent from `self.staged`.
A delete of an undeclared field is always absent afterwards; a set that a later change deleted is absent too.
The roster stays enforced for everything that is in the document at the end.

## What the client does now (the commit "A change that alters a block's kind again starts the next push, and a refused push is taken apart")

- `deliverSince` (`src/lib/sync/automerge/adapter.ts`) ends a push before the first change that writes the `kind`
  of a block an earlier change of the same push wrote, so the server judges each on its own final state. No wait,
  no longer debounce; only the pushed changes are decoded, and a push of fewer than two changes is not decoded.
- A push the server still refuses as a whole is halved by its changes under new keys, down to one change; only a
  change refused alone stays refused (`refused.alone`), and says so.
- A note found stuck on a device (refused as several changes by an older version) is given that second look once, at
  its next open.

## Open point, not built: sending what a closed tab left, without opening the note

A tab closed within about 100 ms of typing leaves a record of about 590 B in localStorage under
`theorem-note-leaving/<account>/<tenant>/<doc>/<tab>`. It is applied only by `recoverLeaving` at the next open of
that note. What was observed: a second tab with the very same note open did not take it within 40 s, and after the
note was reopened the keys were gone (`LEAVEKEYS after reopening: 0`), so nothing was lost, but until someone opens
that note again, nobody else sees the text.

A possible shape (not started): a `storage`-event listener on every open note for its own keys, and a start-up sweep
that opens each note with leaving keys headlessly (recover, flush, release). The sweep needs the account's sign-in,
and a decision about what a leaving record of a note the person no longer has access to becomes.
