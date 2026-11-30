# Theorem IDE — implementation specification

**Identifier:** SPEC-THEOREM-IDE-0.1  
**Revision:** 0.2 — Nushell integration first.  
**Date:** 29 November 2026  
**Status:** Proposed implementation specification; source inspection completed, integration not built or benchmarked.  
**Companions:** [Application SDK](SPEC-THEOREM-APPLICATION-SDK-0.1.md) and [Simulation Studio](SPEC-THEOREM-SIMULATION-STUDIO-0.1.md).  
**Scope:** A general programming IDE implemented as a Theorem application, presented through Ratatui in the terminal workspace and through Ratzilla in the browser. The existing Theorem IDE services remain authoritative.

“Must” denotes release acceptance. Logical operation names in this document describe contracts to map onto the existing SDK and owner ports; they do not assert that new APIs already exist.

**Revision 0.2:** Nushell is the first integration increment: an optional supported shell profile, a shared SDK command bridge, source-bound `.nu` execution, and small pane-local TUI utilities. The embedded browser IDE, existing document and execution authorities, and ongoing agent presence redesign remain required. This revision adds IDE-039 through IDE-046; existing acceptance IDs retain their meaning. The established filename is retained so document links and saved-file identity continue to resolve.

## 1. Product decision

Theorem IDE lets a person inspect, edit, run, test, and version applications in the same working space as their agents. It is useful when operated entirely by a person and exposes the same meaningful operations to agents. The browser rendering target is a first-class product requirement. A native terminal build is another supported target after the browser slice meets its gates; neither target implies that a browser can execute arbitrary native binaries.

Nushell integration ships before new IDE component replacement work. The first usable increment runs a pinned, qualified native or remote `nu` process through the existing execution and PTY owners and displays it in the browser terminal workspace. This is a browser-accessible shell, not a claim that Nushell itself runs in browser WASM. Bash and other existing shell profiles remain available, and a user's default shell changes only through their preference. The next embedded IDE increments add `.nu` authoring to the same general editor and language-provider model.

OpenIDEA is the design and feature reference for a discoverable IDE, particularly Search Everywhere, navigation, contextual tool views, and coherent keyboard interaction. Its current package uses React and CodeMirror; rendering that interface through Ratatui would require a new presentation implementation. This specification builds that presentation over Theorem’s services rather than committing to an OpenIDEA frontend transplant. [I1]

The IDE is one application within the terminal workspace. The surrounding workspace keeps the approved immersive composition: a narrow left rail and tightly joined working panes. It has no shared composer, workspace heading, app-level tab strip, or avatar column. The IDE may expose file tabs, a file tree, search results, or a Git view inside its own allocated rectangle. These local controls have a direct editing purpose and remain hideable.

### 1.1 Default experience

Opening a source location shows its file immediately. Opening a project without a location restores the last useful editor state or presents a compact project file picker. A default editor includes source, gutter, a restrained local file identifier, and a small contextual status row. File navigation, Structure, Problems, Git, and Run appear when requested and retain their state when hidden. On narrow panes, a tool view replaces or overlays the local editor area temporarily; the product never squeezes five unreadable columns into a small rectangle.

Typing edits the focused editor, a terminal’s own prompt, a search field, or a local command field. There is no separate global input funnel. A user can maximize the IDE, return to the previous arrangement, or place Git beside an agent terminal. Those actions preserve document handles, drafts, cursor locations, and running processes.

Theo’s expressive eyes belong to the shared presence system. Presence may rest near the IDE when Theo is working there, but is not an IDE header badge. Presence does not cover the caret, text selection, completion popups, or split handles, and cannot steal keyboard focus. Animations are optional presentation; they never indicate an operation succeeded before the owner confirms it.

### 1.2 Representative journey

1. The user opens Search Everywhere, types a symbol, and previews its source.
2. Enter opens that source in the existing IDE view; an explicit secondary action opens a neighboring view.
3. The user edits while an agent works on another file. The same document authority records both actors’ accepted changes.
4. A diagnostic points to the changed line. The user chooses a code action and reviews its real revision-bound edit plan when needed.
5. Run opens or focuses the task’s output, without replacing the editing workspace.
6. Git shows unstaged and staged changes. The user selects intended changes, reviews the exact index contents, and commits.
7. An application preview or simulation opens beside the source through the SDK’s application and artifact contracts.

Every transition has a keyboard and pointer path. The interface must not require knowledge of Vim modes or shell commands for these steps.

### 1.3 Integration with the agent presence redesign

The ongoing agent presence redesign remains the owner of character appearance, expression, movement, and interaction grammar. The IDE supplies useful evidence and targets to that system; this specification does not replace it or freeze Theo’s visual implementation. A terminal effects library may provide an optional renderer or bounded effect, but cannot become a competing presence engine.

An IDE presence target identifies the actual workspace, view, resource, and semantic location: file, symbol, source range, diagnostic, diff hunk, Git operation, or run result. It carries the resource revision and the current view geometry generation. The frontend maps source locations to visible cells and, where supported, host pixels; scrolling, folding, zooming, moving a pane, or opening a popup invalidates affected geometry. Offscreen or stale targets resolve as unavailable instead of placing an intent marker over unrelated content.

These targets reuse the SDK/workbench semantic tree's `NodeId`, `NodeAction`, `ResourceRef`, `Revision`, and `CellRect` projection. The IDE does not maintain another presence-control index. Offscreen model locations can remain inspectable even when no actionable highlight bounds exist.

The app publishes semantic focus and selection context, visible target bounds, protected interaction regions, the agent’s task/goal reference, an authorized next-action intent, expected outcome or success criteria when provided by the task, and resulting owner receipts. It does not infer an agent’s hidden reasoning or invent a progress claim from animated text. A proposed-edit highlight is distinct from an accepted edit; an operation dispatch is distinct from success. Presence confirmation follows the authoritative receipt and may point to the resulting source, diff, or test result.

The user can opt into following an agent’s navigation. Following never types into a field, changes the selected agent’s authority, or silently discards the user’s location. Direct human navigation or editing suspends follow behavior locally and leaves a clear route to resume. Human takeover fences the affected automated interaction, not unrelated work in other panes or resources. Typed source operations remain governed by revision/precondition and scope checks; terminal-write ownership remains governed by the terminal contract. A character moving between panes does not transfer any of these authorities.

