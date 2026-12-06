# Scientific Python (TR-10 / AC-10) — the artifact, its target, and its receipt

WP-Python's delivery. It answers one question plainly: **does a Python artifact
in the workspace run real numerical code on a real interpreter and show what it
computed?** It does, and this file says exactly how far the proof reaches.

## What exists

| Piece | Where | What it is |
| --- | --- | --- |
| The analysis | `src/stories/fixtures/python-analysis.ts` (`ANALYSIS_SOURCE`) | NumPy's and SciPy's own decompositions (`numpy.linalg.eigvalsh`, `scipy.linalg.eigvalsh`), a SciPy `minimize` from the declared start, the multipliers each learning rate keeps, the error along the steep axis, and a Matplotlib figure saved through `theorem.save` |
| The binding and the gate | same file, over `src/lib/blocks/sdk/science.ts` | `analysisRequestOf` binds one object at its revision, under its run, inputs by digest; `analysisOf` shows a result only when it settled, `stillBinds` still holds, and the answer has the shape the experiment declares; `PythonArtifact` submits, settles, keeps every receipt (late or cancelled under its own run), reads figures by reference, reopens a link's result by job id |
| The stage | `src/stories/fixtures/python-analysis-scene.tsx` | The job's figure edge to edge, the numbers against their declared values, the binding and environment lines, and the controls; what it draws is re-read from the retained receipt after every change the model reports |
| The story | `src/stories/python-analysis-story.tsx`, `id: python-analysis` | The artifact workspace and the real glass composer, with the compute route and session bootstrap reaching Theorem itself (`StoryMeta.live`) |
| The end-to-end proof | `scripts/e2e/immersive-python.mjs` | Its own backend and dev server, real Chrome, 22 checks, receipts written to `docs/plans/evidence/immersive-1.0/` |
| The live leg in the suite | `src/stories/fixtures/python-analysis.test.ts` | Runs the same source on the pinned interpreter when this machine has one, against the declared numbers |

## The target it really runs on

Theorem's own scientific environment, read through the computation interface's
discovery (`GET /api/compute/v1`) — not probed with a shell:

```
python_home   ~/.theorem/python
environment   scientific   (theorem-compute's env::standard)
interpreter   ~/.theorem/python/envs/scientific/.venv/bin/python   (CPython 3.13.12)
lock_digest   sha256:1016677e06a19fec389b7bfc7d5d5a7f4fffb1354d484712ac77eb4e54ed3730
packages      numpy 2.5.5 · scipy 1.18.1 · matplotlib 3.11.2
```

It was already synced by `theorem-compute` (`theorem-env.json` + `uv.lock` in the
environment directory); nothing in this work provisions or patches Python, and
nothing shells out to an interpreter on the artifact's path.

## The receipt

`docs/plans/evidence/immersive-1.0/python-artifact.json` is written by the e2e
run itself. Its shape, from a passing run:

| Quantity | Declared | Computed (NumPy/SciPy) |
| --- | --- | --- |
| eigenvalues (NumPy, SciPy) | 1/8, 1 | 0.125, 1.0 |
| multipliers at η 0.35 | 0.65, 0.95625 | 0.65, 0.95625 |
| multipliers at η 1.6 | −0.6, 0.8 | −0.6, 0.8 |
| steep-error ratio | 0.65 | 0.65 |
| minimum | (0, 0) | (1.06e−22, −3.87e−22) |

The figure is the job's own output (`image/png`, ~46 kB, saved by the runner from
the Matplotlib figure) drawn as a blob at 1280×900 — the whole stage.

Screenshots: `python-artifact.png` (the result on the stage),
`python-artifact-reopened.png` (a second page opening the link, drawing the same
figure and numbers with no submit), `python-artifact-bound-elsewhere.png` (the
same stage after one step of the model: numbers and figure withheld, receipt
kept).

## How to run it

```sh
# the whole proof: starts a real rustyred-thg-server (3474) and this worktree's
# Vite (3473), drives Chrome, and stops both
node scripts/e2e/immersive-python.mjs

# E2E_SERVER_BIN=<a build with /api/compute/v1> picks another backend; without
# it ~/.theorem/e2e/bin/rustyred-thg-server then a pooled cargo slot's debug
# build are tried.

bun test src/stories/fixtures/python-analysis.test.ts   # 14 tests, incl. the live leg
bun run typecheck
```

## What is live-proven, and what is not

Live-proven (this machine, this worktree):

- A real `rustyred-thg-server` answered `submit`/`status`/`result`/`receipt` 200
  for the artifact's own request, ran it in the pinned `scientific` environment,
  and returned the declared numbers and a PNG output.
- The page displayed the figure full-bleed and every number agreed with the value
  declared for it (6/6 rows marked agreeing).
- A step of the model withheld the result (its binding no longer held) while the
  record stayed.
- A second page, opened with only the link, drew the same figure and numbers and
  submitted nothing.

Not proven here, named rather than implied:

- **Sign-in.** The e2e reaches the backend with a deployment token
  (`RUSTY_RED_API_TOKENS`) instead of a signed-in session; the route, the proxy
  and the CSRF handshake are the same ones a signed-in page uses, but no OAuth
  session was exercised. The real signed-in shell is AC-24's.
- **Another backend build.** The binary used is the machine's registry build, not
  one built from this fork's HEAD; the compute routes and `theorem-compute` are
  the same code in both, and the `/api/compute/v1` shape is checked by the run.
- **Cancellation through the UI.** `Science.cancel` and the retained-record rule
  are unit-proven (`science.test.ts`, `python-analysis.test.ts`); the story offers
  no Cancel control, so no browser receipt exists for it.
- **Long or provisioning runs.** The environment was already synced, so no run
  waited on `uv sync`; a first-use provision was not exercised.
- **The App sandbox.** The analysis runs from a story page, not from an App inside
  the artifact frame; a deployed App reaching `/api/compute/v1` is AC-24's.
