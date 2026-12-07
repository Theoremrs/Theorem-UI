# Paper reference: Notes / Marginalia & Explore (2026-11-28)

The owner's visual authority for the next Notes iteration:
https://app.paper.design/file/01M8HMENFTFK07QG166F1V0GGK (page 1, four 1440x900 artboards).
Values below were read from the Paper nodes (get_jsx / get_tree_summary), not from screenshots.
v1.1 and v1.2 functional requirements still hold.

## Artboards

| Artboard | What it fixes |
|---|---|
| 01 Writing with marginalia | One document group; the paper holds a 650px reading column and a margin column (gap 36) with notes placed level with their passages. |
| 02 Document and contextual graph | Two Dockview groups: document (650 wide) and a right group with Graph and Explore tabs. Graph follows the active document, one hop. |
| 03 Explore beside the document | Right group, Explore tab: a 3x3 grid of surfaces, then Related content. |
| 04 Writing and insert tools | Right group tabs Insert, Format, Style, Info, Explore. Insert lists registry blocks by group with a drag grip. |

## Ground and paper

- Ground `#F1F0ED`. Rail 52 wide, 36px buttons, radius 10, gap 26, active button `#E1DED8`, glyph stroke `#77736E` (active `#393735`), 20px, stroke 1.6.
- Navigation 210 wide on the ground, padding 20/12, section gap 14. No panel, no outline.
- Workspace area: padding left 4, right 16, bottom 16. Tab row 48 high.
- Paper `#FFFEFC`. One group: radius 12, shadow `0 2px 5px #302A2110, 0 10px 32px #302A210B`, padding 48 60 32 60.
  Two groups: each its own paper, radius 10, shadow `0 2px 12px #302A2110`, 10px between them. No outlines anywhere.

## Navigation

- Space header 24 high: "Theorem" Manrope 17/22 weight 750 `#000`; chevron `#77736E`.
- New and search row, gap 6: New is a paper button (radius 7, shadow `0 1px 3px #0000000A`, padding 8/10, "+" 18px, "New" Inter 13/16 weight 600); search is a 36 wide paper square, 17px glyph.
- Rows 28 high, radius 5, padding-inline 8, gap 9; label Manrope 13/16 weight 500 `#393735`; selected row `#E4E1DC` with weight 600.
- Row mark: 17px tile, radius 4, the class tone at 12.5% (`<tone>20`), glyph 12px stroke 1.3 in the tone.
  Tones seen: neutral `#817B74`, ochre `#A17B43`, purple `#8E70A7`, green `#638D78`, clay `#B08058`.
- Section label Manrope 12/16 weight 650 `#77736E`, padding 4/8. Sections: (top three) All objects, Calendar, Explore; Pinned; Object types; Collections.

## Tabs (on the ground)

- Group tab row padding-inline 8, gap 14. Active tab: paper pill, radius 6, height 34, padding 8/12, label 13/16 weight 650 (`#000` documents, `#292826` tools), close "x" 14px `#77736E`, gap 10-12.
- Inactive tab: no pill, label 13/16 `#77736E`. Add "+" 17-19px `#77736E`.
- The right group's tab row starts where its paper starts (aligned tab rows).

## Document

- Metadata row gap 10: class chip (bg `#F2E8D5`, radius 4, padding 4/8, Inter 12/16 weight 600 `#87662F`), then the path Inter 12/16 `#77736E`.
- Title Manrope 38/45 weight 750 tracking -0.04em `#292826` (32/38 when a right group is open). Byline Inter 13/20 `#77736E`.
- Body Inter 16/26 `#393735`; blocks 20 apart (16 in two-group layout). H2 Manrope 25/32 weight 750 tracking -0.025em, 8 above.
- Annotated passage highlight: human `#F6EEDB`, agent `#EEE8F5`, radius 3, padding 3-4/5. Highlights show only while the margin is shown.
- Related concepts row: label Inter 12/16 weight 600 `#77736E`; chips bg `#F1EEE7` radius 5 padding 5/8, Inter 12/16 `#87662F`.

## Marginalia (margin column)

- Column fills the rest of the paper (382 at 1440), padding-top 8, gap 12.
- Header: "Marginalia" Manrope 13/16 weight 700 `#69645E`; count and add "2 notes · +" Inter 12/16 `#77736E`.
- Each note sits level with its passage (spacers in the design stand for the computed offset).
- Human note: bg `#FAF6ED`, left rule 2px `#B49A61`, radius 5, padding 12/14, gap 10. Byline Manrope 12/16 weight 700 `#87662F` ("Your note · Just now"); text Inter 14/21 `#51483A`; link Manrope 12/16 weight 650 `#87662F` ("↗ Social infrastructure").
- Agent note: bg `#F4F0F8`, left rule 2px `#9C84BC`. Byline with a 17px four-point star, Manrope 12/16 weight 700 `#796398` ("Theo · Research note"); text Inter 14/21 `#51475E`; kind Inter 11/14 `#796398` ("Suggested connection"); actions gap 12: "Explore connection" Manrope 12/16 weight 650, "Reply" Inter 12/16, both `#796398`.