Protected regions include the active caret/selection, IME preedit, completion or hover popup, drag/resize handle, Git commit field, and conflict resolution controls. Presence rendering remains outside their input and layout ownership. There is no additional agent roster, composer, or first-class “Needs you” rail.

## 2. Ownership and integration boundary

The current workbench already separates a borrowed editing widget (`SourceView`) from a document-backed panel (`EditorPanel`). The panel sends ordered edits to its owner. The documents port forwards revision, actor, acknowledgment, resynchronization, conflict, move, and retirement events, and counts multiple open views of the same path. These are integration foundations, not reasons to add a second document model. [T1] [T2]

| Concern | Authoritative owner | IDE responsibility |
| --- | --- | --- |
| File identity, contents, accepted revisions | Existing files/documents services and backend authority | Display acknowledged state, maintain recoverable local drafts, submit revision-bound edits |
| Language analysis | Existing language providers | Request capabilities, render current findings, navigate typed locations |
| Git repository and index | Existing SCM service | Present state and invoke typed operations; never infer Git truth from editor decoration |
| Tasks, tests, debugger sessions | Existing run/testing/debug services | Launch, attach, inspect, cancel through owner capabilities |
| Application registry and search | Application SDK | Contribute IDE resources and operations; consume shared search orchestration |
| Outer terminal layout | Existing Rust workbench layout owner | Request placement; own only IDE-local tool view layout |
| Web application composition | Existing TSX shell owner | Mount or reveal the workbench; avoid a competing screen layout manager |
| Appearance and keybindings | Existing host settings | Consume semantic roles and resolved bindings, expose compatible overrides |
| Agent identity and authority | Harness/runtime | Show provenance and invoke scoped operations; never derive permissions from avatar or focus |

Application registration, releases, and artifact contributions use the existing SDK services and registry described in the companion SDK specification. The IDE must not add a parallel terminal-only application registry. Page-local read/presentation operations remain separate from document, SCM, and execution capabilities. Editing, committing, and running go through admitted domain owners; a presentation bridge is not a shortcut to domain authority.

Existing source availability does not prove that every provider is live or that the browser path is complete. Implementation starts by exercising the actual owners with fixtures and a live project, recording unsupported capabilities. The integration must not create duplicate file watchers, LSP pools, repository locks, or shadow authoritative buffers to work around an unavailable provider.

### 2.1 Application identity and lifetime

A project/workspace resource, IDE application instance, IDE view, document, terminal session, agent identity, and execution run have distinct IDs. Two IDE views can show the same document with different cursor and scroll positions. Closing one view releases only its view subscription; it does not close the other view’s handle or stop an attached run. Closing the last view preserves recoverable drafts under the document owner’s retention rules. Stop, discard, and close are different operations.

View state contains only placement, selected resources, cursor/selection, scroll, local tool visibility, and navigation history. Durable source, accepted revisions, task state, and Git state remain in their owning services. Layout restoration resolves references afresh and handles moved or missing resources without fabricating their old contents.

## 3. Runtime targets and capability discovery

The frontend uses the SDK’s input, theme, lifecycle, resource, and operation contracts. Shared Rust update/render logic must avoid direct browser APIs, process execution, filesystem writes, system clipboard access, and wall-clock ownership. Hosts implement effects; completions return through the versioned contract.

| Target | Rendering and input | Service access | Required behavior |
| --- | --- | --- | --- |
| Embedded browser | Ratatui through Ratzilla; host keyboard, pointer, IME, clipboard | Authorized Theorem service bridge | First acceptance target for the embedded IDE; no native OS assumptions in shared crates |
| Native terminal | Ratatui terminal backend | Same logical services via supported local/remote transport | Explicit terminal capability negotiation and reduced fallback behavior |
| Nushell profile in PTY | Native or remote `nu`, displayed by the existing terminal emulator | Existing execution owner plus admitted SDK command bridge | First integration increment; exact runtime and execution host identified; no implied browser WASM support |
| Existing external IDE/TUI in PTY | Ordinary terminal emulation | External process capabilities | Attach as a PTY application; do not claim structured IDE integration without an adapter |

The host reports supported services and input/render capabilities. Feature availability is specific: syntax highlighting can work while semantic analysis is unavailable; an editor can be writable while a repository is read-only; a remote task can run while local native compilation is unavailable. Unsupported actions are absent or clearly disabled at their point of use. A provider name in source code is not evidence that the feature is available in this session.

Search Everywhere is accessible from the left rail and a remappable key chord. Double Shift can be an optional familiar binding when the host reliably reports modifier key events. It must not be the sole invocation path, because terminal input and browser interception differ.

### 3.1 Nushell workspace integration

The SDK specification owns Nushell's command bridge, value conversion, authorization, and Code Mode contract. The IDE consumes that integration. It does not maintain a second capability registry, invent its own shell-to-service RPC, or install a private copy of the Nushell runtime for each view.

| Integration | IDE behavior |
| --- | --- |
| Shell selection | Offer Nushell as an optional first-party profile, with executable/runtime version and local or remote execution context visible on inspection; preserve existing shell preferences |
| Input and layout | Type directly into the focused terminal; preserve established typing/paste handoff, resize, selection, and close-versus-stop behavior |
| Shared commands | Discover IDE resources, diagnostics, operations, and results through the SDK's canonical capability projection and scoped command adapter |
| Structured results | Preserve resource identity, revision, source location, and provenance in bridge records; formatting into a table is a view of those records |
| Local utility TUI | Allow a script-created diagnostic list, file picker, preview, or small form inside its allocated terminal pane |
| Live data | Identify a result as a snapshot unless a supported subscription or explicit bounded refresh is active; retain query generation, cancellation, and freshness semantics |
| Script retention | Save useful `.nu` source through the document/application owners with the required runtime and dependency references; retaining source does not silently register or publish an app |

Nushell's `tui` commands can compose tables, trees, search, previews, forms, and split layouts, while `tui run` opens the alternate screen and returns selection/state when it closes. `tui debug` provides a headless inspection path. These commands are useful building blocks for small IDE utilities; their presence does not establish an embedded browser renderer or stable public Rust widget API. [N4] Use the supported, version-pinned public command interface initially; direct Rust crate embedding needs separate qualification.

