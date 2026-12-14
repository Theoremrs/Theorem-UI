#!/usr/bin/env python3
"""Independent receipt assertions, not an app or a product adapter.

All outputs from this portable runner are reported/diagnostic. See PROTOCOL.md.
No dependency beyond Python 3.10+ standard library is required.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import re
import struct
import subprocess
import sys
import uuid
import zlib
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROTOCOL = "theorem.acceptance.adapter/1"
HEX = re.compile(r"^[0-9a-f]{64}$")


class Failure(Exception):
    pass


class Blocked(Exception):
    pass


class Stale(Exception):
    pass


class NotRun(Exception):
    pass


def require(condition, message):
    if not condition:
        raise Failure(message)


def number(value):
    require(isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(value), "A measured number is missing or non-finite")
    return value


def near(actual, expected, tolerance, label):
    require(abs(number(actual) - expected) <= tolerance,
            f"{label}: measured {actual!r}; expected {expected:.9g} ± {tolerance:.9g}")


def vector(actual, expected, tolerance, label):
    require(isinstance(actual, list) and len(actual) == len(expected), f"{label}: wrong dimension")
    for i, (a, e) in enumerate(zip(actual, expected)):
        near(a, e, tolerance, f"{label}[{i}]")


def equal(actual, expected, label):
    require(actual == expected, f"{label}: observations disagree")


def changed(a, b, label):
    require(a != b, f"{label}: successful control produced no observable change")


def owner_identity(value, source_key="source_sha256"):
    require(isinstance(value.get("object_id"), str) and value["object_id"], "Canonical object identity is missing")
    require(isinstance(value.get(source_key), str) and HEX.fullmatch(value[source_key]), "Canonical source digest is missing")


def nonempty_id(value, label):
    require(isinstance(value, str) and bool(value.strip()), f"{label} must be a nonempty actual identity")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                      allow_nan=False).encode("utf-8")


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def rect(value):
    require(isinstance(value, list) and len(value) == 4, "Rectangle must be [x,y,width,height]")
    x, y, w, h = map(number, value)
    require(w > 0 and h > 0, "Required item has empty bounds")
    return x, y, w, h


def contains(outer, inner, tolerance=0.5):
    x, y, w, h = rect(outer)
    a, b, c, d = rect(inner)
    return a >= x - tolerance and b >= y - tolerance and a + c <= x + w + tolerance and b + d <= y + h + tolerance


def overlaps(a, b):
    x, y, w, h = rect(a)
    u, v, s, t = rect(b)
    return min(x + w, u + s) > max(x, u) + 0.5 and min(y + h, v + t) > max(y, v) + 0.5


def luminance(rgb):
    require(len(rgb) == 3 and all(0 <= number(c) <= 1 for c in rgb), "Invalid sRGB sample")
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return sum(c * w for c, w in zip(linear, (0.2126, 0.7152, 0.0722)))


def contrast(a, b):
    x, y = sorted((luminance(a), luminance(b)))
    return (y + 0.05) / (x + 0.05)


def decode_png(data):
    """Read actual 8-bit noninterlaced sRGB RGB/RGBA captures; no imaging package.

    A conversion/reconstruction is not a permissible capture. Unsupported PNG
    encodings block that observation rather than silently changing color data.
    """
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise Failure("Screenshot is not a PNG")
    cursor, chunks, header = 8, [], None
    while cursor < len(data):
        require(cursor + 12 <= len(data), "Truncated PNG")
        size = struct.unpack(">I", data[cursor:cursor + 4])[0]
        kind = data[cursor + 4:cursor + 8]
        payload = data[cursor + 8:cursor + 8 + size]
        require(cursor + size + 12 <= len(data), "Truncated PNG chunk")
        crc = struct.unpack(">I", data[cursor + size + 8:cursor + size + 12])[0]
        require(zlib.crc32(kind + payload) & 0xffffffff == crc, "PNG CRC mismatch")
        if kind == b"IHDR":
            header = struct.unpack(">IIBBBBB", payload)
        elif kind == b"IDAT":
            chunks.append(payload)
        elif kind == b"IEND":
            break
        cursor += size + 12
    require(header is not None, "PNG has no header")
    w, h, depth, color, compression, filtering, interlace = header
    require(0 < w * h <= 16000000, "Capture dimensions exceed the documented 16-megapixel budget")
    if depth != 8 or color not in (2, 6) or compression or filtering or interlace:
        raise Blocked("Capture must be 8-bit, noninterlaced RGB/RGBA PNG in sRGB")
    channels = 3 if color == 2 else 4
    stride = w * channels
    inflater = zlib.decompressobj()
    raw = inflater.decompress(b"".join(chunks), (stride + 1) * h + 1)
    require(len(raw) == (stride + 1) * h and inflater.eof, "PNG raster size mismatch")
    rows, previous = [], bytearray(stride)
    for y in range(h):
        start = y * (stride + 1)
        mode, current = raw[start], bytearray(raw[start + 1:start + 1 + stride])
        require(mode <= 4, "Unknown PNG filter")
        for x in range(stride):
            left = current[x - channels] if x >= channels else 0
            up = previous[x]
            upper_left = previous[x - channels] if x >= channels else 0
            if mode == 1:
                predictor = left
            elif mode == 2:
                predictor = up
            elif mode == 3:
                predictor = (left + up) // 2
            elif mode == 4:
                p = left + up - upper_left
                ds = [abs(p - left), abs(p - up), abs(p - upper_left)]
                predictor = (left, up, upper_left)[ds.index(min(ds))]
            else:
                predictor = 0
            current[x] = (current[x] + predictor) & 255
        rows.append(current)
        previous = current

    def pixel(point):
        require(isinstance(point, list) and len(point) == 2, "Sample point must be [device_x,device_y]")
        x, y = point
        require(isinstance(x, int) and isinstance(y, int) and 0 <= x < w and 0 <= y < h,
                "Sample outside screenshot")
        offset = x * channels
        if channels == 4:
            require(rows[y][offset + 3] == 255, "Actual capture must include the resolved opaque backdrop")
        return [v / 255 for v in rows[y][offset:offset + 3]]
    return {"width": w, "height": h, "pixel": pixel}


def cases_for(oracle, seed):
    rng = random.Random(seed)
    cases = []
    if oracle == "layout":
        widths = [360, 492, 496, 640, 1280, rng.randint(497, 1100)]
        cases = [{"width": w, "density": d} for w in widths for d in ("compact", "comfortable")]
    elif oracle == "typography":
        cases = [{"role": role, "text_scale": s, "sample": "Hamburgefontsiv 012345\nAgjyp Éléphant—λ"}
                 for role in ("body", "title", "code") for s in (1, 1.25, 2)]
    elif oracle == "usable_region":
        cases = [{"layout_zoom": z, "viewport_css": [1280 / z, 900 / z],
                  "safe_insets": [24, 0, 32, 0], "composer_height": 100,
                  "essential_ids": ["main-output", "composer-input", "send-control", "view-options"]}
                 for z in (1, 2, 4)]
    elif oracle == "material":
        cases = [{"theme": t, "material": m, "backdrop": [b, b, b], "edge_span_css_px": 160}
                 for t in ("light", "dark") for m in ("opaque", "glass") for b in (0, 1)]
    elif oracle == "coordinates":
        cases = [{"dpr": dpr, "projection": projection, "yaw_degrees": yaw,
                  "coordinate_basis": "right-handed-y-up",
                  "viewport_css": [48, 32, 800, 600], "world_meters": [0.2, -0.1, 0.1],
                  "scene_units_per_meter": 100, "graph_placement": [150, 80],
                  "camera_radius_scene": 1000, "camera_height_scene": 300,
                  "fov_y_degrees": 60, "ortho_height_scene": 1200, "near_scene": 1, "far_scene": 10000}
                 for dpr, projection, yaw in [(1, "perspective", 0), (1.5, "perspective", 30),
                                              (2, "perspective", 75), (1, "orthographic", 0),
                                              (2, "orthographic", 45), (1.5, "orthographic", rng.randint(-70, 70))]]
    elif oracle == "role_coverage":
        cases = [{"surfaces": ["shell", "chat", "notebook", "graph", "review"],
                  "roles": ["body", "primary-action", "surface", "focus-indicator"]}]
    elif oracle == "profile_independence":
        cases = [{"text_scale": 1.25, "densities": ["comfortable", "compact", "comfortable"]}]
    elif oracle == "orbit_invariance":
        cases = [{"orbit_degrees": [35, 25], "graph_delta": [120, -70], "domain_parameter": "width", "new_width": 12}]
    elif oracle == "view_isolation":
        cases = [{"canvas_count": 2, "view_count": 2, "orbit_degrees": [40, 20]}]
    elif oracle == "chat_transfer":
        cases = [{"advance_source_before_transfer": True, "attachments": ["fixture-attachment-a", "fixture-attachment-b"]}]
    elif oracle == "selection_fence":
        cases = [{"remove_selected_face": True, "new_width": 10.1,
                  "placement_delta": [80, -40], "explicit_execute_count": 1}]
    elif oracle == "gpu_fallback":
        cases = [{"inject": "actual-device-loss", "recover": True, "required_fallbacks": ["cpu-2d", "static-preview", "dom-object-list"]}]
    else:
        raise Failure(f"Unknown oracle {oracle}")
    return [{"case_id": f"case-{i + 1:02d}", **case} for i, case in enumerate(cases)]


def layout(case, observed, ctx):
    p = ctx["profile"]
    width = case["width"]
    gap = p["densities"][case["density"]]["track_gap"]
    inspector = min(p["inspector_max_css_px"], max(p["inspector_min_css_px"], width * p["inspector_fraction"]))
    mode = "columns" if width - inspector - gap >= p["main_min_css_px"] else "overlay"
    tol = p["geometry_tolerance_css_px"]
    equal(observed["mode"], mode, "Fallback arrangement")
    near(observed["content_width"], width, tol, "Allocated content-box width")
    near(observed["main_width"], width - inspector - gap if mode == "columns" else width, tol, "Main width")
    near(observed["inspector_width"], inspector, tol, "Inspector width")
    near(observed["consumed_inline_gap"], gap if mode == "columns" else 0, tol, "Gap counted exactly once")
    group = p["densities"][case["density"]]["group_gap"]
    near(observed["group_gap"], group, tol, "Group gap")
    near(observed["section_gap"], p["section_to_group_ratio"] * group, tol, "Section proportion")
    require(number(observed["scroll_width"]) <= width + tol, "Unexpected horizontal overflow")


def typography(case, observed, ctx):
    p, role = ctx["profile"], case["role"]
    pin = ctx["font_pins"]["faces"][role]
    recipe = p["fonts"][role]
    size = p["code_css_px"] if role == "code" else p["body_css_px"] * (p["type_ratio"] ** 2 if role == "title" else 1)
    size *= case["text_scale"]
    equal(observed["text"], case["sample"], "Measured specimen text")
    near(observed["font_size"], size, 0.05, "Font size")
    near(observed["line_height"], size * p["line_height_ratio"], 0.1, "Line height")
    near(observed["baseline_step"], size * p["line_height_ratio"], 0.25, "Rendered baseline progression")
    near(observed["letter_spacing"], size * recipe["tracking_em"], 0.05, "Tracking")
    equal(observed["font_weight"], recipe["weight"], "Weight")
    runs = observed["font_runs"]
    require(isinstance(runs, list) and runs, "Actual shaping/font-run evidence missing")
    require(sum(number(r["glyph_count"]) for r in runs) > 10, "Font collector did not inspect the specimen")
    for run in runs:
        equal(run["family"], pin["family"], "Actual font family")
        equal(run["postscript_name"], pin["postscript_name"], "Actual face")
        equal(run["version"], pin["version"], "Actual font version")
        equal(run["asset_sha256"], pin["sha256"], "Actual font asset")
        require(run["collector"] in ("cdp-platform-fonts", "native-shaped-runs"), "A CSS family string is not an actual font observation")
    require(contains(observed["line_bounds"], observed["ink_bounds"], 0.5), "Actual glyph ink is clipped")


def usable_region(case, observed, ctx):
    w, h = case["viewport_css"]
    top, right, bottom, left = case["safe_insets"]
    usable = [left, top, w - left - right, h - top - bottom]
    vector(observed["viewport_css"], [w, h], 0.5, "Reflow viewport")
    near(observed["layout_zoom"], case["layout_zoom"], 0.01, "Actual layout zoom")
    require(observed["zoom_mechanism"] in ("browser-layout-zoom", "native-layout-scale"), "Transform/page-scale magnification does not establish layout reflow")
    require(number(observed["scroll_width"]) <= w + 0.5, "Horizontal page overflow")
    elements = observed["essential_bounds"]
    equal(sorted(elements), sorted(case["essential_ids"]), "Essential item coverage")
    for name, bounds in elements.items():
        require(contains(usable, bounds), f"{name} is outside the safe usable region")
    composer = observed["composer_bounds"]
    require(contains(usable, composer), "Composer exceeds the safe region")
    near(composer[3], case["composer_height"], 0.5, "Composer occupied size")
    require(not overlaps(elements["main-output"], composer), "Composer occludes the required output")
    for name in ("composer-input", "send-control"):
        require(contains(composer, elements[name]), f"{name} is not reachable in the composer")
    equal(observed["focused_control_after_keyboard"], "send-control", "Keyboard successful control")


def material(case, observed, ctx):
    p = ctx["profile"]
    equal(p["alpha_compositing"], "encoded-srgb-straight-alpha", "Authored material fixture compositing convention")
    image = ctx["capture"]
    require(image is not None, "Material check requires an actual capture")
    require(observed["capture_color_space"] == "srgb", "Unqualified capture color space")
    points = observed["sample_points"]
    pane, body, focus = (image["pixel"](points[k]) for k in ("pane", "body-swatch", "focus"))
    theme = p["colors"][case["theme"]]
    alpha = p["glass_alpha"] if case["material"] == "glass" else 1
    wanted = [alpha * c + (1 - alpha) * b for c, b in zip(theme["surface"], case["backdrop"])]
    tolerance = p["color_tolerance_8bit"] / 255
    vector(pane, wanted, tolerance, "Captured composited surface")
    vector(body, theme["body"], tolerance, "Captured semantic foreground")
    vector(observed["body_component_color_srgb"], body, tolerance, "Real body component consumes sampled role")
    require(contrast(body, pane) >= p["contrast_body_min"], "Rendered body contrast is below fixture minimum")
    require(contrast(focus, pane) >= p["contrast_focus_min"], "Rendered focus indicator contrast is below fixture minimum")
    if case["material"] == "glass":
        edge = observed["edge_sample_points"]
        require(len(edge) >= 32, "Blur check needs at least 32 actual raster samples")
        dpr = number(observed["dpr"])
        require(dpr > 0, "Invalid device pixel ratio")
        xs = [point[0] for point in edge]
        require(all(b > a for a, b in zip(xs, xs[1:])), "Blur samples are not ordered along the edge")
        vector([point[1] for point in edge], [edge[0][1]] * len(edge), 0, "Horizontal edge sample line")
        low = sum(c * alpha for c in theme["surface"]) / 3
        fractions = [(sum(image["pixel"](point)) / 3 - low) / (1 - alpha) for point in edge]
        require(fractions[0] <= 0.1 and fractions[-1] >= 0.9, "Blur edge specimen does not span both backdrops")
        between = [x for x, f in zip(xs, fractions) if 0.1 < f < 0.9]
        require(len(between) >= 2, "Glass material has no observed edge spread")
        spread = (between[-1] - between[0]) / dpr
        lo, hi = p["material_edge_spread_css_px"]
        require(lo <= spread <= hi, f"Observed blur edge spread {spread} outside fixture [{lo}, {hi}] CSS px")


def profile_independence(case, observed, ctx):
    states = observed["states"]
    require(len(states) == 3, "Need initial, changed and restored profile observations")
    first = states[0]
    for state, density in zip(states, case["densities"]):
        owner_identity(state, "domain_source_sha256")
        equal(state["density"], density, "Requested density")
        near(state["body_font_size"], ctx["profile"]["body_css_px"] * case["text_scale"], 0.05, "Independent prose size")
        near(state["group_gap"], ctx["profile"]["densities"][density]["group_gap"], 0.5, "Density consumed by real layout")
        equal(state["draft"], ctx["profile"]["draft"], "Exact unsent draft")
        for field in ("object_id", "domain_source_sha256", "selection_ids", "attachments"):
            equal(state[field], first[field], f"Profile preserves {field}")
    changed(states[0]["group_gap"], states[1]["group_gap"], "Density change")
    equal(states[2]["profile_revision"], states[0]["profile_revision"], "Restore pins the original profile revision")


def role_coverage(case, observed, ctx):
    surfaces = observed["surfaces"]
    equal(sorted(surfaces), sorted(case["surfaces"]), "Real surface coverage")
    for name, surface in surfaces.items():
        rect(surface["mounted_bounds"])
        equal(sorted(surface["roles"]), sorted(case["roles"]), f"{name} semantic role coverage")
        for role in case["roles"]:
            rect(surface["roles"][role]["bounds"])
            equal(surface["roles"][role]["profile_id"], ctx["profile"]["id"], f"{name}/{role} effective profile")
        near(surface["roles"]["body"]["font_size"], ctx["profile"]["body_css_px"], 0.05, f"{name} consumes body role")
        equal(surface["toggle_values"], [False, True, False], f"{name} real keyboard and agent control")
        equal(surface["keyboard_command_id"], surface["agent_command_id"], f"{name} shared action owner")
        require(bool(surface["agent_command_id"]), f"{name} lacks a command identity")


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def normalized(a):
    size = math.sqrt(dot(a, a))
    require(size > 0, "Degenerate coordinate fixture")
    return [x / size for x in a]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def project(case):
    """Independent scalar camera math; no renderer matrix/helper is imported."""
    angle = math.radians(case["yaw_degrees"])
    radius = case["camera_radius_scene"]
    eye = [radius * math.sin(angle), case["camera_height_scene"], radius * math.cos(angle)]
    forward = normalized([-x for x in eye])
    right = normalized(cross(forward, [0, 1, 0]))
    up = cross(right, forward)
    point = [x * case["scene_units_per_meter"] for x in case["world_meters"]]
    delta = [x - e for x, e in zip(point, eye)]
    x, y, distance = dot(delta, right), dot(delta, up), dot(delta, forward)
    ox, oy, w, h = case["viewport_css"]
    n, f = case["near_scene"], case["far_scene"]
    if case["projection"] == "perspective":
        extent = distance * math.tan(math.radians(case["fov_y_degrees"]) / 2)
        nx, ny = x / (extent * w / h), y / extent
        nz = (f + n) / (f - n) - (2 * f * n) / ((f - n) * distance)
    else:
        extent = case["ortho_height_scene"] / 2
        nx, ny = x / (extent * w / h), y / extent
        nz = 2 * (distance - n) / (f - n) - 1
    return [ox + (nx + 1) * w / 2, oy + (1 - ny) * h / 2], nz


def coordinates(case, observed, ctx):
    equal(observed["coordinate_basis"], case["coordinate_basis"], "Explicit normalized coordinate basis")
    for name in ("object_id", "picked_object_id", "rendered_frame_id", "pick_frame_id", "rendered_revision", "picked_revision"):
        nonempty_id(observed[name], name)
    css, depth = project(case)
    tol = ctx["profile"]["coordinates"]["screen_tolerance_css_px"]
    vector(observed["screen_css"], css, tol, "World-to-CSS projection")
    vector(observed["screen_device"], [x * case["dpr"] for x in css], tol * case["dpr"], "CSS-to-device projection")
    near(observed["ndc_depth_gl"], depth, 0.000001, "Declared normalized depth convention")
    world_tol = max(ctx["profile"]["coordinates"]["scene_absolute_tolerance"] / case["scene_units_per_meter"],
                    ctx["profile"]["coordinates"]["world_relative_tolerance"] * math.sqrt(dot(case["world_meters"], case["world_meters"])))
    vector(observed["roundtrip_world_meters"], case["world_meters"], world_tol, "Projection/unprojection roundtrip")
    vector(observed["graph_placement"], case["graph_placement"], 0, "Graph and world coordinates stay distinct")
    equal(observed["picked_object_id"], observed["object_id"], "Picking maps to canonical object")
    equal(observed["pick_frame_id"], observed["rendered_frame_id"], "Picking uses the rendered frame")
    equal(observed["picked_revision"], observed["rendered_revision"], "Picking uses the rendered revision")


def orbit_invariance(case, observed, ctx):
    before, orbited, dragged, edited = (observed[k] for k in ("before", "orbited", "dragged", "edited"))
    for state in (before, orbited, dragged, edited):
        owner_identity(state)
    vector(orbited["camera_angles"], [before["camera_angles"][i] + case["orbit_degrees"][i] for i in range(2)], 0.5, "Actual 3D orbit control")
    equal(orbited["placement"], before["placement"], "Orbit preserves graph placement")
    equal(dragged["camera_angles"], orbited["camera_angles"], "Graph drag preserves camera")
    for state in (orbited, dragged):
        for key in ("object_id", "source_sha256", "domain_revision", "object_transform", "execution_ids"):
            equal(state[key], before[key], f"View operation preserves {key}")
    vector(dragged["placement"], [before["placement"][i] + case["graph_delta"][i] for i in range(2)], 0.5, "Graph drag successful control")
    changed(edited["domain_revision"], before["domain_revision"], "Explicit canonical domain edit")
    equal(edited["object_id"], before["object_id"], "Explicit edit retains the canonical object")
    changed(edited["source_sha256"], before["source_sha256"], "Explicit edit durable source")
    near(edited["width"], case["new_width"], 0.000001, "Native owner readback after permitted edit")


def view_isolation(case, observed, ctx):
    a, b, moved, reopened = (observed[k] for k in ("a_before", "b_before", "a_after", "a_reopened"))
    for state in (a, b, moved, reopened, observed["b_after"]):
        owner_identity(state)
    require(a["view_id"] != b["view_id"] and a["placement_id"] != b["placement_id"] and a["canvas_id"] != b["canvas_id"], "Two views/canvases collapsed to one identity")
    equal(a["object_id"], b["object_id"], "Shared canonical object")
    vector(moved["camera_angles"], [a["camera_angles"][i] + case["orbit_degrees"][i] for i in range(2)], 0.5, "View A orbit")
    equal(observed["b_after"], b, "View B camera/selection isolation")
    for key in ("view_id", "placement_id", "canvas_id", "object_id", "source_sha256"):
        equal(moved[key], a[key], f"A view edit preserves {key}")
    equal(reopened, moved, "Saved view readback after destruction/reopen")
    require(observed["mount_id_before"] != observed["mount_id_after"], "Persistence was not exercised across a real remount")


def chat_transfer(case, observed, ctx):
    start, seed, newer, canvas, continuation = (observed[k] for k in ("chat", "settled_seed", "newer_head", "canvas", "continuation"))
    owner_identity(seed)
    owner_identity(canvas)
    changed(newer["revision"], seed["revision"], "Concurrent source-head control")
    for key in ("object_id", "revision", "source_sha256", "run_id", "runtime_instance_id"):
        equal(canvas[key], seed[key], f"Transfer preserves exact settled {key}")
    require(canvas["view_id"] != start["view_id"], "Canvas needs its own view identity")
    equal(observed["draft_after"], ctx["profile"]["draft"], "Transfer preserves exact unsent draft")
    equal(observed["attachments_after"], case["attachments"], "Transfer preserves attachment identities")
    equal(observed["thread_id_after"], start["thread_id"], "Transfer preserves thread identity")
    equal(observed["execution_ids_after_transfer"], observed["execution_ids_before_transfer"], "Placement does not rerun the output")
    equal(continuation["input_ref"], {"object_id": seed["object_id"], "revision": seed["revision"], "source_sha256": seed["source_sha256"]}, "Continuation starts from the pinned seed")
    nonempty_id(continuation["run_id"], "Actual continuation run")
    require(continuation["run_id"] not in observed["execution_ids_before_transfer"], "Explicit continuation must run once with a new identity")
    before_ids = observed["execution_ids_after_transfer"]
    after_ids = observed["execution_ids_after_continuation"]
    equal(Counter(after_ids), Counter([*before_ids, continuation["run_id"]]), "Exactly one actual continuation execution")


def selection_fence(case, observed, ctx):
    stale, before, after = observed["stale_attempt"], observed["before_stale_attempt"], observed["after_stale_attempt"]
    current_owner = observed["current_owner"]
    for state in (before, after, current_owner):
        owner_identity(state)
    changed(observed["current_revision"], observed["selected_revision"], "Fixture must actually stale the selection")
    equal(stale["expected_revision"], observed["selected_revision"], "Attempt carries the exact captured revision")
    equal(stale["outcome"], "rejected", "Stale or removed exact selector is refused")
    require(stale["reason_code"] in ("stale_revision", "selector_missing", "selector_ambiguous"), "Stale refusal does not identify its cause")
    equal(stale["resolved_selector"], None, "No proximity-based retargeting")
    equal(before, after, "Stale action leaves owner state unchanged")
    equal(before["revision"], observed["current_revision"], "Independent current-owner revision")
    require(number(before["width"]) != case["new_width"], "Permitted edit fixture must start at a different width")
    equal(observed["current_attempt"]["outcome"], "applied", "Current exact selection successful control")
    equal(observed["current_attempt"]["expected_revision"], observed["current_revision"], "Permitted edit carries current exact revision")
    equal(current_owner["object_id"], before["object_id"], "Permitted edit reaches the same canonical owner")
    changed(current_owner["revision"], before["revision"], "Permitted edit advances the native revision")
    changed(current_owner["source_sha256"], before["source_sha256"], "Permitted edit changes canonical source")
    near(current_owner["width"], case["new_width"], 0.000001, "Permitted edit reaches native owner")
    equal(observed["execution_ids_after_placement"], observed["execution_ids_before_placement"], "Placement does not imply execution")
    before_ids, after_ids = observed["execution_ids_after_placement"], observed["execution_ids_after_explicit_run"]
    require(len(after_ids) == len(before_ids) + 1 and set(before_ids) < set(after_ids), "Explicit execute must create exactly one new execution")


def gpu_fallback(case, observed, ctx):
    before, lost, recovered = observed["before"], observed["lost"], observed["recovered"]
    equal(before["draft"], ctx["profile"]["draft"], "GPU fixture starts with the authored draft")
    for state in (before, lost, recovered):
        owner_identity(state)
    require(before["renderer"] in ("webgpu", "webgl2", "native-gpu"), "GPU-loss fixture did not begin on a real GPU renderer")
    require(observed["loss_injection"] in ("webgl-lose-context", "webgpu-device-destroy", "native-device-loss-hook"), "Actual runtime loss path was not exercised")
    require(lost["renderer"] in case["required_fallbacks"], "No declared usable fallback")
    for state in (lost, recovered):
        for key in ("object_id", "source_sha256", "draft", "execution_ids"):
            equal(state[key], before[key], f"Loss/recovery preserves {key}")
        rect(state["readable_text_bounds"])
        equal(state["keyboard_selected_object"], before["object_id"], "Fallback keyboard successful control")
    require(number(observed["live_renderer_resources_after_unmount"]) <= number(observed["live_renderer_resources_baseline"]), "Renderer resources leaked after unmount")
    equal(observed["unsettled_jobs_after_cancel"], [], "Cancellation leaves no unsettled renderer jobs")
    require(recovered["renderer"] in (before["renderer"], lost["renderer"]), "Recovery silently changed to an unqualified renderer")


ORACLES = {fn.__name__: fn for fn in (layout, typography, usable_region, material,
           profile_independence, role_coverage, coordinates, orbit_invariance,
           view_isolation, chat_transfer, selection_fence, gpu_fallback)}


def validate_manifest(manifest):
    equal(manifest.get("schema"), "theorem.acceptance.manifest/1", "Manifest schema")
    scenarios = manifest["scenarios"]
    require(len(scenarios) == 12, "This version's executable denominator is twelve scenarios")
    ids = [s["id"] for s in scenarios]
    require(len(set(ids)) == len(ids), "Duplicate scenario IDs")
    for scenario in scenarios:
        require(scenario["oracle"] in ORACLES, f"No executable oracle for {scenario['id']}")
        require(scenario["requirements"] and scenario["evidence"], "Empty traceability or evidence policy")
        require(all(re.fullmatch(r"(CDF12|SSX10)-R\d{2}", r) for r in scenario["requirements"]), "Malformed requirement ID")
        require("measurement" in scenario["evidence"], "Every assertion needs a measured observation")
        require(len(cases_for(scenario["oracle"], 215)) > 0, "Zero-case oracle")
    require(manifest["authority_grade"] == "reported/diagnostic", "Portable runner cannot claim official or independent custody")


def specification_bindings(manifest, manifest_path):
    bindings, sources = [], {}
    for entry in manifest["specifications"]:
        path = (manifest_path.resolve().parent / entry["path"]).resolve()
        require(path.is_file(), f"Specification missing: {entry['path']}")
        data = path.read_bytes()
        sources[entry["id"]] = data.decode("utf-8")
        bindings.append({"id": entry["id"], "version": entry["version"],
                         "path": entry["path"], "sha256": digest(data)})
    for scenario in manifest["scenarios"]:
        source = sources[scenario["id"].split("-")[0]]
        for identifier in [scenario["id"], *scenario["requirements"]]:
            require(identifier in source, f"Mapped identifier absent from specification: {identifier}")
    return bindings


def candidate_binding(candidate):
    if not candidate or candidate.get("status") == "not-configured":
        raise Blocked("Exact candidate/build, adapter and environment have not been configured")
    equal(candidate.get("schema"), "theorem.acceptance.candidate/1", "Candidate schema")
    repos = candidate["candidates"]
    require(isinstance(repos, list) and repos, "Candidate set cannot be empty")
    names = [item["repository"] for item in repos]
    require(len(names) == len(set(names)), "Duplicate candidate repository binding")
    for item in repos:
        require(isinstance(item.get("commit"), str) and re.fullmatch(r"[0-9a-f]{40}", item["commit"]), "Candidate commit must be exact")
        require(isinstance(item.get("build_id"), str) and item["build_id"], "Candidate build ID required")
    adapter = candidate["adapter"]
    require(all(isinstance(adapter.get(k), str) and adapter[k] for k in ("id", "revision", "sha256")), "Exact adapter identity is required")
    require(HEX.fullmatch(adapter["sha256"]), "Adapter SHA256 is required")
    env = candidate["environment"]
    require(all(isinstance(env.get(k), str) and env[k] for k in ("id", "platform", "host_version", "renderer")), "Actual environment identity is required")
    return {"candidates": repos, "adapter": adapter, "environment": env}


def checked_font_pins(pins, profile):
    if not pins or pins.get("status") == "not-configured":
        raise Blocked("Nominal typography requires separately evaluator-pinned face/version/font hashes")
    equal(pins.get("schema"), "theorem.acceptance.font-pins/1", "Font manifest schema")
    for role, recipe in profile["fonts"].items():
        pin = pins["faces"][role]
        require(pin["family"] == recipe["family"] and pin["weight"] == recipe["weight"], "Font pin changes the authored specimen recipe")
        require(isinstance(pin.get("sha256"), str) and HEX.fullmatch(pin["sha256"]), "Exact font asset SHA256 required")
        require(all(isinstance(pin.get(k), str) and pin[k] for k in ("postscript_name", "version")), "Actual face/version pin required")
    return pins


def safe_evidence(root, reference):
    relative = reference.get("path")
    require(isinstance(relative, str) and relative, "Evidence path missing")
    path = (root / relative).resolve()
    require(path.is_relative_to(root.resolve()), "Evidence path escapes its run directory")
    require(path.is_file(), f"Evidence file missing: {relative}")
    require(path.stat().st_size <= 33554432, "Evidence exceeds 32 MiB per-file budget")
    data = path.read_bytes()
    require(data, "Empty evidence does not establish an observation")
    require(reference.get("sha256") == digest(data), f"Evidence digest mismatch: {relative}")
    require(reference.get("origin") == "live", "Synthetic/reconstructed evidence cannot pass a product scenario")
    require(isinstance(reference.get("collector"), str) and reference["collector"], "Evidence collector identity missing")
    return data


def case_observation(case, returned, scenario, root, context):
    equal(returned.get("case_id"), case["case_id"], "Case identity")
    status = returned.get("status")
    if status == "not-run":
        raise NotRun(returned.get("reason") or "Adapter did not run this case")
    if status == "blocked":
        raise Blocked(returned.get("reason") or "Adapter supplied no observation")
    equal(status, "observed", "Adapter must supply observations, never its own pass/fail assessment")
    require("passed" not in returned and "pass" not in returned and "expected" not in returned
            and "thresholds" not in returned, "Adapter assessments/expected values are not admissible")
    references = returned["evidence"]
    require(isinstance(references, list) and references, "No raw evidence supplied")
    kinds = [r["kind"] for r in references]
    require(set(scenario["evidence"]) <= set(kinds), f"Missing required evidence kinds: {set(scenario['evidence']) - set(kinds)}")
    require(kinds.count("measurement") == 1 and kinds.count("screenshot") <= 1, "One measurement and at most one primary screenshot per case")
    data_by_kind = {}
    for ref in references:
        data = safe_evidence(root, ref)
        data_by_kind.setdefault(ref["kind"], []).append(data)
    measurement = json.loads(data_by_kind["measurement"][0])
    equal(measurement.get("schema"), "theorem.acceptance.measurement/1", "Measurement schema")
    equal(measurement.get("case_id"), case["case_id"], "Measurement case identity")
    equal(measurement.get("run_id"), context["run_id"], "Raw measurement run binding")
    for kind in ("owner-readback", "event-trace", "font-run"):
        if kind in data_by_kind:
            records = json.loads(data_by_kind[kind][0])
            require(isinstance(records, (dict, list)) and len(records) > 0, f"Empty {kind} evidence")
    capture = decode_png(data_by_kind["screenshot"][0]) if "screenshot" in data_by_kind else None
    if scenario["oracle"] == "typography":
        pin = context["font_pins"]["faces"][case["role"]]
        require(any(digest(data) == pin["sha256"] for data in data_by_kind["font-asset"]), "Observed font asset bytes do not match evaluator pin")
    observation = measurement["observation"]
    require(isinstance(observation, dict) and observation, "Empty measurement observation")
    ctx = {**context, "capture": capture}
    ORACLES[scenario["oracle"]](case, observation, ctx)
    return {"case_id": case["case_id"], "status": "passed", "evidence": references}


def evaluate_receipt(request, receipt, scenario, root, context):
    equal(receipt.get("protocol"), PROTOCOL, "Adapter protocol")
    if receipt.get("run_id") != request["run_id"] or receipt.get("request_sha256") != digest(encoded(request)):
        raise Stale("Receipt does not bind to this exact run/request")
    if receipt.get("binding") != request["binding"]:
        raise Stale("Candidate/build/adapter/environment binding differs from the requested run")
    equal(receipt.get("scenario_id"), scenario["id"], "Scenario identity")
    if receipt.get("status") == "not-run":
        raise NotRun(receipt.get("reason") or "Adapter did not run this scenario")
    if receipt.get("status") == "blocked":
        raise Blocked(receipt.get("reason") or "Adapter did not exercise the boundary")
    equal(receipt.get("status"), "observed", "Adapter response must be observed, blocked or not-run")
    returned = receipt.get("cases", [])
    require(isinstance(returned, list) and returned, "Zero observed cases cannot pass")
    expected_ids = [c["case_id"] for c in request["cases"]]
    ids = [c.get("case_id") for c in returned]
    require(len(ids) == len(set(ids)) and set(ids) == set(expected_ids), "Missing, extra or duplicate cases; coverage cannot be silently reduced")
    by_id = {c["case_id"]: c for c in returned}
    results = []
    for case in request["cases"]:
        try:
            results.append(case_observation(case, by_id[case["case_id"]], scenario, root, context))
        except NotRun as error:
            results.append({"case_id": case["case_id"], "status": "not-run", "reason": str(error)})
        except Blocked as error:
            results.append({"case_id": case["case_id"], "status": "blocked", "reason": str(error)})
        except (Failure, KeyError, TypeError, ValueError, OSError, zlib.error) as error:
            results.append({"case_id": case["case_id"], "status": "failed", "reason": str(error)})
    return results


def aggregate(cases):
    states = [c["status"] for c in cases]
    if "failed" in states:
        return "failed"
    if "stale" in states:
        return "stale"
    if "blocked" in states:
        return "blocked"
    return "passed" if states and all(s == "passed" for s in states) else "not-run"


def run_scenario(scenario, args, manifest, binding, adapter_argv, pins, run_root, specs):
    item = {"id": scenario["id"], "name": scenario["name"], "requirements": scenario["requirements"],
            "status": "not-run", "probe_status": "not-run", "criterion_status": "not-run",
            "assertion_scope": scenario["assertion_scope"], "residual_subgates": scenario["residual_subgates"], "cases": []}
    try:
        if not adapter_argv:
            raise Blocked("No live adapter is connected; the product scenario was not run")
        if binding is None:
            raise Blocked("Exact candidate/build/adapter/environment binding is not configured")
        if scenario["oracle"] == "typography":
            checked_font_pins(pins, manifest["profile"])
        directory = run_root / scenario["id"]
        directory.mkdir(parents=True, exist_ok=False)
        run_id = str(uuid.uuid4())
        request = {"protocol": PROTOCOL, "run_id": run_id, "scenario_id": scenario["id"],
                   "binding": binding, "manifest_sha256": digest(encoded(manifest)),
                   "specifications": specs,
                   "runner_sha256": digest(Path(__file__).read_bytes()), "seed": args.seed,
                   "profile": manifest["profile"], "font_pins": pins if scenario["oracle"] == "typography" else None,
                   "cases": cases_for(scenario["oracle"], args.seed), "evidence_root": str(directory),
                   "started_at": datetime.now(timezone.utc).isoformat()}
        (directory / "request.json").write_bytes(encoded(request))
        # No shell, no import of production code, and no implicit package installation.
        process = subprocess.run(adapter_argv, input=encoded(request), stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE, timeout=args.timeout, check=False)
        if process.returncode != 0:
            raise Blocked(f"Adapter infrastructure returned exit {process.returncode}; no product conclusion")
        require(len(process.stdout) <= 4194304, "Adapter receipt exceeds 4 MiB")
        receipt = json.loads(process.stdout)
        (directory / "receipt.json").write_bytes(encoded(receipt))
        context = {"profile": manifest["profile"], "font_pins": pins, "run_id": run_id}
        item["cases"] = evaluate_receipt(request, receipt, scenario, directory, context)
        item["status"] = aggregate(item["cases"])
        item["request_sha256"] = digest(encoded(request))
        item["receipt_sha256"] = digest(encoded(receipt))
        item["evidence_directory"] = str(directory)
    except Stale as error:
        item.update(status="stale", reason=str(error))
    except NotRun as error:
        item.update(status="not-run", reason=str(error))
    except (Blocked, subprocess.TimeoutExpired, FileNotFoundError) as error:
        item.update(status="blocked", reason=str(error))
    except (Failure, KeyError, TypeError, ValueError, OSError) as error:
        item.update(status="failed", reason=str(error))
    item["probe_status"] = item["status"]
    return item


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=ROOT / "manifest.json")
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--font-pins", type=Path)
    parser.add_argument("--adapter-argv", type=Path, help="JSON array of argv for an existing real adapter; never a shell command")
    parser.add_argument("--only", action="append", default=[], help="Scenario ID; repeated selections remain explicitly partial coverage")
    parser.add_argument("--seed", type=int, default=215)
    parser.add_argument("--criteria-sha256", help="Optional evaluator-pinned reproducibility fence; this is not access control")
    parser.add_argument("--timeout", type=int, default=60, help="Per-scenario infrastructure timeout, maximum 300 seconds")
    parser.add_argument("--output", type=Path, default=ROOT / "reports" / "product-report.json")
    parser.add_argument("--validate", action="store_true", help="Validate authored manifest/checker wiring; does not run the product")
    args = parser.parse_args(argv)
    report = {"schema": "theorem.acceptance.report/1", "created_at": datetime.now(timezone.utc).isoformat(),
              "authority_grade": "reported/diagnostic", "feature_acceptance": "human-not-assessed",
              "release_authorization": "not-assessed", "scope": "selected-executable-probes",
              "probe_status": "not-run", "full_criteria_status": "not-run", "seed": args.seed, "scenarios": []}
    code = 2
    try:
        manifest = read_json(args.manifest)
        validate_manifest(manifest)
        specs = specification_bindings(manifest, args.manifest)
        criteria_sha = digest(encoded({"manifest_sha256": digest(encoded(manifest)), "specifications": specs}))
        report.update(specifications=specs, criteria_sha256=criteria_sha)
        if args.criteria_sha256 and args.criteria_sha256 != criteria_sha:
            raise Stale("Authored specification/manifest criteria differ from the evaluator's reproducibility pin")
        require(1 <= args.timeout <= 300, "Timeout must be between 1 and 300 seconds")
        report.update(manifest_sha256=digest(encoded(manifest)), runner_sha256=digest(Path(__file__).read_bytes()),
                      human_gates=manifest["human_gates"], residual_procedures=manifest["residual_procedures"])
        ids = {s["id"] for s in manifest["scenarios"]}
        require(set(args.only) <= ids, "Unknown selected scenario ID")
        selected = [s for s in manifest["scenarios"] if not args.only or s["id"] in args.only]
        require(selected, "Empty selected coverage cannot pass")
        report["coverage"] = {"authored_executable_scenarios": len(ids), "selected_scenarios": len(selected),
                              "unselected_scenarios": sorted(ids - {s["id"] for s in selected}),
                              "residual_procedure_count": sum(len(x["ids"]) for x in manifest["residual_procedures"].values()),
                              "percentage": None, "note": "Scenario counts are not requirement-conformance or feature-acceptance percentages."}
        if args.validate:
            report.update(authoring_status="authored", checker_validation="passed", probe_status="not-run")
            code = 0
        else:
            candidate = read_json(args.candidate) if args.candidate else None
            try:
                binding = candidate_binding(candidate)
            except Blocked:
                binding = None
            report["binding"] = binding
            pins = read_json(args.font_pins) if args.font_pins else None
            adapter_argv = read_json(args.adapter_argv) if args.adapter_argv else None
            if adapter_argv is not None:
                require(isinstance(adapter_argv, list) and adapter_argv and all(isinstance(x, str) and x for x in adapter_argv), "Adapter argv must be a nonempty JSON string array")
            args.output.parent.mkdir(parents=True, exist_ok=True)
            run_root = args.output.parent / ("evidence-" + str(uuid.uuid4()))
            for scenario in selected:
                report["scenarios"].append(run_scenario(scenario, args, manifest, binding, adapter_argv, pins, run_root, specs))
            report["probe_status"] = aggregate(report["scenarios"])
            report["scenario_counts"] = dict(Counter(s["status"] for s in report["scenarios"]))
            report["observed_case_count"] = sum(len(s["cases"]) for s in report["scenarios"])
            report["passed_case_count"] = sum(c["status"] == "passed" for s in report["scenarios"] for c in s["cases"])
            if report["probe_status"] == "passed":
                require(report["observed_case_count"] > 0, "Zero observations cannot yield PASS")
                code = 0
            elif report["probe_status"] == "failed":
                code = 1
            else:
                code = 2
    except Stale as error:
        report.update(probe_status="stale", error=str(error))
        code = 2
    except (Failure, KeyError, TypeError, ValueError, OSError) as error:
        report.update(checker_validation="failed", error=str(error))
        code = 1
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"report": str(args.output), "probe_status": report["probe_status"], "full_criteria_status": report["full_criteria_status"],
                      "authority_grade": report["authority_grade"], "exit_code": code}))
    return code


if __name__ == "__main__":
    sys.exit(main())
