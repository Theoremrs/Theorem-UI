# Theorem's Nushell bridge

Two crates and one saved application. `theorem-bridge` holds the rules — the host's operation
listing, loss-aware values, the seven owner outcomes, the admitted execution context, a bounded
sweep's request — and owns no Theorem state. `nu_plugin_theorem` projects them as Nu commands over
the pinned Nushell 0.116.1 plugin protocol. `apps/run-inspector` is a saved `.nu` application that
uses them.

Build and test with the manifest that owns the changed package, on the pinned toolchain:

```
cd nushell && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cd nushell && THEOREM_TEST_NU=<path to nu 0.116.1> cargo test --test app -- --ignored
```

## Two ways to call an operation

`theorem invoke <operation> <record>` sends any operation the workspace host lists, through the
canonical operation envelope, and answers with the owner's outcome as a record:

```nu
theorem invoke run.list {}
theorem invoke scm.push {remote: origin, expected_head: a1b2} --request-id push-1
theorem invoke search.query {query: "bridge"} | get answer
```

`theorem adapters` prints a Nu module with one first-class command per listed operation, generated
from the same listing the plugin reads:

```nu
# Phase 1: generate it from what this host lists now.
theorem adapters | save --force theorem-adapters.nu
```

```nu
# Phase 2, in a later invocation: Nu resolves `use` while parsing, before anything runs, so the
# module must already be on disk. Ship it with a script, or generate it in a setup step.
use theorem-adapters.nu *
theorem run.list
theorem scm.push --remote origin --expected_head a1b2 --request-id push-1
```

A generated command is a projection, not a second catalog: its operation, its help and its flags
come from the host's listing, and it dispatches by calling `theorem invoke`. Adding a capability to
a host needs no change here — regenerate the module. Admission is checked when a command runs, not
when the module was written, so a command whose operation has left the host's listing refuses with
`unlisted` rather than sending anything. Because the module is generated from a listing taken at one
moment, its header records that listing's workspace, generation and cursor: regenerate it when the
host's generation moves rather than trusting an old file.

`theorem capability search` lists the same operations with their declared effect and the rule that
classified it, so a caller reads what an operation does before dispatching it. Discovery alone never
dispatches.

## Transport and admission

Every request goes to the workspace host's own route — `GET …/workspaces/:id/capabilities` and
`POST …/workspaces/:id/operations/:operation` — over one `HttpTransport`, one request per call, no
retries. Two headers leave the process:

```
Authorization: Bearer <the context's binding>
Idempotency-Key: <per request>            # on an operation only
```

There is no `X-CSRF-Token` and no bootstrap pre-flight. **The execution-context bearer is the whole
admission for this transport.** A CSRF token defends a browser that attaches ambient cookie
credentials automatically, so a cross-site page can make the user's origin issue an authenticated
request. A shell is not that caller: its binding lives in a host-owned file a cross-site page cannot
read, it is presented explicitly on every request, and no cross-origin page can attach an
`Authorization` header without the host's CORS consent. This transport never uses cookies, so it
never needs a token; the browser SDK client keeps its own CSRF path, and that is a different
transport with a different threat.

The consequence a caller should know: an operation request leaves the process on the first attempt.
Nothing client-side stands between the shell and the owner, so a write whose answer never arrives is
`uncertain` (SDK §6.3) and is resent only under the same `--request-id`. The pre-flight this
replaced used to refuse a write before it was sent, which reported `rejected` for a request that had
no opportunity to affect anything; that indirection is gone because the route it needed
(`GET /api/environment/v1/bootstrap`) is a product-server route the workspace host does not expose.

## What both routes preserve

- **Effects come from declarations, never from names.** `SDK §6.1` asks each operation to expose its
  declared effects, and warns that a pure computation's journaled route may still write. A listing
  row may carry an optional `declaration` — the canonical descriptor's kind, effects,
  `mutates_state`, idempotency, required scopes and input schema — which this bridge reads and
  which no host emits today: the pinned `WorkspaceOperationCapability` contract has no such field
  (`operation`, `implemented`, `ready`, `granted`, `reason`), so adding it is a change to the
  backend's contract, proposed by this bridge and not yet agreed. Until a host sends one, every
  operation dispatches as a write and says `effect_source: undeclared`.
  A row classified `read` is one whose strongest declared effect is `read` or `compute` and which
  states its route mutates nothing; everything else — a stronger effect, an unknown effect word, an
  unreadable declaration, no declaration, no listing — dispatches as a write. A generated command
  prints what the host declared in its help, including where it declared nothing.