A `tui split` belongs entirely to that utility's rectangle. It cannot split the surrounding Theorem window, add workspace-level tabs or a composer, or replace the workbench layout owner. A local TUI can use its own title or status affordance when it helps the task, with host theme roles projected through the SDK adapter. Closing the utility returns to its shell; closing or hiding the enclosing view follows the actual terminal/run owner's detach policy.

Source lifetimes require a deliberate adapter: supported streaming or refresh behavior must be verified for the pinned command and input type. The TUI can stop its live external input producer when it exits. A durable build, agent task, or simulation therefore belongs to its existing backend owner; a disposable observation process follows it and can end independently. Do not tie durable work's survival to a TUI pipeline. Headless inspection can evaluate source closures and hooks, so fixtures use explicit mock/read-only sources and the same execution policy as other scripts. Headless rendering alone is not a guarantee of no effects. [N4]

An ordinary external command launched from Nu remains an external process. It uses the execution environment's actual filesystem, network, and subprocess authority. Typed data and Theorem command signatures do not turn an unrestricted shell into a capability sandbox. A bridge operation follows the same admitted owner authorization and receipt rules as its IDE counterpart. A direct external Git command triggers the SCM owner's normal refresh and stale-plan handling; it does not receive a fabricated SDK operation receipt.

When a utility provides genuine semantic targets, its adapter may contribute stable widget IDs, current geometry, resource revisions, and task/goal references to the existing presence host. Headless debug geometry is a test fixture, not live geometry for a differently sized active terminal. A raw PTY with no semantic adapter remains usable with terminal-level presence; the system does not infer document locations or success from colored text. The IDE's protected input regions and follow/takeover rules apply to these utilities too.

Fully embedded Nushell execution or direct embedding of `nu-tui` is a later qualification track. It requires an explicit runtime, dependency, input, rendering, and authority adapter. Failure of that track must not block the supported PTY profile or justify removing the first-class Ratzilla IDE requirement.

## 4. Document and editor contract

### 4.1 Opening and editing

Opening returns an authority-backed document reference, text snapshot, revision, encoding/line-ending metadata, supported operations, and subscription cursor. Each view maintains a projection plus its local edit queue. Every mutation includes the expected document revision and a stable operation/request identity through the SDK. Duplicate delivery must not duplicate edits.

The existing ordered owner synchronization is the initial baseline. A new widget’s internal buffer and undo stack must not silently replace this protocol. Until a proper transformation/rebase strategy is implemented and tested, incompatible concurrent changes produce a conflict with a recoverable draft. They do not overwrite newer content or guess offsets. [T1] [T2]

Local state distinguishes: unsubmitted draft, locally checkpointed draft, submitted/pending, accepted, saved, conflict, and owner unavailable. The UI can be quiet while remaining truthful: a compact dirty/sync indicator, a local conflict affordance, and an inspectable error are enough. “Saved” requires the owner’s save receipt. A local persistence checkpoint alone does not mean disk or remote storage accepted the file.

### 4.2 Simultaneous human and agent edits

Agents edit through the same document authority using their authenticated actor identity. A submitted patch is bound to explicit document versions; a multi-file plan binds every affected resource. Applying the plan succeeds only with the provider’s documented atomicity, or reports individual outcomes and recovery instructions when the provider cannot transact all files together. The UI must not imply all-or-nothing behavior without backend support.

The human’s cursor and selection remain anchored through accepted changes when the authority supplies valid mapping information. Unmappable changes preserve the user’s draft and show a resolvable conflict. Undo reverses the user’s recorded edit contribution according to the owner’s history semantics; it must not silently revert an agent’s intervening accepted work.

Input arbitration for an attached PTY is separate from document conflict management. Human typing or paste into a shared terminal fences agent terminal writes until explicit handback. Selecting or copying text does not interrupt. This does not impose a global lock preventing agents from editing unrelated resources through authorized document operations.

### 4.3 Editor requirements

| Area | Initial requirement | Extension |
| --- | --- | --- |
| Text editing | Selection, insert/delete, indentation, clipboard, undo/redo, find/replace, line navigation | Multiple cursors and advanced rectangular selection |
| Source display | Line numbers, current line, matching delimiters, syntax roles, configurable wrapping and tabs | Semantic token overlays and inlay hints where providers support them |
| Navigation | Go to definition, back/forward, references, file/symbol picker | Type hierarchy, implementation navigation, call hierarchy |
| Completion | Cancellable, revision-bound suggestions with mouse/keyboard acceptance | Snippets and richer documentation |
| Changes | Inline/side-by-side diff, changed line markers, revision labels | Focused diffs with expandable unchanged context |
| Folding | Explicit fold state separate from document text | Grammar-derived ranges and saved local fold preferences |
| Reliability | Draft recovery, owner disconnect state, Unicode-correct edits | Large-file specialized modes |

There must be an explicit conversion boundary between UTF-8 byte offsets, Unicode scalar offsets, UTF-16 positions, grapheme clusters, and terminal cell columns. These are not interchangeable. Source services own source coordinates; renderers own cells. Wide characters, combining sequences, emoji, tabs, CRLF, and an edit crossing a surrogate pair are required fixtures.

Typing, scrolling, and selection must remain usable while diagnostics or syntax updates arrive. Stale token ranges or completion edits are discarded or re-requested; they are not painted onto a different document revision.

## 5. General language support and Structure view

Rustlens is specifically a Rust source inspector built around `syn`, with Rust item and Cargo dependency views. It is a useful reference for readable structure inspection, not the general language engine for this IDE. [R1]

Theorem’s Structure view is language-neutral. Its normalized items include stable identity where available, display name, symbol kind, source location, selection range, optional children, and provider/revision metadata. A language provider can supply semantic document symbols. A parser adapter may supply syntactic structure when semantic services are absent, but the UI and agent results identify the source and do not present syntax-only inference as compiler truth.

