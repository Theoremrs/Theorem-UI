# Thin live adapter protocol, version 1

This is a proposed acceptance adapter boundary, not an existing Theorem API. Implement it by calling the product's existing UI, owner and renderer boundaries. No replacement application, production expected-value helper, fixture-output echo or synthetic screenshot is admissible.

## Invocation and binding

The runner launches the evaluator-specified JSON argument vector directly, with no shell. One process receives one UTF-8 JSON request on standard input and writes one JSON receipt to standard output. Logs go to standard error. The adapter must finish within the selected timeout. It may internally use the repository's Playwright test harness, local stack or native test driver.

The request contains:

```json
{
  "protocol": "theorem.acceptance.adapter/1",
  "run_id": "fresh runner-generated UUID",
  "scenario_id": "CDF12-A01",
  "binding": {"candidates": [], "adapter": {}, "environment": {}},
  "manifest_sha256": "digest of canonical manifest JSON",
  "specifications": [{"id": "CDF12", "version": "1.2", "path": "...", "sha256": "..."}],
  "runner_sha256": "digest of checker source bytes",
  "seed": 215,
  "profile": {},
  "font_pins": null,
  "cases": [{"case_id": "case-01"}],
  "evidence_root": "/absolute/new/run/evidence/directory",
  "started_at": "UTC ISO timestamp"
}
```

The examples illustrate shape only. Actual requests contain the full candidate, fixed profile and generated cases. The adapter must establish that its connected builds/environment match `binding`; merely copying those fields without checking the connection is invalid collection. The runner cannot attest to an untrusted adapter's honesty, which is why results remain reported/diagnostic.

The response must echo protocol/run/scenario identity, the exact binding, and `request_sha256`. That digest is SHA256 of canonical JSON encoding of the entire request: recursively sorted keys, no insignificant spaces, UTF-8 with Unicode unescaped, no NaN/infinity. The Python implementation is `json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf-8')`. Implement other languages against a cross-language fixture before relying on their serializer.

Response `status` is `observed`, `blocked` or `not-run`. It is never `passed`. A blocked response includes a concrete missing capability/service/font/backend reason. A completed observed response supplies every requested case exactly once. Omission, duplication or zero cases cannot yield a pass.

```json
{
  "protocol": "theorem.acceptance.adapter/1",
  "run_id": "same UUID",
  "scenario_id": "CDF12-A01",
  "request_sha256": "...",
  "binding": {"candidates": [], "adapter": {}, "environment": {}},
  "status": "observed",
  "cases": [{
    "case_id": "case-01",
    "status": "observed",
    "evidence": [{
      "kind": "measurement",
      "path": "case-01/measurement.json",
      "sha256": "...",
      "origin": "live",
      "collector": "candidate's actual browser/native collector identity"
    }]
  }]
}
```

Each case also needs all evidence kinds listed in `manifest.json`. Additional raw evidence is allowed. `pass`, `passed`, `expected`, or `thresholds` in a case receipt are refused. The adapter receives authored profile inputs, but it must return measurements, not the answers calculated from those inputs.

## Evidence files

All paths are relative to that request's `evidence_root`, must remain within it, and must exist with the declared SHA256. Each file is limited to 32 MiB. The receipt is limited to 4 MiB. A hash provides integrity/reproducibility, not independent authority.

| Kind | Required content and collector boundary |
|---|---|
| `measurement` | Exactly one JSON file per case, with schema `theorem.acceptance.measurement/1`, the actual `run_id`, `case_id`, and `observation` object below. Fields are observed values. |
| `screenshot` | At most one primary, actual unmodified host/browser screenshot per case. Noninterlaced 8-bit RGB/RGBA PNG in sRGB, at most 16 megapixels, with resolved opaque backdrop. Do not use DOM reconstruction, `app.check` picture, generated image or preview thumbnail. A renderer that cannot supply this encoding reports blocked. |
| `owner-readback` | Nonempty raw native-owner read receipts before/after the exercised operation; include object, revision, relevant values and source-content digests. Read independently through the owner, not through the layout/camera store under test. |
| `event-trace` | Nonempty raw action/input/lifecycle/execution events with sequence/time, actual command/actor identity, observed dispatch/completion and revision/frame IDs. No replacement of native outcomes with a blanket success flag. |
| `font-run` | Actual platform shaping/font-run observations and collector/version, not the requested CSS stack. Browser CDP platform-font evidence or native shaped-run instrumentation is required for nominal Latin faces. |
| `font-asset` | Actual font file bytes whose SHA256 matches the separate evaluator font pin. A CSS family string cannot replace the asset/face binding. |

The adapter should keep raw native payloads intact in evidence and supply only small normalized measurement fields for the oracle. For example, native refusal code mapping may normalize to `stale_revision`, but the raw native code and reason must remain in the event/owner evidence. Identifying labels in these protocol examples are specimen aliases; preserve the actual canonical IDs in returned observations.

## Observation contracts

Every listed field is required unless stated otherwise. Rectangles are `[x, y, width, height]` in logical CSS pixels for the web host; native hosts explicitly normalize their logical coordinate basis. Empty bounds are invalid for an item required to be visible. Device pixel sample locations are integer `[x, y]` in the actual screenshot. Source digests are SHA256 of canonical source bytes; view-state JSON is not a substitute for canonical source.