- **The seven outcomes, with the owner's own words.** `completed`, `accepted`, `rejected`,
  `conflict`, `cancelled`, `failed`, `uncertain`. A lost answer to a write is `uncertain` and is
  never retried by the bridge; the same request under the same key is a permitted exact retry.
  A revision conflict keeps the owner's whole problem record, so a `currentRevision` or a
  `receiptId` survives however a pipeline later reshapes the row. Only a `handle` the owner handed
  back promotes a write to `accepted`; a declared read's answer stays `completed`.
- **Exact values.** An integer beyond `i64` is refused, never rounded through a float; `IntegerText`
  stays text even when its value would fit; `null` and a missing key stay distinct; binary crosses
  as the owner's own `{$bytes, type: Uint8Array}` form. A generated command gives an integer or a
  nullable property no Nu type annotation, because `--count 10` would arrive as an int and
  `--count "18446744073709551616"` as text, and the owner's schema — not Nu's parser — decides.
- **One idempotency rule, shared.** A `--request-id` the caller supplies is bound to the digest of
  the request that first carried it, for every keyed command in the shell. A changed request under
  a used key is refused before anything leaves the plugin; a key the bridge generated for one
  command is never recorded, since no other command can receive it. The owner, which sees the
  request, is the authority across processes — this book catches a mistake in one shell and
  manufactures no durable dispatch guarantee.
- **Identity is never guessed.** The curated commands carry a row's `ref` and `query` so `theorem
  open`, `theorem runs stop` and `theorem refresh` act on proven identity and refuse a row whose
  identity a pipeline dropped. `theorem invoke` invents no `ref`: only a command that knows the
  owner's resource kind can name one, and a display handle is not an identity.
- **The context binds the workspace, and no token is printed.** The admitted execution context is
  read per call from `THEOREM_EXECUTION_CONTEXT`; its bearer goes out as an `Authorization` header
  and nowhere else. `theorem status --explain` reports the context's schema, host, workspace,
  epoch, expiry and the header names it sets, with the bearer shown as withheld — and `ContextView`
  has no field able to hold a token, so a call site cannot print one. A listing describing another
  workspace than the context admitted is refused as `context_workspace_mismatch` before anything
  else is sent. Authority expiring mid-session is refused by the context reader on the next call;
  revocation while a shell stays open is the owner's to detect, and it is checked there.

## Limits this area does not cross

Nothing here is evidence of a live host. The scripted double is an in-process fixture and the
`127.0.0.1` stub is a socket standing in for the host's wire shapes; every test in this workspace
still runs against a fixture. The integrated proof lives in the backend crate
(`apps/theorem-ide-host/tests/nu_live_proof.rs`) and was run on the continuation branch with this
workspace's plugin: a hosted nu 0.116.1 child reached `theorem status` admitted, `theorem capability
search` on the host's own listing, and `theorem invoke run.list {}` completed with the owner's own
answer. `theorem agents list`, `theorem apps list` and `theorem simulation
runs` report `no_owner_operation` because the workspace host lists no operation for them, and the
bridge never stands in for an owner with a catalog of its own. The release gate (`cargo test --test
release_gate`) fails if anything in this workspace claims browser, Ratzilla, WASM or Studio
computation outside a statement of what is not proven; native Nu output, a local `tui` and a Nu
pipeline graph do not satisfy SIM-002, SIM-003 or canonical graph validation.

Two earlier claims in this file's own words are worth stating as limits rather than features: the
generated module's flags are derived from an inline `input_schema` the host resolves, so a host that
names only an `input_schema_ref` yields a command whose whole input goes in `--input`; and
`theorem invoke` reports a read's coverage as `undeclared`, because a descriptor declares effects
and scopes, not whether the host answered a whole snapshot or one page — the curated commands can
vouch for that and the generic route does not claim to.