A Rust adapter can expose functions, types, traits, implementations, modules, and Cargo dependencies. A TypeScript adapter can expose modules, classes, interfaces, functions, and project dependencies. Unsupported languages still receive reliable plain text editing; a generic interface does not imply identical analysis for every language.

The existing language port already requires a workspace document and numbered revision for hover, completion, navigation, references, diagnostics, format, and rename. The frontend must retain that discipline. Format and rename can produce plans; applying a plan remains a separate owner operation. Additional symbol, hierarchy, or code-action operations must be added through the real provider contract rather than simulated in the UI. [T3]

Provider failures leave source editing functional. A crashed language process can restart independently. Findings from an earlier provider generation cannot replace newer findings after restart. Partial indexing results are labeled as partial and can be used without forcing a global loading screen.

### 5.1 Nushell authoring

Treat `.nu` as a supported source language through the existing language provider contract. Nushell supplies a built-in LSP server launched with `nu --lsp`, including parser diagnostics, completion, hover, navigation, and rename. Its default startup loads user configuration and registered plugins; startup commands that write external stdout can interfere with LSP messages. The adapter therefore declares its runtime and configuration profile explicitly. [N1]

The managed language-service profile starts from known configuration, loads only declared modules/plugin signatures, supplies the supported workspace-folder context, and keeps protocol output separate from diagnostics. A user's interactive profile may opt into personal configuration separately. A quiet startup option is not an execution sandbox, and parsing/inspection tools must run under the declared execution policy rather than gaining authority from an editor action. [N1] [N3]

The provider maps unsaved document revisions, incremental changes, diagnostic spans, cancellation, and restarts through the same IDE owner contracts as other languages. A cached command signature must carry the SDK capability-generation context, so renamed, unavailable, or revoked capabilities do not remain falsely advertised. Completion may disclose allowed signatures without invoking the operation or scanning resources outside the caller's scope. Formatting, symbols, or debugging are enabled only when the selected provider actually supports them.

The first `.nu` fixture covers an imported module, a typed custom command, a syntax/type error, an unavailable external executable, and a source edit arriving while an old diagnostic is pending. A parser error and an execution-time failure remain distinguishable and link to the precise executed or inspected source revision. The absence of Nu language tooling leaves plain source editing and explicit execution available where the execution host supports them.

## 6. Search Everywhere

Search Everywhere is a shared SDK service with an IDE presentation, not a private IDE search index. OpenIDEA’s provider interface is a useful reference: contributed categories return bounded results with typed location or command targets, and calls are cancellable and noninteractive. Theorem extends the same idea across applications and resources. [I2]

### 6.1 Search scope

Initial providers cover files, document text, symbols, registered operations, and open views. Application packages, saved artifacts, agents, simulation scenarios/runs, and database objects contribute through the SDK as those applications ship. The IDE neither hardcodes every application’s resource schema nor indexes private content outside the caller’s scope.

Default scope is the active workspace. Users can deliberately widen it. The picker shows short category labels and relevance-ranked results, with explicit filters rather than a page of setup choices. A preview is read-only. Enter on a resource navigates; Enter on an operation follows the operation’s declared invocation flow, including required parameters or existing authorization. Merely searching or highlighting a command never executes it.

### 6.2 Provider contract

The SDK owns the final schema. Required information is:

| Element | Required semantics |
| --- | --- |
| Request | Query text, query generation, scope, optional category/filter, result limit, cancellation and deadline context |
| Provider declaration | Stable provider/category IDs, supported filters, resource scopes, registration version |
| Result identity | Stable provider-local key plus provider ID, typed kind, title, concise secondary text |
| Target | Resource plus optional source location, view target, or registered operation with validated arguments |
| Provenance | Provider, resource revision when relevant, result freshness/partial status |
| Ranking | Provider ordering plus host merge policy; bounded top-k and stable ties |
| Pagination | Opaque continuation associated with the same query generation and scope |

A changed query cancels prior work. Late results from older generations are ignored. Provider failure is local: useful results from other providers remain visible. Search streams partial results within a fixed host budget and does not wait for the slowest provider. Permission revocation invalidates cached results and previews.

Opening a file result resolves its current identity and location. If the file moved, the resource resolver follows the stable reference if available. If the location’s revision is stale, navigation uses an explicit mapping or falls back to the current file with a visible stale-location note. A line number alone must not silently select unrelated code.

The picker restores previous editor focus and selection when dismissed. Its accessibility representation announces category, title, selected result, and whether more results are loading; it does not narrate every streamed item.

## 7. Integrated Git client

Git is a first-class IDE capability and can also open as a dedicated workspace view using the same SCM owner. The existing port exposes status, diff/show, stage/unstage, discard with restore identity, commit/amend, branches, fetch/push, merge, blame, conflict resolution, and log mappings. These source mappings are useful starting points; each requires live provider verification. Hunk/line staging is not established by the inspected path-based stage operation and must be implemented explicitly if adopted. [T4]

### 7.1 Working layout

The default Git view uses a compact changes list and a diff. It clearly distinguishes worktree changes, staged index changes, untracked files, and conflicts. A file changed in both index and worktree retains both facts. Commit input lives in this Git view, not in the workspace as a general composer. History and branch information are revealable local views; the normal editing layout does not become a permanent Git dashboard.

| Capability | Initial deliverable | Later enhancement |
| --- | --- | --- |
| Inspect | Repository identity, branch/HEAD, clean/dirty/conflict state, staged/worktree diff | Blame and richer commit graph |
| Prepare | Stage/unstage selected files, inspect exact staged content | Hunk and line staging after revision-bound patch support |
| Commit | Message, staged preview, commit receipt, observed new HEAD | Amend with explicit scope; signed-commit provider support |
| Branches | List/create/switch with dirty-worktree handling | Worktree management and branch comparison |
| Synchronize | Fetch and push through existing credentials/authorization | Rebase, cherry-pick, stash, richer remote workflows |
| Resolve | Base/ours/theirs/result conflict view and validated result submission | Multi-file guided conflict navigation |

The initial usable release must include branch selection, fetch/push, and a real conflict path as well as status and commits. Advanced graph decoration is not a substitute for these operations.

### 7.2 Git correctness

