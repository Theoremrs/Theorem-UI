# The web's own image route is retired

`POST /api/media/v1/generate` of this web app (`src/routes/api/media/v1/generate.ts`,
with `src/server/image-generation.ts`) was retired on 2026-12-22, by Travis's
decision. It called `api.openai.com` directly with `OPENAI_API_KEY`, outside the
engine's graph path, and `THEOREM_IMAGE_GEN_MAX_CALLS` bounded it.

## What replaces it

An image leaves Theorem-UI only through the engine's graph path:

1. save the program (`programmable_graph_apply`, `save`);
2. read its quote (`request_approval`, then `agency_proposals`);
3. the person approves (`POST /api/environment/v1/program-approvals`);
4. start it (`POST /api/environment/v1/program-runs`) and read the bytes back
   from `/api/media/v1/assets/<asset id>`.

The path `/api/media/v1/generate` now belongs to the engine through the media
proxy (`src/routes/api/media/v1/$.ts`). The engine's own route answers `202` with
a `program_run` in state `awaiting_approval`; it makes nothing until a person
approves it.

## Evidence

`scripts/e2e/live-computation-live-gates.mjs`, phase 11, runs the graph path
against the lane's engine with a stand-in image provider on loopback, nothing
paid, and checks the retired route (GET `405`, POST `202` awaiting approval, no
provider request), that a browser session (a head) is refused `person_required`,
that the person's approval and start produce one image whose bytes match the
digest in its asset id, and that a spent approval buys no second image.

The earlier evidence in this directory, `LIVE-GATES-REPORT.md` included, records
the retired route's runs and is left as it was.
