import runpy
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

probe = runpy.run_path(str(Path(__file__).with_name("measure.py")))


class Measurement(unittest.TestCase):
    def test_tree_is_location_independent_and_content_sensitive(self):
        with TemporaryDirectory() as a, TemporaryDirectory() as b:
            left, right = Path(a), Path(b)
            for root in (left, right):
                (root / "bytes").write_bytes(b"wasm")
                (root / "alias").symlink_to(root / "bytes")
            self.assertEqual(probe["tree_digest"](left), probe["tree_digest"](right))
            (right / "bytes").write_bytes(b"changed")
            self.assertNotEqual(probe["tree_digest"](left), probe["tree_digest"](right))

    def test_missing_executable_fails(self):
        with TemporaryDirectory() as root:
            with self.assertRaisesRegex(ValueError, "missing executable"):
                probe["tool"](Path(root) / "absent", "--version")

    def test_same_version_different_executable(self):
        observe = probe["tool"]
        with TemporaryDirectory() as root, patch.dict(
            observe.__globals__, command=lambda *_: ("version 18", ""), libraries=lambda _: []
        ):
            binary = Path(root) / "clang"
            binary.write_bytes(b"first")
            binary.chmod(0o755)
            before = observe(binary, "--version")
            binary.write_bytes(b"second")
            after = observe(binary, "--version")
            self.assertEqual(before["version"], after["version"])
            self.assertNotEqual(before["sha256"], after["sha256"])

    def test_measurement_reachability(self):
        measure = probe["measure"]
        with TemporaryDirectory() as directory:
            root = Path(directory)
            lock = root / "cargo/registry/src/source/wasm-bindgen-cli-0.2.128/Cargo.lock"
            lock.parent.mkdir(parents=True)
            lock.write_text("locked")
            declarations = root / "vendor/cad/units.json"
            declarations.parent.mkdir(parents=True)
            declarations.write_text('{"units":{"studio":{"gzipLevel":9}}}')
            calls = []

            def tool(path, *args):
                calls.append(path.name)
                return {"version": ["wasm-bindgen 0.2.128"], "sha256": path.name}

            fixture = {
                "recipe": lambda repo, unit, *_: {"unit": unit},
                "rust_tools": lambda *_: {},
                "node_tool": lambda: {"version": ["v24.0.0"]},
                "collect2": lambda: None,
                "tool": tool,
                "tree_digest": lambda _: "closure",
                "command": lambda *_: ("", ""),
                "search_roots": lambda _: [("-resource-dir", root)],
            }
            with patch.dict(measure.__globals__, fixture):
                spatial = measure(root, "spatial", "1", "0.2.128", "1", root, root)
                self.assertNotIn("gzip", calls)
                studio = measure(root, "studio", "1", "0.2.128", "1", root, root)
                self.assertIn("gzip", calls)
                self.assertEqual(spatial["node"], studio["node"])
                declarations.write_text('{"units":{"studio":{"gzipLevel":1}}}')
                fixture["tree_digest"] = lambda _: "changed closure"
            with patch.dict(measure.__globals__, {**fixture, "tree_digest": lambda _: "closure"}):
                changed = measure(root, "studio", "1", "0.2.128", "1", root, root)
                self.assertEqual(spatial, measure(root, "spatial", "1", "0.2.128", "1", root, root))
            self.assertNotEqual(probe["fingerprint"](studio), probe["fingerprint"](changed))
            with patch.dict(measure.__globals__, fixture):
                changed = measure(root, "spatial", "1", "0.2.128", "1", root, root)
            self.assertNotEqual(probe["fingerprint"](spatial), probe["fingerprint"](changed))

    def test_provisioning_failure_reports_only_stage_and_exit(self):
        provision = Path(__file__).with_name("provision.sh")
        body = provision.read_text().split("run_stage() {\n", 1)[1]
        helper = "run_stage() {\n" + body.split("provision_llvm() {", 1)[0]
        result = subprocess.run(
            ["bash", "-c", helper + """
                fail() { echo /private/setup-path; echo private-error >&2; return 42; }
                run_stage bindgen-install fail
            """], capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 42)
        self.assertEqual(result.stdout, "::error::CAD provisioning failed at bindgen-install (exit 42)\n")
        self.assertEqual(result.stderr, "")

    def test_tool_failure_omits_command_and_output(self):
        def fail(*_):
            raise subprocess.CalledProcessError(17, ["/private/clang"], output="private output")
        with patch.dict(probe["tool"].__globals__, command=fail), TemporaryDirectory() as root:
            binary = Path(root) / "clang"
            binary.touch(mode=0o755)
            with self.assertRaises(probe["MeasurementError"]) as raised:
                probe["stage"]("clang", probe["tool"], binary, "--version")
            self.assertEqual(str(raised.exception), "clang (exit 17)")

    def test_dangling_tree_refused(self):
        with TemporaryDirectory() as root:
            (Path(root) / "missing").symlink_to("absent")
            with self.assertRaises(ValueError):
                probe["tree_digest"](Path(root))

    def test_c_search_preserves_roles_and_precedence(self):
        self.assertEqual(probe["search_roots"](
            ' "/usr/bin/clang" "-cc1" "-resource-dir" "/resource" '
            '"-internal-isystem" "/resource/include" "-internal-isystem" "/include"'
        ), [("-resource-dir", Path("/resource")), ("-internal-isystem", Path("/resource/include")),
            ("-internal-isystem", Path("/include"))])


if __name__ == "__main__":
    unittest.main()