Git operations bind repository identity and an observed repository state token where supported. At minimum, commit preparation identifies the expected HEAD and exact staged tree/index snapshot. The service must detect changes between preview and mutation or rebuild the preview before applying. Staging never reads unsaved editor contents implicitly: saving a document and staging a worktree version are explicit operations with an understandable sequence.

Hunk staging, when added, binds the original blob/index identity and the selected patch. It must reject stale context instead of applying a visually similar hunk to a newer file. Conflict resolution binds conflict stages and the result’s document revision. A successful resolve updates the owner’s index state and then refreshes the view.

Mutations serialize under the repository service’s own concurrency model. The UI does not implement a second lock file or assume a disabled button prevents an agent or shell command from modifying the repository. External Git changes cause an owner refresh and invalidate stale plans.

An unsaved document affected by branch switching, discard, merge, or restore receives the owner’s actual conflict/precondition behavior. The frontend must preserve recoverable drafts. It does not auto-save all open files or discard local text as a convenience. Destructive or externally consequential operations follow existing Theorem authorization, with concrete affected paths and revision context when review is required. Routine navigation and inspection add no approval layer.

Push cancellation and transport failure can produce an uncertain result: the remote may already have accepted the update. The UI reports that state and asks the owner to reconcile; it never blindly retries a mutation. Git hooks, credential prompts, and signing requirements surface through the task/service contract without leaking secrets into logs.

## 8. Run, test, debug, and application preview

Run configurations name a project resource, command or provider operation, environment/profile reference, working directory, and output/session destination. They do not embed secrets in a layout. The run service creates an execution identity independent of its output view. Reopening output attaches to that execution; closing output does not cancel it.

The initial IDE supports build/run, test invocation, structured test outcomes where the provider offers them, output navigation, cancellation, and application preview. A test’s reported pass/fail comes from the runner’s result, not text decoration. Plain process output remains available when structured results are absent. Preview URLs or artifact references are resolved through existing authorized preview services.

Debugger integration uses existing debug/DAP ownership. Breakpoints, active thread/frame, variables, stepping, and pause/continue are the intended feature set. Shipping the initial IDE need not wait for debugger parity if the product labels it accurately; retiring the old IDE surface for a workflow that needs debugging does require that workflow’s replacement gate. A side-by-side compatibility route is preferable to claiming parity from interface declarations.

The build loop for a Theorem application is: edit source or graph → validate → build in the declared runtime → open the resulting preview/artifact → inspect results → revise → retain a version. A preview failure is local to that build. It must not unload the source editor or terminate unrelated agent runs.

### 8.1 Running Nushell source and utilities

Run `.nu` source through the existing execution owner using a declared interpreter and argument vector. `nu script.nu` starts a separate Nu instance, while `source` evaluates within the current shell scope; they are different operations and must not be silently substituted. [N2] The default IDE Run action creates a source-bound execution rather than injecting editor text into whichever terminal happens to be focused. An explicit send-to-terminal action remains available under the terminal's input ownership contract.

Bind each execution to the exact source revision or retained draft snapshot, declared module/dependency revisions, Nu runtime version, working directory, environment/profile references, actor, and result/session identity. Secrets stay in existing environment/credential owners. The Run UI identifies whether it uses a saved revision or an intentional draft snapshot. Later edits do not relabel older output as a result of the new source.

Script language is explicit in a run configuration. Bash scripts continue to invoke Bash; Nushell scripts invoke Nu. Do not guess the language from a currently selected terminal or automatically translate quoting, redirection, variables, or control flow. Nushell has distinct syntax and command behavior, documented separately from Bash. [N5] Pass untrusted parameter values as arguments or structured bridge input rather than concatenating them into a command string.

Report interpreter diagnostics, stdout/stderr, exit status, cancellation, and child operation outcomes without collapsing them into a decorative success badge. A pipeline that submits work can finish before that work completes; retain the returned owner run reference. Closing a result pane does not cancel the run. Stop addresses the execution owner, and previously dispatched external effects may require reconciliation even after the shell exits.

The SDK's Nushell Code Mode profile is a separate execution mode, with its own admitted commands and resource budgets. The IDE may edit, inspect, or launch that profile after its SDK gates pass; installing an interactive Nu shell does not enable unrestricted Code Mode automatically.

## 9. Markdown and documentation

Markdown is editable source with an optional preview or source/preview arrangement. Both views resolve the same document and revision. Clicking a preview location can navigate source when a reliable source map exists; otherwise the interface does not pretend it knows the exact range. Links use the SDK resource resolver and scoped external navigation policy.

Theorem’s current Markdown implementation remains the starting owner and rendering path. `ratatui-markdown` contributes useful reference features: styled prose, tables, collapsible structures, preview widgets, and extension hooks. Its current manifest declares Ratatui 0.30 and a custom `LicenseRef-sysl-1.0` license. Adoption requires a deliberate license and target-compatibility decision; the IDE does not need to replace its existing Markdown renderer to ship these product behaviors. [M1] [M2]

Images and diagrams negotiate available rendering capabilities. A native terminal image protocol, browser texture, cell approximation, and text fallback are different renderers. A supported Mermaid subset must be identified; a library having some diagram support is not a guarantee that every Mermaid diagram renders. Markdown preview never executes arbitrary embedded scripts or shell commands merely because an agent generated them.

## 10. Theme, input, accessibility, and motion

### 10.1 Appearance

Use Theorem’s existing semantic theme roles. The current core explicitly receives its palette from the host and names shared roles for chrome, text editing, syntax, diagnostics, Markdown, changes, and terminal ANSI colors. These remain the basis for user-editable application, workspace, and supported local overrides. The IDE must not hardcode a separate OpenIDEA, Rustlens, or package-demo palette. [T5]

Selection, focus, changed lines, errors, warnings, and syntax classes have distinct roles. Meaning also has a shape, glyph, label, or accessible description where required; color is not the sole carrier. UI overlays may use semantic highlighting, while arbitrary PTY output keeps its terminal interpretation. The IDE must not parse arbitrary output and recolor it as trustworthy structured data.

### 10.2 Input routing

The focused input target receives text exactly once. Host shortcuts are handled before application shortcuts only when explicitly reserved; otherwise the active control owns the key. Pointer focus changes do not send accidental text to another pane. Escape dismisses the nearest transient control before affecting a broader view. A command palette action that would close the application is distinct from Escape.