## Graph pane

- Header padding 22/20, gap 8: "Document connections" Manrope 18/22 weight 700 `#000`; "Following active document · 1 hop" Inter 12/16 `#77736E`.
- Graph: edges `#C9C3BD` 1.2; neighbour nodes 18px rounded squares (rx 5) in the class tone, label Inter 11 `#615C55` below. Centre: 26px halo `#EEE7F5`, 26px tile rx 7 in the class tone with a white glyph, label Inter 12 weight 600 `#393735`.
- Footer: top rule 1px `#ECE8E2`, padding 18/20. "Follow active document" Inter 12/16 weight 650 `#796398`; zoom "−  100%  +" Inter 12/16 `#77736E`.

## Explore pane

- Padding 64 24 24 24, gap 16. "Explore" Manrope 22/28 weight 700 `#292826`; "In the context of your current document" Inter 13/16 `#77736E`.
- Grid 3 columns, gap 8. Tile: bg `#F1EFEB`, radius 7, height 86, padding 14/10, gap 14; glyph 20px stroke 1.5 `#77736E` (Ask Theorem in `#796398`); label Manrope 12/16 weight 600 `#393735`.
  Tiles: Graph, Backlinks, Objects inside, Related content, Ask Theorem, Search, Marginalia, Evidence, History.
- Related content: header row padding-top 20, "Related content" Manrope 14/18 weight 700 `#393735`, "Find more" Inter 12/16 `#796398`. Rows 38 high, gap 10: 24px tile radius 5 in the tone at 9.4% (`<tone>18`) with a 15px glyph; title Manrope 13/16 weight 600 `#393735`; class Inter 11/14 `#77736E`; chevron "›" 15px `#77736E`.

## Insert pane

- Padding 20/24, gap 9. Hint Inter 13/20 `#77736E`: "Drag a component into the document, or select it to insert at the cursor."
- Group label Manrope 12/16 weight 700 `#77736E`, 8 above. Groups: Writing, Live collections, Visuals & computation.
- Row: bg `#F5F3EF`, radius 6, height 34, padding-inline 10, gap 10; 16px glyph `#77736E`; label Manrope 13/16 `#393735`; grip "⠿" 15px `#A19B94`, always shown.

## Type

Manrope (display, labels, navigation) and Inter (body, metadata). The file's only fonts.

## How the mounted app meets it (2026-11-28)

Built against the values above and checked in the signed-in local app (claude-e2e) by computed style:

- **Margin owner.** The page's marginalia are the document screen's margin (`DocumentMarkup`, Notes variant), not a second copy. The editor stays the authority for selection and editing; highlights are ProseMirror decorations.
- **Pretext.** Note heights are measured with `@chenglou/pretext` at the note's text width (`paperTextWidth`: width less the 2px rule and 14px either side), in the workspace's own body face, before the notes are stacked level with their passages. In the app a person note measured 118 and painted 118.
- **When the margin shows.** Reading column 560 at least, 60 lead, 36 gap, 30 edge, and a note 280 to 382 wide. A narrower page (a group open beside it at 1440) puts each note under its block and sets the title 32/38, as artboards 02 to 04 do.
- **Person notes.** Written from the selection toolbar's Add a note or the right-click menu's Add a note, the note form opens with the caret in it. Theorem has no annotation store, so a person's notes are kept in this browser's ask store with the agent's asks. They do not follow the person to another device yet.
- **Agent notes.** Each is an ask in the page's own Theorem conversation, head "Theorem · {question}" (Paper's byline says "Theo"). Its actions are the ask's real ones: Stop, Undo changes, Reapply, Retry and Dismiss. Paper's "Explore connection" and "Reply" are not built, and neither is the person note's object link ("↗ …").
- **The saved-document check.** An ask is refused when the editor's page differs from Theorem's saved copy. Two derived differences no longer count: the empty paragraph Milkdown keeps after a last block, and the heading ids it computes from heading text. Without this, every page ending in an embed was refused.
- **Highlights** show only while the margin is shown; Explore's Marginalia tile hides notes and highlights together.
- **Meta row.** Class chip and folder path. No date: Theorem's document summary carries history positions, not times. The byline under the title is not built.
- **Related concepts and Related content** list what the page is about. Links Theorem writes when it derives one object from another (`DERIVED_*`, `HAS_REVISION`) are provenance and stay in Info's Connections. A page's mention of its own title (shared with its memory document) is not a mention.
- **Toolbar.** The selection toolbar gains a Theorem group: Ask Theorem (Sparkles, Explore's mark for it) and Add a note.
- **Deviations kept.** The shell's rail band is unchanged (a palette change waits on the owner). Navigation keeps Sort beside Search. Light values are Paper's hex; dark values come from the existing palette.
