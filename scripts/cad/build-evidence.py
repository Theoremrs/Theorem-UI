"""Summarize real Linux exec observations; raw argv never goes to disk or logs."""
import collections
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import tomllib

EXEC = re.compile(r'^(?:(\d+)\s+)?(execve(?:at)?)\(')
TOKEN = re.compile(r'"((?:[^"\\]|\\.)*)"|[\[\]]')
RESUMED = re.compile(r'^(?:(\d+)\s+)?<\.\.\. (execve(?:at)?) resumed>')
UNFINISHED = re.compile(r'\s+<unfinished \.\.\.>\s*$')
RESULT = re.compile(r'\)\s+=\s+(0|-1(?:\s+[A-Z][A-Z0-9_]*(?:\s+[^\r\n]*)?)?)\s*$')
COMPILERS = re.compile(r'^(?:clang(?:\+\+)?|gcc|g\+\+|cc|c\+\+|lld|ld(?:\.lld)?|mold|rust-lld|wasm-ld|llvm-ar|ar)(?:-[\d.]+)?$')
NOTICES = (
    "THIRD_PARTY_NOTICES.md", "spatial/LICENSE-cadrs.md",
    "spatial/vendor/cadrs_featurescript/LICENSE-APACHE",
    "spatial/vendor/cadrs_featurescript/LICENSE-MIT",
)


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def git(root, *args):
    return subprocess.check_output(["git", "-C", root, *args], text=True, stderr=subprocess.DEVNULL)


def status(root):
    records = git(root, "status", "--porcelain", "-z", "--no-renames").strip("\0")
    return {"head": git(root, "rev-parse", "HEAD").strip(),
            "changes": len(records.split("\0")) if records else 0}


def fingerprint_option(value):
    # Record classes and use hashes for opaque values. Never emit a raw path.
    return hashlib.sha256(value.encode()).hexdigest()[:16]


def exec_arguments(line):
    """Read the pathname and argv tokens, respecting quoted array delimiters."""
    path = None
    args = []
    in_argv = False
    for token in TOKEN.finditer(line):
        if token[0] == "[":
            in_argv = True
        elif token[0] == "]":
            break
        elif in_argv:
            args.append(token[1])
        elif path is None:
            path = token[1]
    return path, args


def summarize(lines):
    counts = collections.Counter()
    options = set()
    pending = {}
    observed_execs = 0
    unresolved_execs = 0
    incomplete_execs = 0
    for line in lines:
        start = EXEC.match(line)
        resumed = RESUMED.match(line)
        if start:
            pid, operation = start.groups()
            if pid in pending:
                incomplete_execs += 1
                del pending[pid]
            body = line[start.end():]
            marker = UNFINISHED.search(body)
            if marker and '"' not in TOKEN.sub("", body[:marker.start()]):
                pending[pid] = operation, body[:marker.start()]
                continue
        elif resumed:
            pid, operation = resumed.groups()
            previous = pending.pop(pid, None)
            if previous is None or previous[0] != operation:
                incomplete_execs += 1
                continue
            body = previous[1] + line[resumed.end():]
        else:
            continue
        result = RESULT.search(body)
        if not result or '"' in TOKEN.sub("", body[:result.start()]):
            incomplete_execs += 1
            continue
        if result[1] != "0":
            continue
        path, args = exec_arguments(body)
        observed_execs += 1
        if not path:
            unresolved_execs += 1
            continue
        executable = Path(path).name
        if executable == "rustup" and len(args) > 1 and "rustc" in args[:4]:
            executable = "rustc"
        if executable == "rustc" and "/.cargo/bin/" in path:
            counts["rustc_proxy"] += 1
        elif executable == "rustc":
            compile_call = "--crate-name" in args and not any(arg == "--print" or arg.startswith("--print=") for arg in args)
            wasm = any(value in ("wasm32-unknown-unknown", "--target=wasm32-unknown-unknown") for value in args)
            counts["rustc_wasm" if compile_call and wasm else
                   "rustc_host" if compile_call else "rustc_query"] += 1
        elif executable in {"cargo", "rustup", "wasm-bindgen", "collect2", "cc1", "cc1plus"} or COMPILERS.fullmatch(executable):
            counts[executable] += 1
        else:
            continue
        if len(options) < 80:
            for index, arg in enumerate(args):
                if len(options) >= 80:
                    break
                if arg in {"-I", "-isystem", "-iquote", "-isysroot", "--sysroot", "-L", "-B", "--target", "--config", "-C"}:
                    if index + 1 < len(args):
                        options.add((arg, fingerprint_option(args[index + 1])))
                elif arg.startswith(("-I", "--sysroot=", "--target=", "-Clinker=", "-L", "-B")):
                    options.add(("joined", fingerprint_option(arg)))
    return {"observed_execs": observed_execs, "unresolved_execs": unresolved_execs, "incomplete_execs": incomplete_execs + len(pending), "execs": dict(sorted(counts.items())), "option_fingerprints": sorted(options)}