Browser IME preedit remains local until commit, displays with the existing preedit style, and is not submitted to document authority as a series of accepted characters. Clipboard uses the host abstraction and permission result. Copy must preserve logical text rather than terminal padding or line-number gutters. Paste respects control context and limits, preserves newlines, and does not accidentally execute terminal commands from editor focus.

Native input degrades according to capabilities. An unavailable clipboard or modifier key is reported through the command’s actual outcome and an alternative interaction path. Mouse, standard platform edit/navigation shortcuts, and keyboard-only control are required; modal keymaps are optional preferences.

### 10.3 Accessibility and motion

Browser hosts expose semantic roles for editor, text selection, tool view, tree, completion list, search result, diagnostic, diff hunk, and command controls. Accessibility cannot rely solely on painted terminal cells. The semantic representation follows the currently presented editor projection and focus, including local draft and IME preedit where appropriate; pending state and the acknowledged resource revision remain explicit metadata. A screen reader must not lag behind visible typing while waiting for a remote acknowledgement. This projection does not create a duplicate hidden document authority.

Reduced motion disables nonessential transitions and terminal effects while preserving operation feedback. An animation adapter can emphasize a completion or focus transition within its assigned region; it cannot write raw output around the renderer, move semantic content, conceal errors, or synthesize success. Cursor blink and progress activity have separate user settings.

## 11. Dependency adoption decisions

| Reference | Intended use | Gate before production adoption |
| --- | --- | --- |
| Nushell | First supported shell integration, structured SDK command consumer, `.nu` authoring, and pane-local utility TUIs | Pin executable and plugin/module versions; prove PTY lifecycle, source-bound runs, typed bridge fidelity, and profile-specific authority |
| Nushell `tui` command family | Small script-authored IDE utilities and headless inspection fixtures | Command/version availability, alternate-screen restoration, bounded live sources, local input/theme/presence adapter; no automatic Rust API or browser support assumption |
| OpenIDEA | Search Everywhere, navigation, coherent IDE interaction | Recreate necessary behavior over Theorem contracts; select code reuse only after dependency/license review |
| Existing `workbench-editor` | Primary editor integration and owner synchronization | Verify current browser editing and recovery path; preserve authority contract |
| `ratatui-code-editor` | Evaluate folding, diff presentation, selection, syntax widget improvements | Owner-sync adapter, Ratatui compatibility, Tree-sitter target build, host clipboard replacement, licenses |
| Existing Markdown components | Source/preview and documentation surface | Same-document revision coherence and input/accessibility checks |
| `ratatui-markdown` | Feature reference; optional renderer module | SySL obligations decision, target build, limited diagram/image capability disclosure |
| Rustlens | Structure/inspection design reference; optional Rust-specific adapter | Clearly scoped Rust semantics; no replacement of general language providers |
| Rataflow | Optional dependency/call/architecture graphs and graph resources | Graph interaction uses SDK adapter; source graph has real provider provenance |
| Terminal animation library | Optional bounded presentation effects through shared SDK | Target build and budget; reduced motion; no operation/state ownership |

At inspection, `ratatui-code-editor` 0.0.6 declares an MIT license, `ratatui-core` 0.1, default Crossterm support, Tree-sitter 0.26, and an unconditional `arboard` dependency. This is a concrete reason to prove the browser build and clipboard seam before selecting it as a replacement. Its advertised feature list is a reference for evaluation, not a measured integration result. [E1] [E2]

Rataflow can visualize actual relationships exposed by a provider. It does not invent call graphs from filenames or show unrelated agents as collaborating. Dependency diagrams must distinguish declared package dependencies from inferred or runtime relationships.

## 12. Delivery sequence and release gates

### Slice 0 — Nushell first (shared M0a and M0b)

M0a delivers the optional first-party Nushell PTY profile and the SDK's initial structured query bridge before replacing editor widgets or building new graph/animation integrations. Demonstrate it from the browser terminal workspace with direct input, resize, an existing Bash profile beside it, and close/reopen through the real terminal owner. If no native or remote execution host is available, present that capability as unavailable while the embedded IDE remains usable.

M0b adds the first bounded owner operation and pane-local TUI recipe. The IDE-connected recipe retrieves authorized diagnostics as structured records, filters them, presents a compact local list, and opens the chosen revision-bound source target through the shared resolver. A display-only snapshot is sufficient for this first demonstration if labeled truthfully; live refresh is a separate explicit capability. Include a retained `.nu` utility, shell restoration after exit, and a headless interaction fixture with explicit permitted sources where the pinned runtime provides `tui debug`. Neither fixture counts as live presence integration or browser WASM validation.

Pass the SDK shell/bridge gates and IDE-039, IDE-040, IDE-043, IDE-044, and IDE-045 before calling this increment integrated. Slice A then provides the embedded editor and source-bound `.nu` Run path; Slice B adds qualified language tooling. IDE-041, IDE-042, and IDE-046 become gates as those capabilities ship. Shell availability does not waive IDE-002 or the later workflow replacement matrix.

### Slice A — Editing and authority

Mount the existing editor as an SDK application in the Ratzilla workspace. Implement resource opening, semantic theme projection, input routing, recoverable drafts, two-view identity, document event flow, and source-bound `.nu` execution through the installed SDK runtime profile. Demonstrate the same source edited in two views and by an agent, including a rejected stale edit. This slice establishes a usable editing surface before library replacement work.

### Slice B — Find and understand

Ship shared Search Everywhere with files, symbols, text, actions, and views; integrate completion, navigation, diagnostics, and Structure for at least the provider languages chosen for the first supported project fixtures, including qualified `.nu` language support. Publish a capability matrix rather than a generic “all languages supported” claim. Add Markdown source/preview. Evaluate editor package features behind the stable owner seam.

### Slice C — Build and version

Ship build/run/test output and the Git client’s initial requirements, including a real merge conflict fixture. Connect preview to the SDK artifact/application resolver. Verify direct human operation and equivalent agent invocation against the same authorities.

### Slice D — Extend and retire selectively

