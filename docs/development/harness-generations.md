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