### CDF12-A01 — `layout`

For each width/density request, mount the real selected components with `cdf12-fixture-v1`. Return `mode` (`columns` or `overlay`), `content_width`, `main_width`, `inspector_width`, `consumed_inline_gap`, `group_gap`, `section_gap`, and `scroll_width`, all from actual layout measurements. The content width excludes the container's padding/borders. `consumed_inline_gap` is zero when the inspector is an overlay. The independent checker derives expected widths and fallback from the authored profile. Real resize/stability and invalid-expression corpus remain residual gates.

### CDF12-A02 — `typography`

Render the exact requested sample in the requested `role` and `text_scale`. Return `text`, `font_size`, `font_weight`, `line_height`, `baseline_step`, `letter_spacing`, `line_bounds`, `ink_bounds`, and nonempty `font_runs`. Each font run records `family`, `postscript_name`, `version`, `asset_sha256`, `glyph_count`, and `collector` (`cdp-platform-fonts` or `native-shaped-runs`). Baseline and ink measurements must come from actual shaped/rendered text; CSS `line-height` alone does not establish either. All observed faces must match the separately pinned nominal specimen. Missing required assets produce blocked; fallback behavior is a different procedure.

### CDF12-A03 — `usable_region`

Exercise actual layout zoom, then reserve the requested safe-area insets and occupied composer geometry. Insets are `[top, right, bottom, left]`. Return `viewport_css`, `layout_zoom`, `zoom_mechanism` (`browser-layout-zoom` or `native-layout-scale`), `scroll_width`, `composer_bounds`, `essential_bounds` keyed by every requested essential ID, and `focused_control_after_keyboard`. The adapter must actually navigate to Send with keyboard input. Merely assigning focus in a fixture does not exercise the product. The output bounds must avoid the composer; input/send bounds must be inside it. Layout zoom is not page/pinch magnification or a transform.

### CDF12-A04 — `material`

Mount the real material implementation over the requested uniform black/white backdrop and a separate calibrated sharp black-to-white edge. Use the fixture's effective surface and body colors. Provide the actual screenshot, `capture_color_space: srgb`, `dpr`, `sample_points` (`pane`, `body-swatch`, `focus`), and `body_component_color_srgb` measured on the actual body component. The body swatch must use that same effective color at full coverage so antialiasing does not hide contrast; it is not a substitute for the real body consumer.

For glass, provide `edge_sample_points`: at least 32 increasing horizontal device-pixel locations spanning the calibrated edge under the real material. The checker samples the PNG itself and measures the 10–90% edge spread in CSS pixels. The authored fixture uses **straight-alpha arithmetic on encoded sRGB channels**; luminance/contrast separately linearizes sRGB. This convention is explicit in `profile.alpha_compositing` and is not silently generalized to other spaces. Do not supply expected pixels, contrast ratios, or a claimed blur pass. Full refraction/displacement, layer-order, optical character and human readability gates remain separate.

### CDF12-A05 — `profile_independence`

Apply comfortable → compact → original comfortable profile while preserving the requested independent text factor. Return three `states`, each containing `density`, `body_font_size`, `group_gap`, `object_id`, `domain_source_sha256`, `draft`, `selection_ids`, `attachments`, and `profile_revision`. The fixture draft is supplied in `profile.draft`. Restore the original pinned profile, not a newly invented equivalent revision. Owner-readback evidence establishes unchanged content; actual measured gap change is the successful control.

### CDF12-A06 — `role_coverage`

Mount real shell, chat, notebook, graph and review specimens. Return `surfaces` keyed by those names. Each records `mounted_bounds`; `roles` for body, primary-action, surface and focus-indicator (each with actual `bounds`, effective `profile_id`, and body `font_size`); `toggle_values: [before, afterKeyboard, afterAgent]`; `keyboard_command_id`; and `agent_command_id`. Choose an existing reversible view control initially false, change it using actual keyboard behavior, then change it back through the semantic agent action. The two paths must reach the same command owner. This is a five-specimen probe, not a full interface/portal census or a native-parity claim.

### SSX10-A01 — `coordinates`

Mount a real selectable object at the supplied world point. This numeric fixture explicitly uses **`right-handed-y-up`**, with camera looking at origin, up `+Y`, and the specified projection/viewport offset/DPR and scene units. It does not change SSX's product default basis: a Z-up product adapter must explicitly convert the fixture's point/camera into the product basis and normalize collected observations back, retaining that conversion in evidence. Return `coordinate_basis: right-handed-y-up`, `screen_css`, `screen_device`, actual `ndc_depth_gl` normalized to OpenGL `[-1,1]`, `roundtrip_world_meters`, unchanged `graph_placement`, `object_id`, `picked_object_id`, `rendered_frame_id`, `pick_frame_id`, `rendered_revision`, and `picked_revision`. All identity/revision fields are nonempty actual opaque string tokens (retain native raw representations in evidence). Projection loses depth; the roundtrip must use the captured depth, not an unspecified inverse. The runner independently calculates camera projection and checks unit/DPR conversions. A real analytic ray/plane hit, changed raster scale and resize sweep remain residuals.