def lock(path):
    with path.open("rb") as stream:
        data = tomllib.load(stream)
    pins = set()
    for package in data["package"]:
        source = package.get("source", "")
        if source.startswith("git+"):
            repo, _, rev = source.rpartition("#")
            if not re.fullmatch(r"[0-9a-f]{40}", rev):
                raise ValueError("unfrozen Cargo git source")
            pins.add((package["name"], fingerprint_option(repo), rev))
    return {"sha256": sha(path), "git_pins": sorted(pins)}


def checkouts(homes, pins):
    expected = {entry[2] for entry in pins}
    observed = set()
    for home in homes:
        for checkout in (home / "git/checkouts").glob("*/*"):
            if (checkout / ".git").exists():
                observed.add(git(checkout, "rev-parse", "HEAD").strip())
    return {"locked": sorted(observed & expected), "unmatched_count": len(observed - expected)}


def trace(tracer, command, *, stdin=None, timeout=None):
    fd, write_fd = os.pipe()
    result = {}
    def consume():
        with os.fdopen(fd) as stream:
            result.update(summarize(stream))
    reader = threading.Thread(target=consume, daemon=True)
    reader.start()
    started = time.monotonic()
    try:
        child = subprocess.Popen([tracer, "-f", "-qq", "-s", "512", "-e", "trace=execve,execveat",
                                  "-o", f"/proc/self/fd/{write_fd}", "--", *command],
                                 pass_fds=(write_fd,), stdin=stdin, start_new_session=timeout is not None)
    finally:
        os.close(write_fd)
    try:
        code = child.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        os.killpg(child.pid, signal.SIGKILL)
        child.wait()
        raise
    reader.join(timeout)
    if reader.is_alive():
        raise ValueError("trace pipe did not close")
    if "execs" not in result:
        raise ValueError("trace could not be summarized")
    return {**result, "exit": code, "elapsed_ms": round((time.monotonic() - started) * 1000),
            "max_child_rss_kib": resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss}


class TraceError(ValueError):
    pass


def tracer_path():
    tracer = shutil.which("strace")
    if sys.platform != "linux" or not tracer:
        raise TraceError("Linux strace is required")
    return tracer


def preflight():
    with tempfile.TemporaryFile() as inherited_stdin:
        inherited_stdin.write(b"cad-trace-smoke\n")
        inherited_stdin.seek(0)
        result = trace(tracer_path(), [
            "/bin/sh", "-ec",
            'IFS= read -r value; test "$value" = cad-trace-smoke; /usr/bin/true; :',
        ], stdin=inherited_stdin, timeout=10)
    if not selected_compiler_free(result) or result["observed_execs"] < 2:
        raise TraceError("trace transport did not observe the shell and stdin-dependent child")
    print(json.dumps({"schema": "cad-trace-preflight/1", "exit": result["exit"],
                      "observed_execs": result["observed_execs"]}, sort_keys=True))


