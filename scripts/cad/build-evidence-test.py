import json
from pathlib import Path
import runpy
import tempfile
import textwrap
from unittest.mock import patch
import unittest

evidence = runpy.run_path(str(Path(__file__).with_name("build-evidence.py")))


class Evidence(unittest.TestCase):
    def test_counts_compiler_target_and_successful_exec_only(self):
        result = evidence["summarize"]([
            '11 execve("/hidden/rustc", ["rustc", "--crate-name", "host"], 0x0) = 0\n',
            '12 execve("/hidden/rustc", ["rustc", "--crate-name", "target", "--target", "wasm32-unknown-unknown"], 0x0 <unfinished ...>\n',
            '13 execve("/hidden/rustc", ["rustc", "--crate-name", "_", "--print=file-names"], 0x0) = 0\n',
            '12 <... execve resumed>) = 0\n',
            '14 execve("/hidden/clang-18", ["clang-18", "-I", "/secret/include"], 0x0) = 0\n',
            '15 execve("/hidden/cc", ["cc"], 0x0) = -1 ENOENT\n',
            '16 execve("/usr/bin/true", ["true"], 0x0) = 0\n',
        ])
        self.assertEqual(result["execs"], {
            "clang-18": 1, "rustc_host": 1, "rustc_query": 1, "rustc_wasm": 1,
        })
        self.assertEqual(result["observed_execs"], 5)
        self.assertIn("-I", {flag for flag, _ in result["option_fingerprints"]})
        self.assertNotIn("/secret", json.dumps(result))
        self.assertNotIn("/hidden", json.dumps(result))

    def test_selected_observes_other_programs(self):
        result = evidence["summarize"]([
            '1 execve("/usr/bin/bun", ["bun", "test"], 0x0) = 0\n',
        ])
        self.assertEqual(result["execs"], {})
        self.assertEqual(result["observed_execs"], 1)

    def test_quoted_delimiter_and_fd_exec_are_distinguished(self):
        result = evidence["summarize"]([
            '43 execve("/usr/bin/cc", ["wrapper", "-DVALUE=],", "-I", "/sample/include"], 0x0) = 0\n',
            '44 execveat(3, "", ["clang-18", "-c", "demo.c"], 0x0, AT_EMPTY_PATH) = 0\n',
            '45 execveat(4, "", ["chrome", "--headless"], 0x0, AT_EMPTY_PATH) = 0\n',
            '46 execveat(5, "", ["other"], 0x0, AT_EMPTY_PATH) = -1 ENOENT\n',
        ])
        self.assertEqual(result["execs"], {"cc": 1})
        self.assertEqual(result["unresolved_execs"], 2)
        self.assertEqual(result["observed_execs"], 3)
        self.assertEqual(result["option_fingerprints"], [
            ("-I", evidence["fingerprint_option"]("/sample/include")),
        ])
        self.assertFalse(evidence["selected_compiler_free"]({
            **result, "execs": {}, "exit": 0,
        }))
        self.assertNotIn("sample", json.dumps(result))

    def test_marker_strings_are_ordinary_argv(self):
        result = evidence["summarize"]([
            '45 execve("/opt/google/chrome/chrome", ["chrome"], 0x0) = 0',
            '46 execve("/usr/bin/cc", ["cc", "-DVALUE=<unfinished ...>", "<... execve resumed>"], 0x0) = 0',
        ])
        self.assertEqual(result["execs"], {"cc": 1})
        self.assertEqual(result["incomplete_execs"], 0)
        self.assertFalse(evidence["selected_compiler_free"](dict(result, exit=0)))

    def test_interleaved_failure_and_resume(self):
        result = evidence["summarize"]([
            '12 execve("/usr/bin/cc", ["cc", "-I", "/sample/include"], 0x0 <unfinished ...>',
            '13 execveat(3, "", ["ignored"], 0x0, AT_EMPTY_PATH <unfinished ...>',
            '14 execve("/usr/bin/chrome", ["chrome"], 0x0) = 0',
            '13 <... execveat resumed>) = -1 ENOENT (No such file or directory)',
            '12 <... execve resumed>) = 0',
        ])
        self.assertEqual(result["execs"], {"cc": 1})
        self.assertEqual(result["observed_execs"], 2)
        self.assertEqual(result["incomplete_execs"], 0)
        self.assertEqual(result["unresolved_execs"], 0)
        self.assertEqual(result["option_fingerprints"], [
            ("-I", evidence["fingerprint_option"]("/sample/include")),
        ])

    def test_incomplete_execs_fail_selected_evidence(self):
        chrome = '14 execve("/usr/bin/chrome", ["chrome"], 0x0) = 0'
        for record in [
            '12 execve("/usr/bin/cc", ["cc"], 0x0 <unfinished ...>',
            '12 <... execve resumed>) = 0',
            '12 execve("/usr/bin/cc", ["cc", "truncated <unfinished ...>',
            '12 execve("/usr/bin/cc", ["cc"], 0x0) = ?',
        ]:
            result = evidence["summarize"]([chrome, record])
            self.assertEqual(result["incomplete_execs"], 1)
            self.assertFalse(evidence["selected_compiler_free"](dict(result, exit=0)))
            self.assertNotIn("/usr/bin/cc", json.dumps(result))

    def test_smoke_exercises_pipe_and_inherited_stdin(self):
        # Portable fake tracer emits the two exec lines only after executing
        # the real stdin-dependent shell. Linux ptrace itself is a hosted gate.
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / "fixture-tracer"
            path.write_text("#!/usr/bin/env python3\n" + textwrap.dedent("""
                import os, subprocess, sys
                args = sys.argv
                fd = int(args[args.index("-o") + 1].rsplit("/", 1)[1])
                subprocess.run(args[args.index("--") + 1:], check=True)
                os.write(fd, b'10 execve("/bin/sh", ["sh"], 0x0) = 0\\n'
                             b'11 execve("/usr/bin/true", ["true"], 0x0) = 0\\n')
            """))
            path.chmod(0o700)
            with patch.dict(evidence["preflight"].__globals__, tracer_path=lambda: str(path)):
                evidence["preflight"]()

    def test_unfrozen_git_source_fails_closed(self):
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / "Cargo.lock"
            path.write_text('[[package]]\nname="example"\nsource="git+https://example.invalid/repo"\n')
            with self.assertRaisesRegex(ValueError, "unfrozen"):
                evidence["lock"](path)


if __name__ == "__main__":
    unittest.main()
