# editorjs-cn

Editorcn-derived editing UI for [Editor.js](https://editorjs.io): a selection bubble,
explicit toolbar, link editor, block type menu, typed insert menu (`/`, `@`), block
handle with drag, menu and keyboard reorder, all rendered from one narrow **editing
controller**. Working name; publication and naming are owner decisions (spec D08).

Status: slice S1 of `SPEC-THEOREM-EDITORCN-EDITORJS-1.0` (generic port). It does not
connect to Theorem documents. See `docs/plans/editorcn-editorjs/S0-RECONCILIATION.md`.

## Shape

```text
React controls (src/react)  ──  render from descriptors, execute requests
        │
EditorController (src/controller/types.ts)
        │                                   │
EditorJsController (reference owner)   a product's owner-backed controller
        │
mounted Editor.js
```

The components never touch the editor. They read `getState()`/`subscribe()`, list what
`describeActions()` offers, and call `execute({ action, target, args })` with a logical
target captured from `captureSelection()`. Targets carry a document id, a revision and
content fingerprints; a stale or foreign target is refused or reported as a conflict,
never re-pointed to whatever is focused now.

## Use

```tsx
import EditorJS from '@editorjs/editorjs'
import { EditorcnUI, createEditorJsController } from 'editorjs-cn'
import 'editorjs-cn/style.css'

const editor = new EditorJS({ holder, tools: { header: { class: Header, inlineToolbar: false } } })
await editor.isReady
const controller = createEditorJsController({ editor, holder, documentId: 'doc', variants })

<EditorcnUI controller={controller}>
  <EditorcnUI.BubbleMenu />
  <EditorcnUI.InsertMenu />
  <EditorcnUI.BlockHandle />
  <EditorcnUI.Shortcuts />
</EditorcnUI>
```

Turn off Editor.js's own inline toolbar (`inlineToolbar: false`) when using the bubble,
so there is one selection UI.

**Profiles** narrow what a surface offers: `profile: { id: 'composer', groups: ['mark',
'link'], marks: ['bold', 'italic', 'strike', 'code', 'link'] }`. **Contributions** add
actions (for example "Discuss selection") that appear in their group without component
changes and run through the same `execute`.

**Owners and capabilities.** If the document lives somewhere else, the host passes two
inputs. The controller can only narrow what it offers with these, never widen it.

- `owner`, an `OwnerStatusSource`, reports three things:
  - a phase: `loading`, `hydrating`, `ready`, `read-only` or `failed`;
  - a revision token, which replaces the local counter;
  - each change, with its origin and the blocks it touched.

  In any phase but `ready`, every edit is disabled with the owner's reason, and `execute`
  refuses with `code: 'owner:<phase>'`. State carries `readOnlyReason` and `lastChange`.
- `capabilities`, a `BlockCapabilityPolicy`, says for each block whether it is editable,
  which marks it holds, which kinds it may become, and whether it can move.

`move:to` takes exactly one of `index`, `before: blockId` or `after: blockId`. A move
given relative to another block still lands in the right place if other blocks shift
during a drag. Refusals and conflicts may carry the owner's own `code`, unchanged.

**Appearance:** every value in `style.css` reads a `--editorcn-*` token with a light/dark
default. Map the tokens to your appearance system once. The default icons come from
Lucide and can be overridden with the provider's `icons` prop.

Use `ControlButton` for custom toolbar actions so they join Base UI's arrow-key
navigation.

## Commands

```sh
bun install
bun test                 # controller, coordinates, components, packed consumer
bun run typecheck
bun run check:boundary   # no TipTap/ProseMirror/substrate/Theorem imports
bun run gallery          # real Editor.js gallery: page + composer profiles, light/dark, narrow
```

Provenance, license inventory and the adaptation ledger: `PROVENANCE.md`.
