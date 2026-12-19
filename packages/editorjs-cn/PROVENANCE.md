# Provenance and adaptation ledger

**Donor:** [`shadcn-labs/editorcn`](https://github.com/shadcn-labs/editorcn), pinned at
`642ac7c77e6af0d130245462038d17b17398a117` (2026-12-13, "Merge pull request #96 from
SantosVilanculos/extension-embed"). License: MIT, Copyright (c) 2026 Abdullah Mukadam (root
`LICENSE` at the pin). Packages inspected: `packages/editor` 0.6.2 and `packages/block-editor`.

**Upstream policy:** selective adoption, not TipTap compatibility (spec D08). Re-pin by
diffing the donor between pins for the files marked `retain` or `adapt` below, and record
each adopted change in the ledger at the end of this file.

**Pro templates:** none. Nothing from Editorcn's commercial templates is in this package,
and none may be added without a separate, verified redistribution grant.

**Runtime:** no TipTap or ProseMirror source, types or packages. Enforced by
`scripts/check-dependency-boundary.mjs` and the packed-consumer test, which also scans the
consumer's installed dependency graph.

## Inventory at the pin

`retain` = kept with cosmetic changes; `adapt` = interaction and API kept, implementation
rewritten for Editor.js and the controller; `replace` = donor behaviour provided by a
different mechanism; `exclude` = not adopted.

| Donor path                                                                                | Treatment       | Where it went / why                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/editor/src/core/context.ts`                                                     | adapt           | `src/react/context.tsx`. Context holds a controller, not a TipTap `Editor`; `useEditorState` is `useSyncExternalStore` over `controller.subscribe`.                                                                                                          |
| `packages/editor/src/core/types.ts`                                                       | adapt           | Variants (`default`/`subtle`/`compact`) kept; editor/preset props replaced by `controller`.                                                                                                                                                                  |
| `packages/editor/src/core/labels.ts`                                                      | adapt           | `src/react/labels.ts`. Action names now come from controller descriptors; chrome labels remain.                                                                                                                                                              |
| `packages/editor/src/controls/control.tsx`                                                | adapt           | `src/react/control.tsx`. `RichTextEditorControl`, `createControl` and tooltip-on-title kept; `editor.isActive`/`editor.chain().focus()` replaced by descriptors and `execute`. Disabled state uses `aria-disabled` plus a reason.                            |
| `packages/editor/src/controls/controls.tsx`                                               | adapt           | Named controls (`Bold`, `Italic`, …) are `createControl('<action id>')`; unsupported ones render nothing.                                                                                                                                                    |
| `packages/editor/src/controls/link-control.tsx`                                           | adapt           | `src/react/link-control.tsx`. Popover + URL field + save kept; target captured at open; validation by the owner's link policy; inline error.                                                                                                                 |
| `packages/editor/src/controls/twitter-control.tsx`, `youtube-control.tsx`                 | exclude         | Embeds arrive as registered Editor.js tools through the registry, not as donor node views.                                                                                                                                                                   |
| `packages/editor/src/toolbar/toolbar.tsx`                                                 | adapt           | `src/react/toolbar.tsx`. Wrapping toolbar kept; line-start marker JS replaced by CSS; `role="toolbar"`, `focusgroup` + roving-tabindex fallback added.                                                                                                       |
| `packages/editor/src/toolbar/controls-group.tsx`                                          | retain          | `ControlsGroup`, now `role="group"` with a label.                                                                                                                                                                                                            |
| `packages/editor/src/bubble-menu/*`                                                       | adapt           | `src/react/bubble-menu.tsx`. Composition, sections and dismiss-until-selection-changes kept; ProseMirror `PluginKey`/transactions and TipTap `BubbleMenu` replaced by controller selection + Base UI positioning on a virtual anchor.                        |
| `packages/editor/src/bubble-menu/color-selector.tsx`                                      | exclude         | Colour/highlight are not in any current registry mark set; offered only where a profile's contract preserves them (spec §5).                                                                                                                                 |
| `packages/editor/src/primitives/base/*` (button, popover, toggle, tooltip, input, dialog) | replace         | Base UI primitives used directly (`@base-ui/react` popover and menu); native `title` tooltips per the toolbar guidance.                                                                                                                                      |
| `packages/editor/src/primitives/radix/*`                                                  | exclude         | Theorem standardises on Base UI.                                                                                                                                                                                                                             |
| `packages/editor/src/icons/*` (icon library switcher, language icons)                     | replace         | `src/react/icons.tsx`: one inline SVG set keyed by descriptor `icon`, overridable per slot.                                                                                                                                                                  |
| `packages/editor/src/extensions/*` (`link.ts`, `resizable-node-view.tsx`)                 | exclude         | TipTap extensions.                                                                                                                                                                                                                                           |
| `packages/editor/src/content.tsx`, `footer.tsx`, `rich-text-editor.tsx`                   | adapt / exclude | Compound `Object.assign` API kept as `EditorcnUI`; `Content` excluded (Editor.js is mounted by its owner); `Footer` word count excluded (needs whole-document reads).                                                                                        |
| `packages/editor/src/style.css`, `theme.css`                                              | adapt           | `src/style.css`: plain CSS, every value a token (`--editorcn-*`), reduced motion, forced colours, coarse-pointer targets. No Tailwind dependency.                                                                                                            |
| `packages/block-editor/src/block-editor.tsx`                                              | adapt           | `BlockHandle` in `src/react/block-handle.tsx`: add button and drag handle kept; TipTap `DragHandle`/`EditorContent` replaced by controller geometry and the `move` action; keyboard and menu equivalents added.                                              |
| `packages/block-editor/src/core/commands.ts`                                              | replace         | Chained TipTap commands replaced by `execute({ action, target, args })`.                                                                                                                                                                                     |
| `packages/block-editor/src/bubble-menu/node-selector.tsx`                                 | adapt           | `BlockTypeMenu` in `src/react/menus.tsx`, options from `block` descriptors; copy/delete moved to the block handle menu.                                                                                                                                      |
| `packages/block-editor/src/bubble-menu/link-selector.tsx`, `text-buttons.tsx`             | adapt           | Shared with the editor package's link control and mark controls.                                                                                                                                                                                             |
| `packages/block-editor/src/bubble-menu/align-selector.tsx`, `color-selector.tsx`          | exclude         | Alignment and colour need a preserving contract first (spec §5).                                                                                                                                                                                             |
| `packages/block-editor/src/extensions/slash-command/*`                                    | adapt           | `src/react/insert-menu.tsx`: filtered list and keyboard interaction kept; TipTap suggestion replaced by an input listener, IME-safe keys and an anchored trigger range sent with the insert. Trigger character is configurable (`/` blocks, `@` references). |
| `packages/block-editor/src/bottom-bar.tsx`                                                | exclude         | Word count/footer duties excluded as above.                                                                                                                                                                                                                  |
| `packages/block-editor/src/ui/*` (dropdown, overlay, slash menu parts)                    | replace         | Base UI Menu / Popover parts.                                                                                                                                                                                                                                |
| `packages/static-renderer`, `packages/extensions`, `packages/content`                     | exclude         | TipTap schema, static rendering and content presets.                                                                                                                                                                                                         |

## Local design decisions

- The **controller contract** (`src/controller/types.ts`) is the only seam between the
  components and a document. The reference `EditorJsController` is for standalone
  consumers; a product implements the same contract over its document owner.
- Inline formatting in the reference controller rewrites one contenteditable at a time
  from a run model. Unknown elements and non-editable inline islands are preserved.
- Kind conversion across Editor.js tools uses `blocks.convert`, which replaces the block;
  the new id is reported in `replacedBlocks`, never hidden. Same-tool variants use
  `blocks.update` and keep the id.
- No undo stack exists in the library. Undo/redo are offered only when an owner history
  is supplied.

## Ledger

| Date       | Donor commit | Change adopted                 |
| ---------- | ------------ | ------------------------------ |
| 2026-12-14 | `642ac7c`    | Initial port (this inventory). |
