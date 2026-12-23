# Isolated output-frame bootstrap

The packaged Cloudflare UI build defaults to
`https://theorem-output-frame.travisgilbert-portfolio.workers.dev/__output-frame/v2/`
through `VITE_THEOREM_OUTPUT_FRAME_URL`. The isolated Worker has one public
binding, `APP_ORIGIN=https://theorem.rs`, with previews disabled. It serves
the fixed package bootstrap and uses the desktop bootstrap's policy, headers
and path. It has no account, data, or service bindings and makes no outbound
requests.

With this checkout's locked dependencies installed, run:

```sh
node scripts/output-frame-worker/worker.test.mjs
bun scripts/output-frame-worker/build.mjs /absolute/path/to/new/worker.mjs
```

The first command starts local workerd on loopback and checks the response
bytes, headers, method and path restrictions, origin validation and zero
Worker egress. The second writes a standalone ES module to a new file.
Both verify the module against the approved deployment digest in
`build.mjs`. The workerd test also verifies the served HTML digest. Keep
the module outside the checkout. Release review must explicitly qualify
and update the pins if a source or toolchain change alters these bytes.

For a local rehearsal, set the UI build variable to a separate loopback
bootstrap and set that Worker's `APP_ORIGIN` to the exact loopback UI origin,
including its port. The public Worker's CSP only permits `https://theorem.rs`
as a frame ancestor. An HTTP 200 on a direct request or from a foreign
parent does not demonstrate successful framing. Explicit URL and HTML
metadata retain precedence in the UI resolver. Desktop and ordinary local
builds still use their existing configuration and fallback.

The scripts do not upload the module or change Cloudflare configuration.
The paired signed-in production UI and bootstrap qualification remains open.
