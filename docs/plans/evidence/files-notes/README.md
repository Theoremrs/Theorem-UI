# files-namespace: what opening /notes and /code reads (live_local, 2026-12-18)

Requested with the Files plan: "solve the problem for when you open something
like the notes". The F5 live trace (theorem-ui `44cd9faa`,
`../files-f5/l3/notes-reads.json`) had /notes reading the whole Files tree
(`GET /api/files/v1/entries` with no `parent`) three times on every open, and
/code listing `Modules/` four times on a warm reopen.

Stack: `scripts/e2e/stack.mjs --built` (server :8392 from candidate-bin
`78c812cb71`, identity :8398, UI :3102), signed in as the e2e account through
`scripts/e2e/lib.mjs` `open()`, Chrome at `/Applications/Google Chrome.app`
through `E2E_CHROMIUM` (Playwright's own Chromium is not installed here).

```sh
E2E_CHROMIUM=... F5_OUT=docs/plans/evidence/files-notes/notes-open.json \
  node docs/plans/evidence/files-notes/notes-open-probe.mjs
E2E_CHROMIUM=... F5_ROUTE=/code F5_OUT=docs/plans/evidence/files-notes/code-reads.json \
  node docs/plans/evidence/files-f5/l3/route-reads-probe.mjs
```

`notes-open-probe.mjs` opens /notes twice in one browser context, waits for
the sidebar's note rows, and records every API request and every whole-tree
read with its time. Positive control: on the second visit it clicks the
Calendar tool's tab, whose calendar does read the whole tree; that read must
appear after the click and not before.

## Results

| UI build | /notes whole-tree reads, first / second open | Calendar control | /code `Modules` reads, first / second open |
| --- | --- | --- | --- |
| `44cd9faa` (F5 record) | 3 / 3 | not run | 1 / 4 |
| `0de8fd79` (`notes-reads.json`) | 1 / 4 | not run | not recorded |
| `6eabf4a8` | 1 / 1 | 1, after the click | 1 / 2 |
| `71b05339` (`notes-open.json`, `code-reads.json`) | 1 / 2 (the second at 10.3 s) | 1, after the click (64.6 s) | 1 / 2 |

In every run the sidebar drew its 50 note rows at 1.5-2.4 s. The second /code
read on a reopen is expected: the device cache's restored copy is validated,
and the event loop's resync then reads the module queries once. The late
/notes read at 10.3 s on `71b05339` was seen once, in one of two runs on
builds with the same tree-reading code; its cause is not traced. A Files
event that lands while the tree is being fetched makes `followTree` fetch it
again, which would fit.

Two probes that saw zero reads before these runs are not counted: the saved
session had expired, the page showed the sign-in screen, and nothing was read
at all. The control and the row wait were added to catch that.

## Causes found and fixed (each red then green)

1. Every Notes tool mounted as a background tab ran its loaders, because the
   dock renders every panel. Publish and Calendar each read the whole tree.
   `ShownOnce` mounts a tool the first time its tab is shown (`99ba4956`).
2. The sidebar's selection bar read every Files path with nothing selected
   (`99ba4956`).
3. Each view holding the tree followed the workspace itself, and each
   answered the event loop's one resync. With TanStack's default
   `cancelRefetch`, each answer restarted the read; that was three reads at
   one instant (`02ea8937`). The module store had the same fault, which was
   the repeated `Modules` reads (`0de8fd79`). Both now use `eachEventOnce()`.
4. The page's meta row computed the note's whole local graph to name its own
   class (`6eabf4a8`).
5. Putting the tool tabs in order used dockview's `moveTo`, which brings the
   moved tab forward. Each moved tool was shown, and so mounted, and the last
   one stayed in front (`71b05339`, tested against a real dockview-core dock).

On `71b05339` the 13 background tool panes hold nothing; only the tab in
front (Info in this saved layout) is mounted.

## What still reads the whole tree, and why

The one read per open comes from what is on screen. Both readers go through
`useObjectGraph` (`src/lib/objects/graph.ts`): **Related concepts** under the
note (`PageRelated`) and the **Info** tool when it is in front. Located in the
built bundle by serving the workspaces chunk with a stack log at
`useWorkspaceTree`'s first line (callers: `useObjectGraph` from
`page-context`'s `useLocalGraph`, and `ObjectInspector`). `useObjectGraph`
maps Files links to documents through the vault's full listing, and reads the
vault's full link graph (`GET /api/files/v1/graph`, once per open), just to
find the edges that touch the notes it draws. A scoped version needs the
Files owner to answer one document's links and backlinks, with document ids
on both ends. That is a contract change in `theorem-surface-contracts` and the
server, not made here.

Opening Calendar or Publish still reads the whole tree, now only when the tab
is chosen.
