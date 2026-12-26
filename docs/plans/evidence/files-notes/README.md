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

## Opening a note (live_local, 2026-12-19)

The one read per open left above came from what is on screen: **Related
concepts** under the note, and the **Info** tool when it is in front. Both
mapped Files links to documents through the vault's full listing and link
graph. The block counts in the Markdown editor and each `[[link]]` in the note
listed the vault too, to find the note's path.

Theorem now answers a note's links, its backlinks and where one of its links
leads by document id, from its saved records (theorem `18581a71b0`,
`8b40563d48`, `982bd78f2e`), and the app asks that way (`bdc75563`,
`a84216eb`).

```sh
E2E_CHROMIUM=... OUT=docs/plans/evidence/files-notes/note-links.json \
  SERVER=<commit> APP=<commit> \
  node docs/plans/evidence/files-notes/note-links-probe.mjs
```

`note-links-probe.mjs` writes three linked notes, opens the middle one twice,
records every Files read the page makes, times the server's own answers, and
removes its notes. Positive control: on the second visit it clicks the Graph
tool, which must then read the listing and the link graph, and does. One run
each on a vault of about 5,000 entries, debug server build.

| | Before | By document id | Catalog asked only when needed |
| --- | --- | --- | --- |
| Server / app | `18581a71b0` / `bdc75563` | `982bd78f2e` / `a84216eb` | `982bd78f2e` / `83091276` |
| Record | `note-links-before.json` | `note-links-with-catalog.json` | `note-links.json` |
| Whole listings, first / second open | 2 / 1 | 0 / 0 | 0 / 0 |
| Property catalog reads | 2 / 1 | 1 / 2 | 0 / 0 |
| Related concepts shown | 15.7 / 12.3 s | 8.1 / 7.2 s | 4.2 / 4.3 s |
| Its `[[link]]` resolved | 31.7 / 14.7 s | 8.2 / 7.2 s | 4.3 / 4.3 s |
| Notes open in background tabs | 4 | 5 | 6 |

The last two columns differ by one request. Theorem counts the vault's
properties by reading every note, and takes one vault request at a time, so in
the middle column links it answers in 5 ms came back after about 4.4 s,
together with the catalog. The page used the catalog only to pick a control for
properties the note has, so a note with none no longer asks (`83091276`).

The server's answers, asked one at a time, three rounds (ms):

| | Before | After |
| --- | --- | --- |
| A note's links, by id | 828, 802, 793 | 21, 7, 7 |
| A note's backlinks, by id | 816, 798, 788 | 6, 6, 6 |
| Where a link leads, by path | 742, 737, 736 | 5, 5, 5 |
| Where a link leads, by id | not offered | 5, 5, 5 |
| Property catalog | 758, 742, 743 | 1930, 744, 746 |
| Whole listing (3 MB) | 841, 802, 805 | 828, 804, 800 |

The "before" record was made before the probe counted catalog reads in
`opened`; they are in its `files`. It and the middle record were also made
before the probe put the Info tool in front. The account's saved arrangement
had the Properties tool there, which reads the catalog to show it, so one
catalog read on a first open may be that tool's.

## Opening a note that has properties (live_local, 2026-12-26)

Theorem now answers the property catalog from saved counts (theorem
`120560cabc`, `98a360affd`) instead of reading every note.
`note-properties-probe.mjs` opens a note with two properties twice. One of them
reads as a number there and as text in two other notes, so its box turns to
text only once the catalog is applied. One run each, 4,962 and 4,963 entries,
debug server build, app `2337b68c`. The machine was busier in the second run:
the whole listing, which did not change, took 1.2 to 1.7 s against 0.9 to 1.0 s.

| | Before | After |
| --- | --- | --- |
| Server | `982bd78f2e` | `98a360affd` |
| Record | `note-properties-before.json` | `note-properties.json` |
| Catalog, asked alone | 905 / 831 / 940 ms | 64 / 25 / 60 ms |
| Catalog during an open, first / second | 1279 / 1338 ms | 31 / 721 ms |
| Backlinks during an open | 1284 / 1339 ms | 60 / 720 ms |
| Vault's type applied after the note shows | 1355 / 1318 ms | 10 / 863 ms |
| Related concepts shown | 4.0 / 4.7 s | 4.6 / 5.6 s |
| Saving one small note | 2313 / 2396 / 2273 ms | 4135 / 2572 / 2872 ms |

The catalog no longer holds up the vault, but the note's related notes did not
show sooner. `note-open-trace.mjs` records every request and says why: the note
asked for its links only once the GraphQL `DataModel` request had answered,
because its entry needs the class registry built from it. The app asked for that
model with every undeclared shape in the graph (`includeObserved: true`), which
only the Data Model page shows. Alone, five times each: 2371, then 472 to 488 ms
with them, and 419 to 442 ms without; the server keeps the fuller answer only
until the graph next changes. The app now asks without them, and asks for a
note's links at once (`9416508a9`). Server `98a360affd` in both, one run each.

| | Before | After |
| --- | --- | --- |
| Record | `note-open-trace-before.json` | `note-open-trace.json` |
| Note shown | 2.8 / 3.0 s | 2.5 / 2.0 / 2.0 / 2.2 s |
| Related concepts shown | 5.7 / 6.6 s | 3.3 / 2.2 / 2.9 / 2.7 s |
| `DataModel` during the open | 4.3 / 5.1 s | 0.8 to 1.1 s |
| Saving one small note, six times | 2.0 to 2.9 s | 5.3 s, then 1.6 to 1.7 s |

One open in each run is left out of the table: the server answered nothing, chat
requests included, for about 14 s (before, first open) and 9 s (after, fourth
open), so related notes showed at 21.9 and 11.6 s. The cause is not known.

## What still reads every note

- Saving a note, on the server: it builds the whole tree before and after the
  write and reads every note's text for the names it declares.
- Mentions, link suggestions, Tags, the Graph tool, Calendar and Publish, when
  chosen; marking notes in the sidebar; making a note from a link that leads
  nowhere; a media object page's backlinks.
- Saving an edit, in the app: it lists the vault to find the note's path, at
  most once in 15 s.

An older Theorem refuses these requests with 400, so this app needs a server at
or after `982bd78f2e`.
