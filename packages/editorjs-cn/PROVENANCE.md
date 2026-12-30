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
consumer's installed dependency graph. React, React DOM, Base UI and Editor.js are
consumer peers. The package installs Lucide as an icon dependency.

## Inventory at the pin

`retain` = kept with cosmetic changes; `adapt` = interaction and API kept, implementation
rewritten for Editor.js and the controller; `replace` = donor behaviour provided by a
different mechanism; `exclude` = not adopted.

| Donor path                                                                                | Treatment       | Where it went / why                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/editor/src/core/context.ts`                                                     | adapt           | `src/react/context.tsx`. Context holds a controller, not a TipTap `Editor`; `useEditorState` is `useSyncExternalStore` over `controller.subscribe`.                                                                                                          |
| `packages/editor/src/core/types.ts`                                                       | adapt           | Variants (`default`/`subtle`/`compact`) kept; editor/preset props replaced by `controller`.                                                                                                                                                                  |
| `packages/editor/src/core/labels.ts`                                                      | adapt           | `src/react/labels.ts`. Action names now come from controller descriptors; chrome labels remain.                                                                                                                                                              |
| `packages/editor/src/controls/control.tsx` | adapt | `src/react/control.tsx`. Controller-backed action factory, Base UI Button / Toolbar.Button and Tooltip. Mixed pressed state and disabled reasons are exposed through ARIA. |
| `packages/editor/src/controls/controls.tsx`                                               | adapt           | Named controls (`Bold`, `Italic`, …) are `createControl('<action id>')`; unsupported ones render nothing.                                                                                                                                                    |
| `packages/editor/src/controls/link-control.tsx`                                           | adapt           | `src/react/link-control.tsx`. Popover + URL field + save kept; target captured at open; validation by the owner's link policy; inline error.                                                                                                                 |
| `packages/editor/src/controls/twitter-control.tsx`, `youtube-control.tsx`                 | exclude         | Embeds arrive as registered Editor.js tools through the registry, not as donor node views.                                                                                                                                                                   |
| `packages/editor/src/toolbar/toolbar.tsx` | adapt | `src/react/toolbar.tsx`. Base UI Toolbar provides keyboard navigation, grouping and separators. Wrapping uses CSS. |
| `packages/editor/src/toolbar/controls-group.tsx` | adapt | `ControlsGroup` uses a labeled Base UI Toolbar.Group within a toolbar and a labeled group elsewhere. |
| `packages/editor/src/bubble-menu/*` | adapt | `src/react/bubble-menu.tsx`. A Base UI Popover and Toolbar present the controller selection on a virtual anchor. Dismissal is tied to the logical selection. |
| `packages/editor/src/bubble-menu/color-selector.tsx`                                      | exclude         | Colour/highlight are not in any current registry mark set; offered only where a profile's contract preserves them (spec §5).                                                                                                                                 |
| `packages/editor/src/primitives/base/*` (button, popover, toggle, tooltip, input, dialog) | replace | Base UI toolbar, button, tooltip, input, popover and menu primitives. The controller supplies formatting state, including mixed marks. |
| `packages/editor/src/primitives/radix/*`                                                  | exclude         | Theorem standardises on Base UI.                                                                                                                                                                                                                             |
| `packages/editor/src/icons/*` (icon library switcher, language icons) | replace | `src/react/icons.tsx` uses named components from `lucide-react` (ISC, with inherited Feather icons under MIT). Descriptor keys and provider overrides are retained. |
| `packages/editor/src/extensions/*` (`link.ts`, `resizable-node-view.tsx`)                 | exclude         | TipTap extensions.                                                                                                                                                                                                                                           |
| `packages/editor/src/content.tsx`, `footer.tsx`, `rich-text-editor.tsx`                   | adapt / exclude | Compound `Object.assign` API kept as `EditorcnUI`; `Content` excluded (Editor.js is mounted by its owner); `Footer` word count excluded (needs whole-document reads).                                                                                        |
| `packages/editor/src/style.css`, `theme.css`                                              | adapt           | `src/style.css`: plain CSS, every value a token (`--editorcn-*`), reduced motion, forced colours, coarse-pointer targets. No Tailwind dependency.                                                                                                            |
| `packages/block-editor/src/block-editor.tsx` | adapt | `BlockHandle` uses Base UI buttons and menus, controller geometry and the controller move action. Drag, menu and keyboard moves share the same command path. |
| `packages/block-editor/src/core/commands.ts`                                              | replace         | Chained TipTap commands replaced by `execute({ action, target, args })`.                                                                                                                                                                                     |
| `packages/block-editor/src/bubble-menu/node-selector.tsx`                                 | adapt           | `BlockTypeMenu` in `src/react/menus.tsx`, options from `block` descriptors; copy/delete moved to the block handle menu.                                                                                                                                      |
| `packages/block-editor/src/bubble-menu/link-selector.tsx`, `text-buttons.tsx`             | adapt           | Shared with the editor package's link control and mark controls.                                                                                                                                                                                             |
| `packages/block-editor/src/bubble-menu/align-selector.tsx`, `color-selector.tsx`          | exclude         | Alignment and colour need a preserving contract first (spec §5).                                                                                                                                                                                             |
| `packages/block-editor/src/extensions/slash-command/*` | adapt | `src/react/insert-menu.tsx` uses Base UI Popover presentation. The Editor.js contenteditable keeps focus and supplies the anchored trigger range. The trigger character is configurable. |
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
| 2026-12-29 | `642ac7c`    | Local adaptation uses Lucide components and Base UI controls, tooltips, toolbar navigation and link fields. |
