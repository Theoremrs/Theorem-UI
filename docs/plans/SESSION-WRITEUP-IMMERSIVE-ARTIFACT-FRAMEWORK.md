# Session write-up — Immersive Artifact Framework 1.0

_Date: 2026-12-02 · Worktrees: `Theorem-UI` (main, not pushed), `Theorem` (main, not pushed)_

## The goal

Turn Theorem's artifacts from "a small app container in a chat reply" into an
immersive medium: when an agent makes an artifact, the subject owns the screen,
the person can reach into it and change what is being explained, and the
construction continues durably as people and agents extend it. The governing
spec is `THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0`; mid-session the user sharpened
the bar to three qualities that must hold **together**:

1. **Explanatory coherence** — before interacting, can I understand what matters?
2. **Meaningful agency** — after interacting, can I understand what my action changed?
3. **Durable continuation** — does it keep state, meaning, and history across turns?

The milestone: a compelling artifact on an **unfamiliar** subject, produced by a
**real agent through the ordinary authoring route**, with no framework changes
tailored to that example.

## What was built and verified

### Framework surface (Theorem-UI, `src/lib/blocks/sdk/`)
- **Construction + operations spine**: objects by durable identity, effect-categorized
  acts (presentation/construction/intervention/observation), `connect`/`disconnect`,
  prepared edits with preview/commit/undo-in-words.
- **Entry-independent lifecycle** (`participation.ts`): a world and its bindings
  reconcile to the scene's *shape* (identities + definitions + the three relationship
  graphs + structural state), so an object simulates/binds/projects identically
  whether it entered by program, person, agent, import, or revision. 13 tests hold
  all five entries to one result; a TDD probe bites. Also fixed persistence dropping
  relationships on save/reopen/fork.
- **Reusable interaction-feedback layer** (`feedback/`): `grabbable`, `connection`,
  `measure`, `compare`, `edit` — pure projections over the gesture/semantic/run/evidence
  seams, renderer-agnostic, effect-derived invitations, `x-*` extension seams. A
  measurement is JSON an agent can be handed *and* a claim for the view, with its
  assumption in the open. Public + served; evidence vocabulary is a dependency-light
  port (no React/UI deps pulled into App builds).
- **Adapters**: Rapier/Three/Phaser execution + renderers, engine libs confined
  host-side (test-held). Notebook control registry unified (one registry; agent and
  person reach the same control).
- **Scientific Python** (`science.ts` + `python-analysis`): real NumPy/SciPy/Matplotlib
  on the pinned env through `/api/compute/v1/calls`; numbers checked against declared
  values; binding = object+revision+run+inputs-digest; late results withheld; reopen
  by link without re-running. 22/22 real-Chrome checks.
- **Presentation host**: holder-derived presentation environment, one fill-sizing
  rule, non-modal focused workspace, floating liquid-glass composer, measured
  exclusions, Stage/Dock.

### Reference artifacts (worker-authored, immersive)
Gradient descent (loss landscape is the page), pendulum (grab/release/measure/compare,
accountable gate instrument), trust-rule (consequential-choice loop), scientific
Python (full-bleed figure + accountable numbers). 34 PNG receipts in
`docs/plans/evidence/immersive-1.0/`.

### Integration fixes (Theorem backend + UI client)
The session's most consequential finding: **the framework was not reaching the
authoring model.** Fixed and verified:
- **Capability drop**: the old backend rejected `clientSurface.capabilities` (422),
  and the UI's `send-recovery.ts` silently dropped it and retried legacy. The model
  authored against the *old* contract (inline Apps, "kit optional").
- **Apps scope gate**: `/api/apps/v1/*` re-tested literal `tenant:*` scopes; a person's
  `run:*` token was 403'd. Unified under the server's one `scope_allows` rule.
- **Principal binding**: a connector head (`connector:claude-ai`) is one id for all
  signers; the deployment-wide binding node let the first person own it for everyone,
  refusing later web turns (500). Now keyed per tenant/user/head.
- **Explanatory-intent contract**: "Give the person a way to investigate the claim the
  explanation makes" + five decisions before controls/layout, in the standing guidance
  every `write_app` turn and the capability records.
- Backend rebuilt (lean profile), durable save/reopen green, real-model turns work.

