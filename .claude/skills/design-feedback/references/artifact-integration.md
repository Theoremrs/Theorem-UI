# Artifact integration

The updated Theorem-UI `app.check` operation accepts `design: true` alongside its existing inspection options. Use the operation schema advertised by the connected client, and retain the normal build/type/runtime result. The design result is an additional opt-in field.

The sandbox runs the shared DOM collector through `frame.design` before the inspection frame is disposed. The host validates the bounded response and applies the same evaluator as the CLI. Findings can carry `data-theorem-source` locations so an agent can return to the source that created the affected element.

The artifact's DOM is sandbox-reported evidence. It is useful for cooperative generation and debugging; it is not a trusted certification boundary against a hostile artifact. The optional `picture` remains an approximate reconstruction with font and rendering limitations. It is not a browser screenshot and cannot replace capture evidence for a pixel-fidelity claim.

A usable agent loop is: create or revise the artifact, call `app.check` with design measurements, inspect serious localized findings and unknowns, change the relevant source or tokens, then repeat the affected check. Keep user intent as the objective; minimizing every diagnostic number is not the objective.

This integration uses the existing client operation bridge. It does not install a new service into theorem.rs or add a visual model. It becomes available through that bridge when the client includes the implementation. If the operation schema lacks `design`, use the standalone CLI on a rendered route or report the missing integration.

`runMs: 0`, a failed build or connection, timeout, malformed measurements, and an unavailable collector must be reported as unavailable. They do not count as a successful visual check.
