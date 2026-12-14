#!/usr/bin/env python3
"""Synthetic tests of CHECKER sensitivity only. Never a product adapter.

Nothing here launches Theorem, connects to a renderer, mutates a candidate, or
supplies admissible live evidence. Positive synthetic receipts are unit-test
inputs; they cannot be passed to the product runner as live captures.
"""
import argparse
import copy
import json
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

import acceptance_runner as a

M = a.read_json(a.ROOT / "manifest.json")
P = M["profile"]
HASH = "a" * 64


def synthetic(oracle):
    case = a.cases_for(oracle, 215)[0]
    ctx = {"profile": P, "capture": None, "run_id": "checker-selftest-only"}
    owner = {"object_id": "synthetic-object", "source_sha256": HASH}
    if oracle == "layout":
        obs = {"mode": "overlay", "content_width": 360, "main_width": 360,
               "inspector_width": 160, "consumed_inline_gap": 0, "group_gap": 8,
               "section_gap": 16, "scroll_width": 360}
        mutate = lambda o: o.update(section_gap=13)
    elif oracle == "typography":
        pins = {"faces": {role: {**recipe, "postscript_name": "Synthetic-" + role,
                                 "version": "synthetic", "sha256": HASH} for role, recipe in P["fonts"].items()}}
        ctx["font_pins"] = pins
        face = pins["faces"][case["role"]]
        obs = {"text": case["sample"], "font_size": 16, "line_height": 24,
               "baseline_step": 24, "letter_spacing": 0, "font_weight": 400,
               "font_runs": [{"family": face["family"], "postscript_name": face["postscript_name"],
                              "version": face["version"], "asset_sha256": HASH, "glyph_count": 42,
                              "collector": "cdp-platform-fonts"}],
               "line_bounds": [0, 0, 400, 48], "ink_bounds": [0, 2, 300, 44]}
        mutate = lambda o: o["font_runs"][0].update(family="Wrong fallback")
    elif oracle == "usable_region":
        obs = {"viewport_css": [1280, 900], "layout_zoom": 1, "zoom_mechanism": "browser-layout-zoom",
               "scroll_width": 1280, "composer_bounds": [0, 768, 1280, 100],
               "essential_bounds": {"main-output": [20, 40, 600, 600], "composer-input": [20, 780, 900, 60],
                                    "send-control": [1100, 780, 48, 48], "view-options": [1200, 40, 48, 48]},
               "focused_control_after_keyboard": "send-control"}
        mutate = lambda o: o["essential_bounds"].update({"main-output": [20, 740, 600, 100]})
    elif oracle == "material":
        case = next(c for c in a.cases_for(oracle, 215) if c["theme"] == "light" and c["material"] == "glass" and c["backdrop"] == [0, 0, 0])
        def pixel(point):
            if point == [0, 0]:
                return [0.88] * 3
            if point[1] == 0:
                return [0.05] * 3
            fraction = min(1, max(0, (point[0] - 60) / 40))
            return [0.88 + 0.12 * fraction] * 3
        ctx["capture"] = {"pixel": pixel}
        obs = {"capture_color_space": "srgb", "sample_points": {"pane": [0, 0], "body-swatch": [1, 0], "focus": [2, 0]},
               "body_component_color_srgb": [0.05] * 3, "dpr": 1,
               "edge_sample_points": [[x, 2] for x in range(0, 161, 4)]}
        mutate = lambda o: o.update(body_component_color_srgb=[0.9] * 3)
    elif oracle == "profile_independence":
        obs = {"states": [{"object_id": "synthetic-object", "domain_source_sha256": HASH,
                           "density": d, "body_font_size": 20, "group_gap": P["densities"][d]["group_gap"],
                           "draft": P["draft"], "selection_ids": ["selection-a"], "attachments": ["attachment-a"],
                           "profile_revision": "comfortable-v1" if d == "comfortable" else "compact-v1"}
                          for d in case["densities"]]}
        mutate = lambda o: o["states"][1].update(body_font_size=17)
    elif oracle == "role_coverage":
        obs = {"surfaces": {surface: {"mounted_bounds": [0, 0, 500, 500],
                    "roles": {role: {"bounds": [0, 0, 20, 20], "profile_id": P["id"], "font_size": 16}
                              for role in case["roles"]}, "toggle_values": [False, True, False],
                    "keyboard_command_id": "synthetic.toggle", "agent_command_id": "synthetic.toggle"}
                            for surface in case["surfaces"]}}
        mutate = lambda o: o["surfaces"]["graph"].update(toggle_values=[False, False, False])
    elif oracle == "coordinates":
        css, depth = a.project(case)
        obs = {"screen_css": css, "screen_device": [x * case["dpr"] for x in css], "ndc_depth_gl": depth,
               "coordinate_basis": "right-handed-y-up",
               "roundtrip_world_meters": case["world_meters"], "graph_placement": case["graph_placement"],
               "picked_object_id": "object-a", "object_id": "object-a", "pick_frame_id": "frame-a",
               "rendered_frame_id": "frame-a", "picked_revision": "r1", "rendered_revision": "r1"}
        mutate = lambda o: o.update(screen_device=[o["screen_device"][0] * 2, o["screen_device"][1] * 2])
    elif oracle == "orbit_invariance":
        before = {**owner, "domain_revision": "r1", "object_transform": [1, 0, 0, 1],
                  "execution_ids": [], "placement": [0, 0], "camera_angles": [0, 0], "width": 10}
        orbited = {**before, "camera_angles": [35, 25]}
        dragged = {**orbited, "placement": [120, -70]}
        edited = {**dragged, "domain_revision": "r2", "source_sha256": "b" * 64, "width": 12}
        obs = {"before": before, "orbited": orbited, "dragged": dragged, "edited": edited}
        mutate = lambda o: o["orbited"].update(source_sha256="c" * 64)
    elif oracle == "view_isolation":
        va = {**owner, "view_id": "a", "placement_id": "pa", "canvas_id": "ca", "camera_angles": [0, 0], "selection": []}
        vb = {**owner, "view_id": "b", "placement_id": "pb", "canvas_id": "cb", "camera_angles": [5, 5], "selection": []}
        after = {**va, "camera_angles": [40, 20]}
        obs = {"a_before": va, "b_before": vb, "a_after": after, "b_after": copy.deepcopy(vb),
               "a_reopened": copy.deepcopy(after), "mount_id_before": "mount1", "mount_id_after": "mount2"}
        mutate = lambda o: o["b_after"].update(camera_angles=[40, 20])
    elif oracle == "chat_transfer":
        seed = {**owner, "revision": "r1", "run_id": "run1", "runtime_instance_id": "runtime1"}
        obs = {"chat": {"view_id": "chat-view", "thread_id": "thread1"}, "settled_seed": seed,
               "newer_head": {"revision": "r2"}, "canvas": {**seed, "view_id": "canvas-view"},
               "draft_after": P["draft"], "attachments_after": case["attachments"], "thread_id_after": "thread1",
               "execution_ids_before_transfer": ["run1"], "execution_ids_after_transfer": ["run1"],
               "execution_ids_after_continuation": ["run1", "run2"],
               "continuation": {"input_ref": {k: seed[k] for k in ("object_id", "revision", "source_sha256")}, "run_id": "run2"}}
        mutate = lambda o: o["canvas"].update(revision="r2")
    elif oracle == "selection_fence":
        obs = {"selected_revision": "r1", "current_revision": "r2", "stale_attempt": {"expected_revision": "r1",
               "outcome": "rejected", "reason_code": "stale_revision", "resolved_selector": None},
               "before_stale_attempt": {**owner, "width": 10, "revision": "r2"}, "after_stale_attempt": {**owner, "width": 10, "revision": "r2"},
               "current_attempt": {"outcome": "applied", "expected_revision": "r2"},
               "current_owner": {**owner, "width": 10.1, "revision": "r3", "source_sha256": "b" * 64},
               "execution_ids_before_placement": ["r0"], "execution_ids_after_placement": ["r0"],
               "execution_ids_after_explicit_run": ["r0", "r1"]}
        mutate = lambda o: o["stale_attempt"].update(resolved_selector="nearby-other-face")
    elif oracle == "gpu_fallback":
        before = {**owner, "renderer": "webgpu", "draft": P["draft"], "execution_ids": [],
                  "readable_text_bounds": [0, 0, 200, 50], "keyboard_selected_object": "synthetic-object"}
        obs = {"before": before, "lost": {**before, "renderer": "dom-object-list"},
               "recovered": {**before}, "loss_injection": "webgpu-device-destroy",
               "live_renderer_resources_baseline": 0, "live_renderer_resources_after_unmount": 0,
               "unsettled_jobs_after_cancel": []}
        mutate = lambda o: o.update(live_renderer_resources_after_unmount=1)
    else:
        raise AssertionError(oracle)
    return case, obs, ctx, mutate


