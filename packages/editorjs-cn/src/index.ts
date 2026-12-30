/**
 * editorjs-cn: Editorcn-derived editing UI for Editor.js.
 *
 * `./controller` is framework-free (the controller contract, coordinates and
 * the reference Editor.js controller). The React components below render only
 * from a controller, so a product supplies its own owner-backed controller and
 * reuses every control unchanged.
 */
export * from './controller/index.ts'
export * from './react/index.ts'

import { BlockHandle, KeyboardShortcuts } from './react/block-handle.tsx'
import { BubbleMenu } from './react/bubble-menu.tsx'
import { Editorcn as Root } from './react/context.tsx'
import {
  ActionGroupControls,
  BoldControl,
  ClearFormattingControl,
  CodeControl,
  ItalicControl,
  MoveDownControl,
  MoveUpControl,
  RedoControl,
  StrikethroughControl,
  UnderlineControl,
  UndoControl,
  UnlinkControl,
} from './react/control.tsx'
import { InsertMenu } from './react/insert-menu.tsx'
import { LinkControl } from './react/link-control.tsx'
import { BlockTypeMenu, OverflowMenu } from './react/menus.tsx'
import { ControlsGroup, Toolbar, ToolbarSeparator } from './react/toolbar.tsx'

/** Compound API, as in the donor (`<RichTextEditor.Bold />`). */
export const EditorcnUI = Object.assign(Root, {
  Toolbar,
  ControlsGroup,
  Separator: ToolbarSeparator,
  Group: ActionGroupControls,
  Bold: BoldControl,
  Italic: ItalicControl,
  Underline: UnderlineControl,
  Strikethrough: StrikethroughControl,
  Code: CodeControl,
  ClearFormatting: ClearFormattingControl,
  Link: LinkControl,
  Unlink: UnlinkControl,
  Undo: UndoControl,
  Redo: RedoControl,
  MoveUp: MoveUpControl,
  MoveDown: MoveDownControl,
  BlockType: BlockTypeMenu,
  Overflow: OverflowMenu,
  BubbleMenu,
  InsertMenu,
  BlockHandle,
  Shortcuts: KeyboardShortcuts,
})
