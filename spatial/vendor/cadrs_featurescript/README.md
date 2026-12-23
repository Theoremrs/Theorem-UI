# cadrs_featurescript (vendored)

`crates/cadrs_featurescript` from [netrondev/cadrs](https://github.com/netrondev/cadrs) at
`ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`, MIT OR Apache-2.0 (Copyright (c) 2026 Rouan van der
Ende; `LICENSE-MIT`, `LICENSE-APACHE`, and `spatial/LICENSE-cadrs.md`). `spatial/Cargo.toml`
patches it in for the git crate of the same name. `Cargo.toml` is written out here (the upstream
one inherits from cadrs's workspace); `tests/operations.rs` is upstream's, unchanged.

## What changed, and why

Upstream's FeatureScript context never names faces: it holds a concrete `DefaultKernel` and keeps
each operation's `History` only for an extrude's caps, so a face is known only by its index in its
body, which any change to the script or its parameters can reorder. Theorem stores references to
faces picked on a part, so every body the context keeps now carries cadrs's own persistent names
(`cadrs_kernel::naming::BodyNames`), given the way cadrs's Part Studio rebuild gives them. Only
`src/context.rs` changed:

- Each slot keeps its body's `BodyNames`. Every operation that makes or changes a body names it
  with `naming::name_body`, from that operation's history and its input bodies' names. The
  operation's `OpId` comes from the FeatureScript id (`makeId` path) by `op_id` (two FNV-1a hashes
  of the path), so the same script names the same faces on every run.
- Sketch curves get a `source` from their sketch's id and their own (`"outer"`, `"c3"`), and a
  region one from its sketch and the curves round its outer loop, so an extrude's sides and caps
  are named after the sketch, not their place in it.
- Primitives, extrude, sweep, loft and polyline name their result; revolve names it and carries
  the names through `simplify` (merged faces become aliases); transform keeps every name;
  fillet, chamfer, shell and draft name the changed body from the body's names before; boolean
  names the kernel's result from its inputs (target and tools, a complement's joined tools first)
  and then each solid `split_solids` cuts it into; pattern names a copy's faces as cadrs's
  patterns do (`FaceOrigin::Instance` under the pattern's id, instance 1, 2, ...), its edges and
  vertices from those.
- A result with several bodies has one history for all of them, whose face ids are not each
  body's: such bodies get cadrs's positional names (`FaceOrigin::Unnamed`). So does a body the
  kernel cannot name from its history.
- `Context::names_of(body)` reads a body's names; `Context::describe(name)` says a name in words
  after its feature ("plate / end cap", "extrude1 / side of outer",
  "round / blend of end cap and side 2", "copies / instance 1 of block / end cap").

## Tests

`cargo test --manifest-path vendor/cadrs_featurescript/Cargo.toml` (from `spatial/`) runs
upstream's operation tests and doctest against this copy; the naming itself is tested in
`spatial/src/featurescript.rs`.