### The real-agent generalization test
`scripts/e2e/immersive-generalization.mjs`: a live `openrouter/minimax-m3` turn took
the user's Hopfield-network prompt through the ordinary `write_app` route and authored
an interactive artifact. The captured 172 KB model-facing body **verified** carries the
contract verbatim + capabilities + `@theorem/sdk`. The artifact has explanatory
coherence (energy landscape, classical/modern formulas, capacity) and meaningful agency
(click to drop state, Play/Step convergence, mode/temperature/noise).

## What is proven vs. what remains

| Claim | Status |
|---|---|
| Framework surface exists, composable, tested | **Proven** (hundreds of unit/integration tests) |
| Capabilities + contract reach the model | **Proven** (captured model body) |
| Durable save/reopen against real backend | **Proven** (release journey) |
| Real-model turns work (multi-user binding) | **Proven** (live) |
| Scientific Python on real compute route | **Proven** (22/22, accountable numbers) |
| Reference artifacts are immersive | **Proven** (worker-authored, screenshots) |
| Real agent produces explanation + agency | **Proven** (Hopfield artifact) |
| **Ordinary authoring produces full-bleed immersive composition** | **NOT proven** — the Hopfield artifact was a titled-explainer-with-panels, not the subject owning the screen |
| Immersive composition inherited by ordinary authoring | **NOT proven** |
| Signed-in shell embedding of scientific Python / App sandbox | **Gap** (real-shell lane) |
| Touch / screen-reader device receipts | **Gap** |

## The gap to the intended goal (honest)

**We are still far from the goal.** The framework *mechanics* are built and the
contract *reaches* the model, but ordinary agent authoring still defaults to
conventional layouts (a titled article with a control sidebar), not the immersive
"subject owns the screen" composition. The references prove the framework *can* do
it; ordinary authoring does not yet *inherit* it. The generalization test shows
explanation + agency emerging, but not the immersive composition that is the point.

In other words: we built a capable framework and fixed the pipe to the model, but
the model is not yet composing immersively by default. The intended experience —
an unfamiliar artifact that owns the screen and invites investigation — is not yet
what ordinary authoring produces.

## Code state

- **Theorem-UI**: `main`, ~206 commits since the presentation-contract base
  (`86b8e905`), **not pushed**. Key recent: `d8f8dad5` (entry-independence),
  `834384ea` (contract records), `e0df50b7` (feedback public), `3421d9af`
  (generalization test), `9a3ee481` (milestone log).
- **Theorem**: `main`, **not pushed**. `917d929db9` (contract guidance),
  `c58883c3ef` (Apps scope), `b90840a584` (per-user binding).
- Rebuilt backend binary: `~/.theorem/e2e/bin/rustyred-thg-server` (lean, 04:54);
  old preserved as `.nov17.bak`. Turnkey stack: `localhost:3108` (sign in `claude-e2e`).
- Records: `docs/plans/PLAN-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.md` (decision + action log),
  `docs/plans/immersive-artifact-framework/{SDK-CONTRACT,ADAPTER-CONTRACT,INTERACTION-FEEDBACK,SCIENTIFIC-PYTHON,AUTHORING-PATH,REAL-SHELL-STACK,ACCEPTANCE-LEDGER}.md`.

## Process learnings

- **Integration breaks hide behind scripted tests.** The capability drop and the
  stale-process (running old binary despite the file copy) both passed scripted
  journeys while real authoring got the old contract. Capture the *actual model-facing
  request* (`model-requests/{id}`), don't infer.
- **Over-crediting mechanics.** Counting workspace/simulation/controls without
  establishing coherence + agency together misled the progress assessment. The user's
  three-quality lens corrected it.
- **A known reference tends to get polished while generalization lags.** The pendulum
  became a regression fixture; the unfamiliar-subject test is the real bar.
- **One coherent rule beats per-example patches** (scope gate, binding key, scene shape).

## Recommended next steps

1. **Close the composition gap** — the highest-value work. Make the immersive
   composition the default the model inherits (host presentation + contract emphasis
   on the subject filling the room), then re-run the generalization test on fresh
   subjects to confirm ordinary authoring produces it without tailored changes.
2. **Verify durable continuation in the real signed-in shell** for agent-authored
   artifacts (close/reopen, another agent continues).
3. **Device receipts** (touch, screen-reader) and the App-sandbox embedding of
   scientific Python.
4. **Land decision** — nothing is pushed; the user should decide what lands and when.