def selected_compiler_free(evidence):
    return (evidence["exit"] == 0 and evidence["observed_execs"] > 0
            and not evidence["unresolved_execs"] and not evidence["incomplete_execs"]
            and not evidence["execs"])


def collect(phase, unit, command):
    if phase not in {"setup", "compile", "native", "selected"} or unit not in {"spatial", "studio"}:
        raise ValueError("invalid evidence phase")
    tracer = tracer_path()
    root = Path.cwd()
    member = root / ".studio/src" if unit == "studio" else root / unit
    tracked = root / unit / "Cargo.lock"
    before = status(root)
    tracked_generated = git(root, "ls-files", "--", "src/spatial-wasm", ".studio")
    if tracked_generated:
        raise ValueError("generated CAD assets must not be tracked")
    frozen = lock(tracked)
    notice_inventory = {name: sha(root / name) for name in NOTICES}
    evidence = trace(tracer, command)
    report = {"schema": "cad-build-evidence/1", "unit": unit, "phase": phase,
              "before": before, "after": status(root), "frozen_lock": frozen,
              "notice_sha256": notice_inventory, **evidence}
    if evidence["exit"] == 0 and not evidence["observed_execs"]:
        report["violation"] = "successful phase had no observable execs"
    if evidence["exit"] == 0 and phase in {"compile", "native"}:
        assembled = lock(member / "Cargo.lock")
        report["assembled_lock"] = assembled
        if unit == "studio":
            report["upstream_checkout"] = status(member)
            with (root / "spatial/Cargo.toml").open("rb") as stream:
                pinned = tomllib.load(stream)["dependencies"]["cadrs_kernel"]["rev"]
            if report["upstream_checkout"]["head"] != pinned:
                report["violation"] = "Studio checkout was not at the pinned upstream revision"
        configs = [member / ".cargo/config", member / ".cargo/config.toml",
                   root / ".cargo/config", root / ".cargo/config.toml"]
        home = (Path("/tmp/theorem-cad-builder-measure/build-cargo") if phase == "compile"
                else Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo")))
        configs += [home / "config", home / "config.toml"]
        report["cargo_config_sha256"] = sorted({sha(path) for path in configs if path.is_file()})
        report["resolved_checkout_revisions"] = checkouts([home], frozen["git_pins"])
        if phase == "compile" and report["resolved_checkout_revisions"]["unmatched_count"]:
            report["violation"] = "isolated Cargo git checkout did not match the frozen resolution"
        if assembled != frozen or lock(tracked) != frozen or report["after"] != before:
            report["violation"] = "frozen recipe or tracked checkout changed"
        if phase == "compile":
            outputs = Path(os.environ["RUNNER_TEMP"]) / "cad" / unit
            declaration = json.loads((root / "vendor/cad/units.json").read_text())["units"][unit]
            report["outputs"] = {item["name"]: sha(outputs / item["name"]) for item in declaration["outputs"]}
            if not evidence["execs"].get("rustc_wasm"):
                report["violation"] = "successful compile recorded no target rustc"
    if phase == "selected":
        report["selected_compiler_free"] = selected_compiler_free(evidence)
        if evidence["exit"] == 0:
            selection = json.loads((root / "vendor/cad/releases.lock.json").read_text())["units"][unit]
            selected_dir = Path(os.environ["RUNNER_TEMP"]) / "selected"
            report["outputs"] = {entry["name"]: sha(selected_dir / entry["name"]) for entry in selection["files"]}
        if not report["selected_compiler_free"]:
            report["violation"] = "selected phase did not complete without tool executions"
    print(json.dumps(report, sort_keys=True, separators=(",", ":")), flush=True)
    return evidence["exit"] or int("violation" in report)


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--preflight"]:
            preflight()
        else:
            sys.exit(collect(sys.argv[1], sys.argv[2], sys.argv[3:]))
    except TraceError as error:
        sys.exit(f"CAD evidence unavailable: {error}")
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        phase = "trace preflight" if sys.argv[1:] == ["--preflight"] else "collection"
        sys.exit(f"CAD evidence unavailable during {phase}: {type(error).__name__}")