class CheckerSensitivity(unittest.TestCase):
    """No assertion in this class establishes product conformance."""

    def test_every_oracle_accepts_known_synthetic_control_and_rejects_fault(self):
        for name, oracle in a.ORACLES.items():
            with self.subTest(oracle=name, synthetic_control=True):
                case, obs, ctx, mutate = synthetic(name)
                oracle(case, obs, ctx)
            with self.subTest(oracle=name, synthetic_fault=True):
                bad = copy.deepcopy(obs)
                mutate(bad)
                with self.assertRaises(a.Failure):
                    oracle(case, bad, ctx)

    def test_zero_coverage_never_passes(self):
        self.assertEqual(a.aggregate([]), "not-run")
        request = {"run_id": "synthetic", "binding": {"synthetic": True}, "cases": [{"case_id": "case-01"}]}
        receipt = {"protocol": a.PROTOCOL, "run_id": "synthetic", "binding": request["binding"],
                   "request_sha256": a.digest(a.encoded(request)), "scenario_id": "SSX10-A01", "status": "observed", "cases": []}
        with self.assertRaises(a.Failure):
            a.evaluate_receipt(request, receipt, {"id": "SSX10-A01"}, Path("/unused"), {})

    def test_stale_run_binding_cannot_pass(self):
        with self.assertRaises(a.Stale):
            a.evaluate_receipt({"run_id": "new"}, {"protocol": a.PROTOCOL, "run_id": "old"}, {}, Path("/unused"), {})

    def test_example_candidate_and_fonts_are_blocked(self):
        with self.assertRaises(a.Blocked):
            a.candidate_binding(a.read_json(a.ROOT / "candidate.example.json"))
        with self.assertRaises(a.Blocked):
            a.checked_font_pins(a.read_json(a.ROOT / "font-pins.example.json"), P)

    def test_synthetic_evidence_is_not_admissible(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            data = b"synthetic"
            (root / "value.txt").write_bytes(data)
            with self.assertRaises(a.Failure):
                a.safe_evidence(root, {"path": "value.txt", "sha256": a.digest(data), "origin": "synthetic", "collector": "unit-test"})

    def test_png_decoder_known_pixels(self):
        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
        data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 2, 1, 8, 2, 0, 0, 0))
        data += chunk(b"IDAT", zlib.compress(bytes([0, 255, 0, 0, 0, 255, 0]))) + chunk(b"IEND", b"")
        png = a.decode_png(data)
        self.assertEqual(png["pixel"]([0, 0]), [1, 0, 0])
        self.assertEqual(png["pixel"]([1, 0]), [0, 1, 0])

    def test_projection_analytic_center_and_contrast(self):
        case = a.cases_for("coordinates", 215)[0]
        case["world_meters"] = [0, 0, 0]
        xy, depth = a.project(case)
        self.assertAlmostEqual(xy[0], 448)
        self.assertAlmostEqual(xy[1], 332)
        self.assertTrue(-1 < depth < 1)
        self.assertAlmostEqual(a.contrast([0, 0, 0], [1, 1, 1]), 21)

    def test_current_selection_control_cannot_be_a_noop(self):
        case, obs, ctx, _ = synthetic("selection_fence")
        obs["before_stale_attempt"]["width"] = case["new_width"]
        obs["after_stale_attempt"]["width"] = case["new_width"]
        with self.assertRaises(a.Failure):
            a.selection_fence(case, obs, ctx)

    def test_domain_edit_cannot_replace_the_object(self):
        case, obs, ctx, _ = synthetic("orbit_invariance")
        obs["edited"]["object_id"] = "different-canonical-object"
        with self.assertRaises(a.Failure):
            a.orbit_invariance(case, obs, ctx)

    def test_orbit_and_drag_cannot_modify_each_others_state(self):
        case, obs, ctx, _ = synthetic("orbit_invariance")
        obs["orbited"]["placement"] = [1234, 5678]
        with self.assertRaises(a.Failure):
            a.orbit_invariance(case, obs, ctx)
        case, obs, ctx, _ = synthetic("orbit_invariance")
        obs["dragged"]["camera_angles"] = [0, 0]
        with self.assertRaises(a.Failure):
            a.orbit_invariance(case, obs, ctx)

    def test_continuation_needs_a_real_new_execution(self):
        case, obs, ctx, _ = synthetic("chat_transfer")
        obs["continuation"]["run_id"] = None
        with self.assertRaises(a.Failure):
            a.chat_transfer(case, obs, ctx)
        case, obs, ctx, _ = synthetic("chat_transfer")
        obs["execution_ids_after_continuation"] = ["run1"]
        with self.assertRaises(a.Failure):
            a.chat_transfer(case, obs, ctx)

    def test_equal_missing_pick_identities_cannot_pass(self):
        case, obs, ctx, _ = synthetic("coordinates")
        for field in ("object_id", "picked_object_id", "rendered_frame_id", "pick_frame_id", "rendered_revision", "picked_revision"):
            obs[field] = None
        with self.assertRaises(a.Failure):
            a.coordinates(case, obs, ctx)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=a.ROOT / "reports" / "checker-selftest.json")
    args = parser.parse_args()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(CheckerSensitivity)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    report = {"schema": "theorem.acceptance.checker-selftest/1", "kind": "synthetic-checker-tests-only",
              "checker_status": "passed" if result.wasSuccessful() else "failed", "test_methods": result.testsRun,
              "oracle_synthetic_positive_controls": 12, "oracle_synthetic_fault_controls": 12,
              "targeted_identity_control_regressions": 5,
              "product_mutations_executed": 0, "product_scenarios_executed": 0, "product_status": "not-run",
              "feature_acceptance": "human-not-assessed", "authority_grade": "reported/diagnostic",
              "runner_sha256": a.digest(Path(a.__file__).read_bytes()),
              "selftest_sha256": a.digest(Path(__file__).read_bytes()),
              "failures": len(result.failures), "errors": len(result.errors)}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    sys.exit(main())