### SSX10-A02 — `orbit_invariance`

Start with a real canonical object whose native `width` parameter is 10. Orbit the camera by the requested yaw/pitch increments, drag its graph placement by the requested delta, then execute the native width change through the existing owner. Return `before`, `orbited`, `dragged`, `edited`. Each records `object_id`, `source_sha256`, `domain_revision`, `object_transform`, `execution_ids`, `placement`, `camera_angles` (`[yaw,pitch]` degrees), and `width`. Actual orbit/drag must change their view state; neither may change canonical source or launch execution. The final permitted owner edit must change source/revision and read back the requested width. Grid parallax/occlusion and local presentation rotation need their additional evidence.

### SSX10-A03 — `view_isolation`

Open two canvases with distinct views/placements of one canonical object. Save a changed camera in A, leave B untouched, destroy A's mount, then reopen its saved view. Return `a_before`, `b_before`, `a_after`, `b_after`, `a_reopened`; each has `view_id`, `placement_id`, `canvas_id`, `object_id`, `source_sha256`, `camera_angles`, and the actual view selection/state fields being compared. Return distinct `mount_id_before` and `mount_id_after`. A and B share object identity; their camera/selection state is local to their view. Returned saved view state must match after remount. Do not include temporary mount identifiers inside persisted view-state records. A third flow view, reconnect and placement deletion are residual procedures.

### SSX10-A04 — `chat_transfer`

Capture a settled output seed, then advance its canonical source head independently before transferring that settled seed to a canvas. Preserve the authored unsent draft/attachments and current thread. Return `chat` (`view_id`, `thread_id`); `settled_seed` and `canvas` (same `object_id`, `revision`, `source_sha256`, `run_id`, `runtime_instance_id`; canvas has its own `view_id`); `newer_head.revision`; `draft_after`; `attachments_after`; `thread_id_after`; execution-ID lists before/after transfer; and an explicitly requested `continuation` with `input_ref` containing the seed's exact object/revision/source hash and a nonempty new actual `run_id`. Return `execution_ids_after_continuation` with that ID appearing exactly once in addition to the prior execution IDs. A placement does not rerun the seed. Multi-parent ancestry, space→flow return, actual terminal sessions and IME remain residual procedures.

### SSX10-A05 — `selection_fence`

Capture an exact selected CAD subentity and revision, remove that subentity through a separate canonical edit, then attempt a stale command. Return `selected_revision`, `current_revision`, `stale_attempt` (`expected_revision`, `outcome`, `reason_code`, `resolved_selector`), exact `before_stale_attempt`/`after_stale_attempt` owner readbacks, `current_attempt` (`outcome`, `expected_revision`), and `current_owner` after a valid current selection changes the width. Each owner readback includes actual `object_id`, `source_sha256`, `revision`, and `width`. The pre-current width must differ from the requested width; the permitted edit must keep the same object, change its native revision/source and read back the requested width. Thus a no-op cannot supply the positive control. The stale command must be rejected with normalized cause `stale_revision`, `selector_missing` or `selector_ambiguous`, and no inferred nearby `resolved_selector`. Preserve raw native codes in evidence.

Also move the placement without execution, then request one explicit run. Return `execution_ids_before_placement`, `execution_ids_after_placement`, and `execution_ids_after_explicit_run`. The first two are identical; the last contains exactly one new ID. Delayed camera-stale commands, lost acknowledgment, ambiguous recovery and real transaction guarantees need broader procedures.

### SSX10-A06 — `gpu_fallback`

Start on the actual qualified GPU backend, induce its supported device-loss path, exercise declared accessible fallback, then recover/unmount. `loss_injection` must be `webgl-lose-context`, `webgpu-device-destroy` or `native-device-loss-hook`, backed by actual trace. Return `before`, `lost`, `recovered`, each with `renderer`, `object_id`, `source_sha256`, `draft`, `execution_ids`, `readable_text_bounds` and `keyboard_selected_object`. Actually select the object using the fallback's keyboard path. A blank frame, thumbnail asserted as interactive 3D, or copied/restarted canonical object cannot pass.

Return actual `live_renderer_resources_baseline`, `live_renderer_resources_after_unmount`, and `unsettled_jobs_after_cancel`. Resource accounting must cover the renderer-owned allocations under test; do not substitute whole-process memory noise. Unsupported real loss injection is blocked. Initially missing GPU qualification, each native backend and a stale asynchronous completion after disposal remain explicit residual gates.

## Interpretation and extension

The manifest's residuals and the two specification matrices remain part of the acceptance denominator. The runner's status is a diagnostic result for measured probes only. Human experiential acceptance and release authorization remain unassessed. All new adapters, coordinate normalizations and refusal mappings need reviewer-owned source/fixture review; a new adapter cannot redefine the expected criteria through its response.

Additional seeds vary disclosed domains rather than adding secret requirements. Inputs and failures are preserved. There is no automatic shrinking, product mutation execution, native signing, evaluation deployment, evidence-owner import or official acceptance write in this package.
