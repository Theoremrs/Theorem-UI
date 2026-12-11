# Harness Generations in Theorem UI

Open **Settings → Your Theorem → Harness Generations**. The Settings shell owns
this route and its navigation. The workspace lists harnesses owned by the
admitted account. An account with no enrolled harness can still browse the
catalog. Enrollment and migration are native runtime responsibilities.

- **Genesis Card** reads the native private and public-redacted projections
  separately. The public preview and downloadable JSON use only the redacted
  response. The emblem is rendered as an image, not inline markup.
- **Evolution** reads real retained experiences, eligible IDs, consent grants,
  experiment state, composition snapshots, candidates, and persisted evaluation
  receipts. Opening or cancelling a draft sends no write. Selected examples,
  purpose, locality, resource cap, and evaluation configuration are explicit.
  The client uses stable intent IDs for retries of experiment authorization,
  adoption and restoration. It shows blocked comparisons without enabling
  adoption when it cannot verify a qualifying receipt against the current
  incumbent. Restoration is for future runs and does not rewind other work.
- **Catalog** displays the native signed package listings, scope, limitations,
  effects, and supersession metadata. Catalog and portable-file import submit
  the complete signed package for native verification and install only a
  candidate. Export sends an explicit allowlist. Only the signed result of
  that review can be published, in a separate action. The server derives
  evidence and verified derivative ancestry and owns all compatibility,
  publisher, and license decisions.

The browser uses the typed native client in
`src/lib/theorem/harness-generations.ts` via a same-origin proxy. It does not
use MCP. Session bootstrap binds requests to the expected tenant and principal.
The proxy supplies the existing session/deployment bearer, exposes only the
operations the workspace uses, and returns private, non-cacheable responses.
Writes use the existing CSRF and idempotency mechanism. The native owner must
enforce ownership, consent, receipt trust, and activation policy.
Service callbacks are not exposed through this UI proxy.

## Local evidence and limits

`bun test src/components/generations src/components/settings/harness-generations.test.tsx src/server/generations-proxy.test.ts`

The Settings test follows its real navigation and renders the production
file-route component with the real typed client. Only the HTTP edge is
substituted. It exercises the projection switch, enable, rejection, explicit
experiment authorization and retry, install, export review, publish, adoption,
restoration, and a denied authority. The projection tests cover displayed
lineage and unknown outcomes. The proxy test covers a refusal to forward
worker-only calls.

These tests do not run the current Theorem or Django services. They do not prove
live worker dispatch, optimizer behavior, actual adoption in an ordinary turn,
package trust across two deployments, or a production browser deployment.
Those are separate, required acceptance oracles in the Theorem spec.

## Opt-in live mounted acceptance

Start the current UI build and a separate, disposable native deployment on
loopback with a configured real experiment worker. Use the same admitted
account for native provisioning and the UI. Provision a harness and two
selectable candidates under its current incumbent. One must have a durable
independent qualifying receipt and the other an inconclusive receipt. The
test consumes these actual server records and does not intercept routes.

Set `E2E_HARNESS_GENERATIONS=1`, `E2E_DATA_DIR` (a disposable directory),
`E2E_UI_PORT`, `E2E_API_PORT`, `E2E_GENERATIONS_HARNESS`,
`E2E_GENERATIONS_QUALIFIED` and `E2E_GENERATIONS_INCONCLUSIVE` (composition
digests). For the write path, also set `E2E_GENERATIONS_TASK_FAMILY`,
`E2E_GENERATIONS_EVALUATOR`, `E2E_GENERATIONS_OPTIMIZER`, and
`E2E_GENERATIONS_BUDGET` to values admitted by the disposable lab. Set
`E2E_CHROMIUM` if using an installed Chromium binary. Then run
`bun run e2e:harness-generations`.

The default opt-in run authorizes a real job and adopts the selected qualified
candidate. It is intentionally not suitable for a shared or production harness. It waits for a persisted worker callback to settle
the experiment and observes the resulting state in the rendered workspace.
`E2E_GENERATIONS_WORKER_TIMEOUT_MS` overrides its 120-second default. If
needed, set `E2E_GENERATIONS_ACCOUNT`, `E2E_GENERATIONS_PURPOSE`, or
`E2E_GENERATIONS_LOCALITY` for the disposable account and admitted worker lane.
`E2E_GENERATIONS_READ_ONLY=1` checks navigation, public redaction and receipt
gating without mutation and explicitly reports the worker and adoption gates
as not run. `E2E_GENERATIONS_OFFLINE=1` adds a browser-offline refresh and online
recovery check. Offline mode does not claim offline evolution or writes.

### Browser leg of the Rust/Django witness

The native A49 witness can hold its reopened loopback listener after its own
adoption and restoration assertions by publishing a private
`HG_WITNESS_UI_READY_FILE`. In a separate shell, point that variable at the same
path and run `bun run e2e:harness-generations-witness`. Start this runner before
the Rust handoff so Vite can warm the real Settings route. The runner uses a
separate local port and deletes its disposable browser state when it finishes.

The test-only handoff gives the browser an HttpOnly cookie sealed using the
application's session format and carrying the disposable native credential.
The browser checks refusal without the cookie and tenant admission with the
cookie, then enters through the real Account and Settings navigation. The
handoff does not exercise OAuth code exchange, and does not configure a
deployment-token fallback or intercept requests.

In this mode the browser reads actual post-restoration lineage and verifies
the previously adopted candidate cannot be adopted a second time. It selects
the handed-off retained ordinary journal and authorizes a new local-only
experiment with the deterministic worker pins and a one-unit local envelope.
The write path requires a real Django submission and its persisted callback
settlement. Browser adoption is deliberately not run on the shared harness.
The runner acknowledges the result to release the retained native listener.