Add graph inspections, advanced diff/folding, debugger workflows, native target support, and broader provider coverage in priority order. Remove the old IDE entry point only for workflows that pass a replacement matrix covering editing, navigation, run/test, Git, recovery, accessibility, extension needs, and supported languages. Do not make adoption of a new editor widget or every optional library a prerequisite for useful delivery.

### 12.1 Proposed performance targets

These are acceptance targets to measure, not current results. Establish a declared baseline machine/browser and fixtures before tuning: a 10,000-line source file with long and Unicode-heavy lines; a 100,000-file search catalog with virtualized results; 1,000 diagnostics; 500 changed paths; and three adjacent active agent terminals. Target p95 local input-to-paint below 50 ms while analysis runs, first local indexed search results within 150 ms, and continuously responsive scroll during background updates. Remote service latency is measured separately. Large files may enter a clearly labeled bounded-feature mode rather than freeze the workspace.

A hidden IDE view stops unnecessary painting and animation; subscribed document ownership and durable runs follow their own lifetime policies. Memory and event queues have explicit caps. After a disconnect, recovery uses an event cursor or owner resnapshot, with held local edits preserved until reconciliation.

## 13. Acceptance cases

| ID | Scenario | Required result |
| --- | --- | --- |
| IDE-001 | Open an IDE beside two agent terminals | Approved rail-and-panes composition remains; no global composer, workspace title, or avatar rail appears |
| IDE-002 | Open a project resource in browser Ratzilla | Useful editor renders and edits through existing owners; no native filesystem or clipboard dependency runs in shared logic |
| IDE-003 | Open one document in two views, then close one | Remaining view retains its document and accepted revision; no attached process stops |
| IDE-004 | Type, change focus, maximize, and restore | Draft, cursor, selection, scroll, and active target remain correct |
| IDE-005 | Agent patch races a human edit | Owner accepts a valid plan or reports conflict; newer text is not silently overwritten |
| IDE-006 | Retry an edit after acknowledgment transport loss | Stable operation identity prevents duplicate insertion; uncertain status reconciles with owner |
| IDE-007 | Disconnect with unaccepted edits, then reconnect | Recoverable draft remains; UI distinguishes local checkpoint from accepted/saved state |
| IDE-008 | Undo after an intervening agent edit | Undo follows documented actor/history semantics and preserves unrelated accepted changes |
| IDE-009 | Edit emoji, combining text, CJK, tabs, and CRLF | Source offsets, cell geometry, selection, clipboard, and service positions agree |
| IDE-010 | Use IME composition while diagnostics arrive | Preedit stays local; one committed edit reaches authority; stale ranges are not applied |
| IDE-011 | Receive old completion/token/diagnostic results | Wrong revision or provider generation is discarded or re-requested |
| IDE-012 | Open unsupported language and unavailable LSP | Plain editing works; semantic capabilities accurately reflect availability |
| IDE-013 | Inspect Rust and TypeScript structure fixtures | General Structure view displays correct provider data; Rust-only analysis is labeled and scoped |
| IDE-014 | Type three search queries rapidly | Only current-generation results remain; old providers are cancelled or ignored |
| IDE-015 | One Search Everywhere provider fails | Other provider results remain usable; failure is local and inspectable |
| IDE-016 | Highlight an operation search result | No operation executes until explicit invocation and required arguments/authorization |
| IDE-017 | Search an inaccessible resource | Neither result nor preview leaks across the caller’s scope |
| IDE-018 | Open a moved or stale source result | Resource resolution or explicit stale-location behavior prevents false navigation |
| IDE-019 | View a path with staged and unstaged changes | Both states remain visible and each diff has the correct base |
| IDE-020 | Commit after another actor changes the index | Expected state is checked; commit uses reviewed content or requires refreshed preparation |
| IDE-021 | Stage with unsaved source edits | Operation stages an explicit saved/worktree version; it does not silently save or stage editor draft |
| IDE-022 | Switch branch or discard with local draft | Owner preconditions apply; draft remains recoverable; no silent text loss |
| IDE-023 | Resolve a real merge conflict | Base/ours/theirs/result identities are correct; stale conflict state is rejected; index reflects accepted resolution |
| IDE-024 | Push returns a transport error after dispatch | UI represents uncertainty and reconciles before retrying; it does not assert failure or success prematurely |
| IDE-025 | Run tests and close their output view | Execution lifetime remains independent; reopening attaches to the same run and truthful outcomes |
| IDE-026 | Edit Markdown with preview open | Both views reflect one revision authority; unsupported graphics have an explicit fallback |
| IDE-027 | Change theme and syntax roles at runtime | Editor, Git, search, Markdown, and native terminal colors follow resolved host roles without new hardcoded palette |
| IDE-028 | Use pointer, keyboard-only, and screen reader flows | Core edit/search/Git/run operations are reachable with coherent focus and semantic information |
| IDE-029 | Enable reduced motion or hide the view | Nonessential effects stop; no operation or feedback correctness changes |
| IDE-030 | Human types or pastes into an agent terminal | Agent PTY writes are fenced until explicit handback; copy/selection alone does not interrupt |
| IDE-031 | Invoke edit/search/Git/run via an agent | Same operations, resource scopes, preconditions, and receipts as human UI; no required UI scraping |
| IDE-032 | Exercise declared performance fixtures | Budgets are measured and recorded; unavailable targets are reported rather than asserted passed |
| IDE-033 | Evaluate third-party editor/Markdown module | Browser/native compatibility, owner sync, notices, and dependency costs are recorded before adoption |
| IDE-034 | Attempt retirement of an old IDE workflow | Workflow replacement matrix passes; missing provider/debug/extension behavior remains explicitly supported elsewhere |
| IDE-035 | Agent highlights a source range, then the view scrolls or source changes | Presence resolves the current semantic target with matching revision and geometry, or withdraws the stale highlight |
| IDE-036 | Follow an agent, then navigate or type locally | Following suspends in the affected view, user input retains ownership, and unrelated agent work continues |
| IDE-037 | Observe an agent intent, pending edit, and completed operation | Distinct stages reflect actual task/operation metadata; success animation follows the owner receipt |
| IDE-038 | Presence crosses an IDE pane containing a popup or caret | Existing presence system protects input regions and never steals focus, reflows source, or changes authority |
| IDE-039 | Open Nu and Bash profiles side by side in the browser terminal workspace | Qualified native/remote runtimes use existing PTY/execution owners, direct input and resize work, selected shell preferences remain intact, and no browser WASM claim is made |
| IDE-040 | Request IDE diagnostics through the Nu bridge, then revoke a capability or change the source revision | Results retain scope, identity, revision, and provenance; revocation and stale-target rules apply through the same owners, with no private command registry or fabricated operation receipt |
| IDE-041 | Edit an unsaved `.nu` file while Nu LSP restarts or returns old findings | Declared configuration and workspace context are used; protocol output stays clean, current source remains editable, and stale diagnostics/completions cannot replace current-generation data |
| IDE-042 | Run a `.nu` draft, edit it again, and inspect the earlier result | Execution binds the chosen exact snapshot, runtime, modules, cwd and profile; old output retains that source identity, and source submission is distinct from focused-terminal text injection |
| IDE-043 | Open a Nu utility containing a split, input field, and preview, then leave it | Layout stays inside its pane; active input/human takeover remains correct; alternate-screen restoration returns to the shell without introducing global chrome or stopping unrelated work |
| IDE-044 | Inspect a Nu utility once with snapshot data and once with a supported refresh source | Snapshot is never labeled live; refresh has explicit generation, cancellation, budget and freshness behavior, with no duplicate effect dispatch |
| IDE-045 | Launch existing Bash and new Nushell run configurations containing language-specific syntax | Each invokes its declared interpreter with explicit arguments; neither selected terminal profile nor quoting heuristics reinterpret the script |
| IDE-046 | Use a Nu utility's headless widget fixture and then resize its live view during an agent interaction | Headless geometry remains test evidence; live presence requires current semantic targets, resource revision and geometry, and withdraws stale highlights while preserving protected input regions |

