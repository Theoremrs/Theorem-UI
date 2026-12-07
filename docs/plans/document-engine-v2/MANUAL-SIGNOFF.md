# Document Engine prerelease sign-off

For a matched test deployment, see [Document Engine staging](STAGING.md).

## Composer

[Screenshot from an actual Theorem chat](screenshots/composer-in-app.png):
the existing composer shell with the block editor enabled. Chrome verified
that the typed draft appeared in the block editor and that the Markdown
editor did not mount. No message was sent during capture.

[Updated focus and selection in the actual chat](screenshots/composer-focus-and-selection.png):
the composer uses the app's selection colors and keeps its inline formatting
toolbar. It does not show the document's insert or block settings controls.

[Screenshot of the composer fixture](screenshots/composer-code-preview.png):
the second line was typed into CodeMirror and appears in the draft shown below
it. This is the production composer component in a test form, not the full
Theorem shell and not a real provider session.

For in-app verification, sign into the local feature stack with a test
account, open a chat, and append `?composer=engine` to that chat's URL (or
`&composer=engine` if it already has a query). Reload that chat with the
parameter. The tab remembers the choice after navigation and reload; use
`?composer=markdown` to switch back in that tab. The Markdown composer
remains the default until you opt in.

Try these in order, in both the default and opt-in composers:

1. Click and hover the empty input, then type a draft with a second paragraph.
   There should be no extra block buttons or blue line. `Shift+Enter` must not
   send; `Enter` or the Send button should send exactly once and keep the
   draft's formatting.
2. In the block editor, click into a fresh empty composer and type three
   backticks as the first characters. Repeat after `Shift+Enter` in a draft.
   Both should open and focus a code block on the third backtick, without
   waiting for Enter. Backspace in the empty block should focus a paragraph in
   its place. Open another fence, type `ts` and press Enter to set the
   language, then type code, indent with `Tab`, and check undo and redo.
   Backspace in a nonempty block edits code instead of leaving it. Ordinary
   Enter stays in code; `Ctrl+Enter` or `Cmd+Enter` sends.
3. Paste a fenced code sample and send immediately. Check for extra blank
   lines, trimmed whitespace, and a lost language. Select some prose; try
   toolbar bold and applying a link with Enter without sending the draft.
4. Try `/` and `@` separately as the first character in a fresh composer, then
   try at a valid position after some prose. Verify the command and mention
   menus filter as you type, Enter picks an item without sending, and Escape
   closes the menu. Inside a code block, `/` and `@` should stay literal. Also
   try revising a prior message and dictation. For dictation,
   use a deployment with the server's `dictation` feature and its speech
   provider configured. The local test stack returns `404` from
   `/api/chat/v1/dictation/status`.
5. On the scripted preview with no saved model preference, check that the
   picker shows `scripted` as the default and that you can choose it directly.
   Send one test message and confirm that it gets a scripted reply.

The automated in-app check, `e2e:composer-live`, passed on the local scripted
provider in Chrome. It clicked the first visible editor in a fresh draft and
checked three backticks, `/`, `@`, and whether typing enabled Send. This caught
an extra editable placeholder left behind by a cancelled mount. The same run
verified that Backspace exits an empty code block and edits a nonempty one in
place. The check then selected the scripted model through the picker,
verified that focus, formatting, and the keyboard menus survived navigation
without the opt-in query, sent one exact message, reopened it, and edited and
resubmitted it.
A separate fresh-sign-in probe sent one first-line message and received a reply
without picking a model. These checks did not exercise dictation or a real provider.

The fixture suite can be rerun with:

```sh
E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  node scripts/e2e/composer.mjs --profile
```

## Nested Notes

[Screenshot from an actual Notes pane](screenshots/nested-notes.png), taken
after reload with the child block still nested and focused.

Use a disposable note created with the canonical block layout, such as the
note seeded by `TR-B05`. The ordinary New Note action still creates the
single-paragraph Markdown layout; it does not opt a note into the block engine.
Focus the second block and press `Tab`; it should move beneath the preceding
block. Type in that child,
undo once, reload, and outdent with `Shift+Tab`. The edit, undo, and move should
affect only that block; after reload it should still be nested. `TR-B05`
checks this through real keys and canonical readback, including the child's
unchanged ID.

The local Chrome run also checked two independent editors moving different
blocks, moving and editing the same block, and moving versus deleting the same
block. Both editors converged with the saved tree; in the tested move/delete
race the block went to trash. The full row stays open for other conflict cases
and a rerun with the updated server.

Do not migrate legacy Notes as part of this review. The review is not a
deployment or authorization to land either worktree.
