# Stage 2 X2 — registry projection (frozen contract, D-DE2-04)

Status: frozen by orchestrator from the X2 scout (bound Theorem@38e7f6244a /
UI@648cdcb9). Mechanism decided: **native typed route serving ONE effective
block registration; projection type at the registry owner; types generated,
roster data never baked.** See PLAN.md D-DE2-04/05 for the rejected alternatives.

## Why a route, not a baked artifact

- The only Rust→extern roster artifact today is a stale hand-pinned JSON
  (`theorem-surface-registry/fixtures/theoremweb-registry-v1.json`: 13 blocks / 9
  toolbox vs the roster's 14 / 10) with an inconsistent guard test. Baking data
  fails TR-B09 (a new registration would need rebuild+redeploy) and has no drift
  gate. The registry is otherwise reachable only over MCP — not a legal UI data
  plane under native-first.
- Precedent: the capability registry is served natively as an *effective*
  registration (`theorem_environment.rs:142` `GET /api/capabilities/v1`,
  `api/capability_registry_store.rs:392-402` source merged with persisted records,
  `origin` labelled). X2 mirrors that shape.

## X2a — registry-owner projection (THIS unit; disjoint from X1 and B1)

Scope: `Theorem:packaging/theorem-block-registry/src/derive.rs` + `src/lib.rs`
ONLY. Do not touch doc-store, the server, surface-contracts, the SDK, or the UI.

Add one wire-ready projection type assembled from the EXISTING per-spec consumers
(nothing hand-written per block type — adding a kind must still mean adding one
`BlockSpec`):

- `BlockToolDescriptor` (per kind) carrying: `kind`, `stable_id`, `class`
  (Authored | Projection{edit}), `surface`, `body`, `text_bearing`, `in_toolbox`,
  `toolbox{title,icon}`, `shortcut`, `renderer_binding`, `inline_tools[]`
  (each with `mark_key`/`title`/`shortcut`/`is_valued`/`expand`), `tunes[]`,
  `conversion[]` (to/export_field/import_field/keeps_marks), `data_schema{fields[]}`
  (name/class/value/required), `sanitize`, `paste`.
- `BlockRegistration` (the whole effective roster): `version`, `blocks:
  Vec<BlockToolDescriptor>` in roster order, plus the registry-level aggregates a
  consumer needs (toolbox listing, shortcut targets). Re-export beside `specs()` /
  `toolbox_entries()` in `lib.rs`.
- Derive EVERY field from the existing `derive.rs` consumers / registry aggregates
  (`RendererRegistration`, `SerializerBinding`, `PaletteEntry`, `DiffAllowlist`,
  `toolbox_listing`, `tune_list`, `conversion_targets`, `paste_patterns`,
  `data_schema`, `allows_mark`). Do not duplicate roster logic. `serde`
  Serialize/Deserialize (camelCase wire) — but **do NOT add ts-rs** to this
  dependency-light crate; X2b generates the binding elsewhere.
- Integrity: reuse `build()`'s existing refusals (tune naming an undeclared field,
  conversion to an unregistered kind). The projection must not weaken them.

Tests (failing-first): the descriptor for each roster kind carries exactly the
fields its `BlockSpec` declares; a projection round-trips through serde; adding a
synthetic extension `BlockSpec` flows into the registration with no per-type code
(proves composability / TR-B09 readiness); toolbox/shortcut aggregates match the
existing registry accessors. No assertion weakened.

## X2b — route + SDK + UI join (AFTER X1 lands; shared server/SDK footprint)

Promote `canonical_registry()` (doc-store `note_links.rs:384`) to ONE public
effective accessor; add `GET /api/documents/v2/blocks` (capability-registry
pattern: read admission → cached registry → JSON, `origin` labelled, shaped for
the B5 overlay); generate the ts-rs/SDK wire type; alpha bump + re-vendor
(`UI:package.json:143`); UI `BlockContribution` gains a canonical `kind` join key;
delete `text-style.ts`/`canonical-outline.ts` (X2 sunset). Reconcile/supersede the
stale `theorem-surface-registry` artifact + guard (stored-contract migration, not
a rename). Carried requirement: the unknown-kind Editor.js fallback must read
text without a spec (doc-session `blocks.rs:145`), owned by B2.

## B5 — dynamic registration overlay (TR-B09, after X2a/X2b)

Source roster + persisted extension records (mirror `capability_registry_store`),
so a real extension with a custom schema registers and inserts via UI + agent/SDK
without a rebuild. G2 cannot fully close without B5.

## Validation (pooled slot) + review seams

`cargo check --locked -p theorem-block-registry` + focused tests + affected suite;
doctests separately. REV: every field derived from one spec (no second registry),
serde wire shape stable, integrity refusals intact, dependency-light crate stays
light (no ts-rs), composability proven by the synthetic-extension test.
