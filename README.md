# Theorem UI

The web frontend for the Theorem agent. It provides a chat interface, artifacts that open beside the conversation, projects, and thread history. Theorem owns durable history, execution and approvals. This app renders them.

## Stack

| Concern                                    | Library                                                                                                                       |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| App framework, routing, server routes      | TanStack Start, TanStack Router                                                                                               |
| Server state                               | TanStack Query                                                                                                                |
| Conversation runtime and primitives        | assistant-ui (`@assistant-ui/react`), wired through `@theoremharness/sdk/assistant-ui`                                        |
| Custom components (menus, dialogs, drawer) | Base UI                                                                                                                       |
| Desktop layout                             | dockview-react: a dock for the conversation and artifacts, and a split view for the context panel beside it                   |
| Markdown, code, diagrams                   | react-markdown + remark-gfm, react-shiki, beautiful-mermaid                                                                   |
| Theme                                      | next-themes                                                                                                                   |
| Styling                                    | Tailwind CSS v4 `src/styles.css`                                                                                              |
| Runtime and hosting                        | Bun: installs, scripts, dev server, and the production server built by Nitro's `bun` preset, run beside the Theorem authority |

Type: IBM Plex Sans for prose and titles (titles at a heavier weight, tracked as IBM's Carbon type sets track Plex), JetBrains Mono for code. Icons are owned Noun Project SVGs and owner-supplied Streamline Ultimate PNGs (see `src/assets/icons/PROVENANCE.md`), exposed through `src/components/icons.tsx`. Palettes other than Stone and GitHub Sharp, their syntax themes and the paper material credit their sources in `docs/themes/PROVENANCE.md`.

## Setup

Requires [Bun](https://bun.com) 1.4 or later.

```bash
bun install
cp .env.example .env
```

Fill in `.env`:

- `THEOREM_API_URL`: the Theorem authority. The default is `http://127.0.0.1:8082`.
- `THEOREM_API_TOKEN`: used only without sign-in; a bearer with `tenant:read`, `tenant:write` and `models:invoke` scopes. Which token it is matters, below.

**Which token.** Without sign-in, Theorem takes the web app for you only when this is your own token on the Theorem node running on your own computer. `theorem setup` keeps it in the macOS Keychain:

```bash
security find-generic-password -s theorem-claude-mod-node-person -a "$USER" -w
```

The node's other token, `theorem-claude-mod-node`, is your agents' token; do not use it here. With the agents' token, or any other, the app counts as an agent: you can still read and add to your memory, but Forget and the other answers that take something away only wait in Review, and you cannot answer them from this app. If `theorem doctor` says your own token is missing, run `theorem setup`; a node that was already running takes the new token after a restart. This keeps honest programs apart; it does not protect against a program running as you. With a hosted Theorem, use sign-in (below) instead: no static token there is you.

The Explorer reads one project folder from the Theorem server, which binds it from `THEOREMWEB_PROJECT_ROOT` and `THEOREMWEB_PROJECT_ID`. Without them, the Explorer says no project folder is connected.

The token stays on the server. Browser requests go to this origin, and `src/server/theorem-proxy.ts` forwards `/api/chat/v1/*` and `/v1/theorem/agent/stream/*` with the bearer attached. Never put a token in client code. Bun loads `.env` into `process.env` for both the dev and production servers.

```bash
bun run dev        # http://localhost:3000
bun run build      # writes .output/
bun run start      # serves .output/ on $PORT (default 3000)
bun run typecheck
bun run lint
```

### Cloudflare

`bun run build:cloudflare` installs the IDE's locked dependencies, builds the terminal WebAssembly and Theia for production, then builds the app with Nitro's `cloudflare_module` preset. `bun run deploy:cloudflare` runs that complete build and deploys the `theorem-ui` Worker on `theorem.rs`. The Worker's name and domain are in `vite.config.ts`; its plain variables (`THEOREM_API_URL`, the sign-in authority, OAuth client id and resource) are in `theorem-vars.ts`. Theia's source maps are left out, because Workers cap a static asset at 25 MiB.

For Workers Builds on `main`, use `bun run build:cloudflare` as the build command and `npx wrangler deploy --dry-run` as the deploy command. This checks packaging without replacing the live Worker. Production promotion is a separate operator decision: use the reviewed Worker artifact paired with its compatible backend, not an independent deploy from this checkout. The root `packageManager` field pins Bun 1.4.3 for Workers Builds and both lockfiles; do not override it with an older `BUN_VERSION`. In Workers CI the build provisions the pinned Rust toolchain and the wasm-bindgen CLI version declared in `terminal/Cargo.toml`; local builds use the installed tools. The generated Worker config is discovered through `.wrangler/deploy/config.json`.

The Hostinger pilot at `https://api.theorem.rs` serves both the API and OAuth. Register `theorem-ui` in the backend's `RUSTY_RED_OAUTH_CLIENTS_JSON` with the app callback `https://theorem.rs/auth/callback` and extra scopes `models:invoke` and `agency:approve`. The Worker uses `theorem_hostinger_pilot` as its session cookie to keep previous Fly sessions separate. Set the session secret once:

```bash
openssl rand -hex 32 | bunx wrangler secret put THEOREM_SESSION_SECRET --name theorem-ui
```

Keep the API URL, issuer, OAuth resource and session cookie together in `theorem-vars.ts`. Both the Worker and its previews use these values. A dashboard-only change can be overwritten on the next build. Discovery uses the issuer's OpenID document (`THEOREM_OAUTH_DISCOVERY=oidc`); `/mcp` is the resource identifier.

Before deployment, `bun run check:auth-authority` checks the pilot bindings, discovery, S256 PKCE, the session cookie and the `theorem-ui` sign-in redirect. It stops at Cloudflare Access, before GitHub sign-in or token exchange. Verify the rest in a fresh browser session after deployment. The gate runs first in Workers Builds and `deploy:cloudflare`, so a failure keeps the running version. If the authority itself is down and a deploy must still go out, set `THEOREM_AUTH_GATE=skip` in the build's environment for that build only.

The issuer does not have to be Theorem. `THEOREM_OAUTH_ISSUER`, `THEOREM_OAUTH_DISCOVERY`, `THEOREM_OAUTH_SCOPE` and `THEOREM_OAUTH_RESOURCE` point sign-in at another OAuth 2.1 issuer, such as WorkOS AuthKit; `.env.example` says what each is. Unset, sign-in is as above.

Browser Q8 model downloads use an optional [private R2 binding](docs/semantic-q8-assets.md#provision-and-seed-r2). Configure `THEOREM_SEMANTIC_Q8_R2_BUCKET` in the Worker build environment after seeding the bucket; the weights do not ship in the Worker bundle.

The browser CAD units are prebuilt and released once per input, never compiled by the Worker build: see [docs/cad-releases.md](docs/cad-releases.md). A deployment needs `THEOREM_CAD_R2_BUCKET`, `THEOREM_CAD_R2_ENDPOINT` and the read-only `THEOREM_CAD_R2_READ_*` credential, and a lock that selects a published release for both units; otherwise the build stops before Wrangler.

`bunfig.toml` holds back package versions published less than three days ago. Exemptions are listed there with the reason.

## Documents v2 release compatibility

Use the Automerge-only Theorem server with this UI. The mounted Notes
editor uses `@theorem/automerge-editorjs` and `src/lib/sync/automerge`.
An inline snapshot contains a `theorem.page`; edits send change batches
under the accepted revision, and the `versionVectorBase64` wire field
carries encoded Automerge heads. A Markdown projection is not a backup
of block identities or concurrent edits.

Closing a page starts delivery of pending edits without waiting for the
network. A revision-dependent command such as Move to Trash instead waits
for the mounted editors of that note to flush and for the server to accept
their changes. If delivery is still pending or refused, the note stays put.
Deleting a folder can relocate filing receipts as well as memberships;
the new primary folder changes through Move to, not In folders.

The browser loads the Automerge WASM asset by URL. Bun uses the package's
inline WASM with the slim entry, so a bundled server does not look for a
Node-only binary beside a relocated chunk. The Worker renders the shell
with the slim entry and never compiles WASM from bytes. Use `bun run build`
then `bun run e2e:stack --built` to check the packaged Bun server: `/login`
must render, not just start listening.

For the web deployment, build the Worker and serve it in local workerd with
the stack's OIDC provider, scripted model and local API. Use a fresh store:
the Notes scenario changes the test account and the composer scenario
refuses a non-disposable directory.

```sh
bun run build:cloudflare
export E2E_DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/composer-live.XXXXXXXX")"
printf 'In the second terminal: export E2E_DATA_DIR="%s"\n' "$E2E_DATA_DIR"
E2E_SERVER_BIN=/path/to/rustyred-thg-server E2E_SCRIPTED_MODEL=1 bun run e2e:stack --worker
```

Once the stack is up, set `E2E_DATA_DIR` to the printed path in the second
terminal and run `bun run e2e:notes` and `bun run e2e:composer-live`.
Notes simulates an HTML 503 on the first snapshot, checks that the editor
is unavailable rather than claiming a save, then retries on the same note
and verifies real edits. A note stays inert while Editor.js installs the
keyboard and save handlers. The browser check waits for that handover
before typing, then verifies the title and body were saved as separate
blocks. This does not reproduce Cloudflare's memory limit.

After `bun install --frozen-lockfile`, run `bun run build:output-frame`
and `sh terminal/build.sh` before `bun run typecheck`. Use
`bun run verify:output-frame` to check the generated runtime. The
`packages/automerge-editorjs` tests use Rust-produced fixtures. Run
`scripts/e2e/automerge-editorjs.mjs` against the matching server binary
for the two-peer protocol and `bun run e2e:notes` against a disposable
signed-in stack for the actual Notes screen. The latter changes the test
account's layout; never run it against a personal workspace.

## Model request inspection

A reply's **Details** opens its model request captures through the native chat API. The list reads only request metadata; selecting a request reads its captured body. Messages, system text, tool declarations, other request fields, and downloadable captured JSON retain what the node recorded. Event positions are shown separately from request order.

Captures are made before a send attempt, so they do not establish provider receipt. The inspector shows any exclusions, the original body hash, and original/captured sizes. Older runs whose requests were not recorded say so; unavailable endpoints and authorization failures remain distinct from an empty capture list. The existing Observe run page reuses the same inspector.

App declaration reads are labeled as reads. App inspections report build, type, runtime, pending-cell and capture facts separately; an applied receipt without inspection evidence is never shown as a clean check.

## Release status

Settings > Observe links to a Releases page when `THEOREM_RELEASE_STATUS_URL` is set and the signed-in tenant is listed in `THEOREM_RELEASE_STATUS_TENANTS`. It shows what the release service (`scripts/release/theorem-release serve` in Theorem) reports: previews, integration and production, holds, builds and the open gates of each release. The page is read-only. Anyone else gets the answer of a deployment without the service, and so does everyone where sign-in is off (`THEOREM_OAUTH_CLIENT_ID` unset). The service listens on the build host's loopback only, so a deployment elsewhere needs a private route to it that sends `Host: 127.0.0.1`: the service refuses any other name. Without a route the page says that the service did not answer.

## Layout

```
src/
  routes/
    __root.tsx            document, theme provider
    _chat.tsx             pathless layout: project, runtime provider, shell (client-only)
    _chat/index.tsx       /            new chat
    _chat/c.$threadId.tsx /c/:thread   existing chat
    api/chat/v1/$.ts      proxy to the Theorem chat API
    v1/theorem/agent/stream/$.ts  proxy to the agent event stream
    api/scene/v1/$.ts     proxy to the page that draws a reply's scene
    api/observe/v1/$.ts   proxy to the node's turn observations (read only)
    settings/observe/     /settings/observe and /settings/observe/runs/:run
  lib/theorem/
    client.ts             SDK client, CSRF bootstrap, idempotent mutations
    runtime.tsx           assistant-ui runtime over Theorem threads, history and live-run resume
    observe.ts            the observe API's responses parsed with zod, polling queries, span and wait wording
    model-requests.ts     native chat request captures, paginated metadata and lazy body reads
  components/
    shell/                rail, context panel, project switcher, sheet and dock layout
    chat/theorem-parts.tsx  renderers for Theorem message parts (artifacts, scenes, approvals, progress, citations, errors)
    chat/scene-part.tsx   a reply's interactive scene, framed inline and expandable
    artifacts/            artifact model, view state, panel, renderers
    assistant-ui/elements/  installed assistant-ui elements, restyled to Stone
```

`mobile/` holds the iOS app: Expo and React Native with native assistant-ui over the Theorem SDK. It is its own Bun workspace, and the root typecheck, lint, format and tests leave it out; see `mobile/README.md`. `/.well-known/apple-app-site-association` names that app for its sign-in callback on theorem.rs once `THEOREM_IOS_APP_IDS` is set (`mobile/docs/sign-in.md`).

`ide/` holds the IDE: an Eclipse Theia app on Bun with a Zed look. It installs, builds and runs on its own; see `ide/README.md`. The rail's IDE mode shows it in the sheet, served at `/theia`. Until `ide/` is built, `/theia` answers 503 with the build command. `patches/` carries nitro's merged dev fix (nitrojs/nitro#4159), which stops the dev server brotli-compressing Theia's bundle on every load. Drop it once a nitro release includes that fix.

## Observe

`/settings/observe` is a section of Settings. It shows what the Theorem node observed of the signed-in identity's turns: whether the node is serving, the alert rules as they stand, what each running turn is waiting for, and how recent turns ended. `/settings/observe/runs/:run` shows one turn's trace: where its time went and each step with its state. Both read `/api/observe/v1` every five seconds while open, and a turn that has ended is read once.

The pages show what the node reports and label what it does not record. A value that was never measured is a dash, a state that was not observed is a hollow mark, and each page ends with the limits of what it can tell you. The node does not learn whether a page drew what a stream delivered, so "sent" is never shown as "seen".

## Artifacts

The agent creates artifacts with `create_artifact` and revises them with `update_artifact`. Each revision arrives as a `theorem-artifact-v1` part with the same `artifactId`, a new `artifactRevision` and a higher `patchSequence`.

- The panel is derived from the thread's messages. Reloads, branches and history therefore show the same artifacts the agent produced.
- The artifact's representation selects its renderer, including Markdown,
  highlighted source, Mermaid and saved Apps. An unrecognized renderer shows
  a named fallback and the part's `fallbackText`.
- Documents, code and diagrams render their saved content. A `theorem.app`
  artifact runs authored JavaScript or TypeScript/TSX in the existing App
  sandbox, with its source revisions and declared state saved in the App document.

### TypeScript and component Apps

An App may define its own React components, event handlers, CSS, canvas/WebGL
renderers and ordinary TypeScript modules. Component names and layouts do not
need registration in a UI catalog. Each file is an inert
`<script type="text/theorem-source" data-path="main.tsx">` (or another relative
`.ts`, `.tsx`, `.js`, `.jsx`, `.css` or `.json` path) in the saved HTML. The existing
App compiler bundles those files before mounting the frame. See
[TypeScript Apps](docs/blocks/live-blocks.md#typescript-apps) for the full form.

Imports may name another local source file, a browser-compatible npm package,
or an HTTPS ES module. Vendored React and the existing drawing libraries remain
available offline; their import map no longer limits App dependencies. For
example, an App can import `@luma.gl/core` and include this source file:

```html
<script type="text/theorem-source" data-path="package.json">
  {"dependencies":{"@luma.gl/core":"9.2.3"}}
</script>
```

Exact versions in `package.json`, versioned imports such as
`npm:@luma.gl/core@9.2.3`, or immutable HTTPS URLs pin direct dependency choices
when a source revision is opened again. Transitive version ranges still resolve
through the CDN. Bare names without a version also resolve,
but can select a newer release on a later page load. npm imports are resolved via
esm.sh; direct HTTPS modules must permit browser cross-origin fetches. Resolution
responses are shared by build and check during the page session. This cache is
not a saved dependency lockfile.

Direct and transitive imports in an npm-managed graph carry the same React
external settings to package wrappers. Their declarations use the matching
build advertised by the CDN, so a shared class keeps one runtime and type
identity. Explicit HTTPS graphs retain their build choices; different versions
and explicit build variants remain distinct.

Dependency source, imported CSS and its font/image assets are fetched while
building and bundled into the frame; this
does not grant the running App additional network access. Packages requiring
Node APIs or runtime assets/workers still need a browser build and the relevant
App capabilities. Published declaration metadata is loaded for the same resolved
dependencies. tsrs checks those declarations with the App's local code, React
and `window.theorem`; missing or unavailable external types remain visible
diagnostics. A successful JavaScript build can run while type problems are shown.

Run the focused tests with `bun test src/lib/blocks/app-dependency-identity.test.ts
src/lib/blocks/app-dependencies.test.ts src/lib/blocks/app-source.test.ts
src/lib/blocks/app-check.test.ts`. They check shared runtime classes and nominal
private-member types, late transitive headers, and intentionally distinct HTTPS
builds. The optional real CDN/Luma compile and type-check integration is
`THEOREM_TEST_REMOTE_DEPS=1 bun test src/lib/blocks/app-dependencies.live.test.ts`.
It checks that the bundle contains one core module and no declaration errors.

`node scripts/e2e/app-luma.mjs` also runs the product builder, checker and sandbox
in Chromium and verifies a rendered green pixel. Set `E2E_CHROMIUM` to a browser
executable when Playwright's Chromium is not installed. The
[Luma fixture](test/fixtures/app-luma.html) pins core, webgl and engine to 9.4.2,
passes `webgl2Adapter` to `luma.createDevice`, and passes an active `RenderPass`
to `Model.draw` before ending the pass and submitting the device. Those are
required API steps; a resolver fix does not supply them. The smoke reports its
renderer so a software WebGL result is distinguishable from hardware validation.

## Scenes

A question that an interactive diagram explains better than prose (the first is "How does a CPU work?") can get one inline in the answer. Theorem's `show_scene` tool validates the scene package and writes it to the reply as a `scene` part ahead of the text. The model reads back only a receipt. The part arrives here as `theorem-scene` with `contractVersion: "theorem-scene-v1"`.

- `chat/scene-part.tsx` draws it in a frame of the authority's scene page (`/api/scene/v1/host`, forwarded with the bearer). The frame is sandboxed to `allow-scripts`, so it runs in an opaque origin. The page's own policy forbids any network and allows only this origin to frame it.
- The card posts the package to the page once the page says it is ready. It reads back only the page's `host-ready`, `mounted` and `dismiss` messages (`chat/scene-model.ts`). A page that cannot draw the package, or does not answer within 20 seconds, is replaced by the part's `fallbackText`.
- Expand shows the card's `<dialog>` modal, so the scene fills the window from the top layer. The frame stays where it is, so the scene keeps its state. Escape, in the frame or on the page, collapses it. The card opens in the reply without taking focus from the composer.
- `scene-os-web/web/test/embed-browser.mjs` in the Theorem repository checks the page under that policy in a browser.