## 14. Evidence and implementation follow-up

Sources below were inspected for this specification on 29 November 2026. Branch URLs are mutable; implementation must pin selected dependencies and source revisions in its lockfile/evidence record. No dependency was compiled, no live IDE provider was exercised, and no benchmark was run while writing this document. Source declarations establish integration surfaces, not release readiness.

- **[T1]** Theorem-UI editor layering: [workbench-editor/src/lib.rs](https://github.com/Theoremrs/Theorem-UI/blob/main/terminal/crates/workbench-editor/src/lib.rs), inspected blob `1eecc124cf4c5e29cb168775c06a72744f126754`.
- **[T2]** Theorem-UI document port: [documents/port.ts](https://github.com/Theoremrs/Theorem-UI/blob/main/src/lib/workbench/documents/port.ts), inspected initial 220 lines; blob `383fff11315b31e62198d88911c5d08cb7fa44af`.
- **[T3]** Theorem-UI language port: [language/port.ts](https://github.com/Theoremrs/Theorem-UI/blob/main/src/lib/workbench/language/port.ts), blob `b41a144d4f3fa062dc13d7bf56a0306096269788`.
- **[T4]** Theorem-UI SCM port: [scm/port.ts](https://github.com/Theoremrs/Theorem-UI/blob/main/src/lib/workbench/scm/port.ts), inspected initial 200 lines; blob `a4fcfcbe1c01c47b4b85a8239a6b987b40070371`.
- **[T5]** Theorem-UI semantic themes: [workbench-core/src/theme.rs](https://github.com/Theoremrs/Theorem-UI/blob/main/terminal/crates/workbench-core/src/theme.rs), inspected initial 100 lines; blob `aa76acbfc7e2331ec5b182fcbf30f1aa9e4ad378`.
- **[I1]** OpenIDEA [package.json](https://github.com/l0ng-ai/openidea/blob/main/package.json), inspected version 0.1.55; blob `a484b76e328752aae08ffa984e75b1651a5b90b5`.
- **[I2]** OpenIDEA [SearchProvider](https://github.com/l0ng-ai/openidea/blob/main/sdk/rust/openidea-plugin/src/search.rs), blob `3d6921a313ffecb61c49bda7e1548eee40594850`.
- **[E1]** Ratatui Code Editor [README](https://github.com/vipmax/ratatui-code-editor/blob/master/README.md), inspected initial 210 lines; blob `b84356787f2fced44a5f9f8be976cce728929378`.
- **[E2]** Ratatui Code Editor [Cargo.toml](https://github.com/vipmax/ratatui-code-editor/blob/master/Cargo.toml), version 0.0.6; blob `f2beac7ff1b2446997eebe4823135db2753d5a5f`.
- **[M1]** Ratatui Markdown [Cargo.toml](https://github.com/celestia-island/ratatui-markdown/blob/master/Cargo.toml), version 0.3.7; blob `3c9fc647a0403de5a0169a81771136a990df0301`.
- **[M2]** Ratatui Markdown [LICENSE](https://github.com/celestia-island/ratatui-markdown/blob/master/LICENSE), inspected sections through 14; blob `c89886829dccd02c9a7ed92204b78613cd4274bb`. This is a dependency decision record, not a legal compatibility conclusion.
- **[R1]** Rustlens [README](https://github.com/yashksaini-coder/Rustlens/blob/main/README.md), inspected initial 90 lines; blob `1fa8f913be2b5c95f3f8aa6c50053f2da7fb6057`.
- **[N1]** Nushell official [Language Server](https://www.nushell.sh/book/language_server.html): built-in LSP, startup configuration, workspace context, and supported editor operations; inspected for revision 0.2.
- **[N2]** Nushell official [Scripts](https://www.nushell.sh/book/scripts.html): separate-process script execution and current-scope `source` semantics; inspected for revision 0.2.
- **[N3]** Nushell official [Configuration](https://www.nushell.sh/book/configuration.html): explicit startup profiles, configuration files, and interpreter flags; inspected for revision 0.2.
- **[N4]** Nushell official [Building TUIs with tui](https://www.nushell.sh/book/tui.html): command-based widget composition, local splits, alternate-screen runtime, and headless debug path; inspected for revision 0.2.
- **[N5]** Nushell official [Coming from Bash](https://www.nushell.sh/book/coming_from_bash.html): command and syntax differences; inspected for revision 0.2.

