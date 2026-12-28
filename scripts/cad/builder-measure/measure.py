"""Canonical observations of a provisioned Linux CAD builder."""
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys


class MeasurementError(Exception):
    pass


def stage(label, operation, *args):
    try:
        return operation(*args)
    except subprocess.CalledProcessError as error:
        raise MeasurementError(f"{label} (exit {error.returncode})") from None
    except subprocess.TimeoutExpired:
        raise MeasurementError(f"{label} (timeout)") from None
    except (KeyError, OSError, ValueError):
        raise MeasurementError(label) from None


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def tree_digest(root):
    def entries(directory, prefix, parents):
        real = directory.resolve(strict=True)
        if real in parents:
            raise ValueError("directory symlink cycle")
        for entry in sorted(directory.iterdir()):
            name = prefix + entry.name
            if entry.is_dir():
                yield [name, "directory"]
                yield from entries(entry, name + "/", parents | {real})
            elif entry.is_file():
                yield [name, "file", bool(entry.stat().st_mode & 0o111), digest(entry)]
            else:
                raise ValueError("unsupported tree entry")
    return hashlib.sha256(canonical(list(entries(root, "", set()))).encode()).hexdigest()


def command(path, *args):
    result = subprocess.run([path, *args], cwd="/", timeout=20, text=True,
                            capture_output=True, check=True,
                            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
    return result.stdout, result.stderr


def libraries(path):
    headers, _ = command("/usr/bin/readelf", "-lW", path)
    if not any(line.split()[:1] == ["INTERP"] for line in headers.splitlines()):
        return []
    output, _ = command("/usr/bin/ldd", path)
    closure = []
    for line in output.splitlines():
        fields = line.split()
        if not fields or fields[0].startswith("linux-vdso"):
            continue
        resolved = fields[2] if len(fields) >= 3 and fields[1] == "=>" else fields[0]
        if not resolved.startswith("/"):
            raise ValueError("unresolved dynamic dependency")
        library = Path(resolved)
        closure.append([fields[0] if len(fields) >= 3 and fields[1] == "=>" else library.name, digest(library)])
    return sorted(closure)


def tool(path, *args):
    if not path.is_file() or not os.access(path, os.X_OK):
        raise ValueError("missing executable")
    stdout, _ = command(path, *args)
    return {"sha256": digest(path), "libraries": libraries(path), "version": [
        line for line in stdout.splitlines() if not line.startswith("InstalledDir:")
    ]}


def search_roots(trace):
    lines = [shlex.split(line) for line in trace.splitlines() if '"-cc1"' in line]
    if len(lines) != 1:
        raise ValueError("expected one Clang frontend")
    flags = {"-resource-dir", "-isysroot", "-internal-isystem", "-internal-externc-isystem"}
    return [(flag, Path(lines[0][index + 1])) for index, flag in enumerate(lines[0]) if flag in flags]


TARGET = "wasm32-unknown-unknown"
HOST = "x86_64-unknown-linux-gnu"
PROFILES = {"spatial": "release", "studio": "web"}
COMPRESS = ["-9", "-n", "-f"]


def recipe(repo, unit, channel, bindgen):
    data = json.loads((repo / "vendor/cad/units.json").read_text())
    declaration = data["units"][unit]
    if (data["schema"] != "theorem-ui.cad-units/1"
            or data["builder"] != {"runner": "ubuntu-24.04", "llvm": "18"}
            or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+|nightly-[0-9]{4}-[0-9]{2}-[0-9]{2}", channel)
            or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", bindgen)
            or (declaration["toolchain"], declaration["wasmBindgen"], declaration["target"],
                declaration["profile"]) != (channel, bindgen, TARGET, PROFILES[unit])):
        raise ValueError("unsupported recipe")
    return {
        "unit": unit, "target": TARGET, "profile": PROFILES[unit], "rust_channel": channel,
        "bindgen_pin": bindgen, "build_script": digest(repo / unit / "build.sh"),
    }


def rust_tools(root, role):
    return {
        "rustc": stage(f"{role}-rustc", tool, root / "bin/rustc", "-vV"),
        "cargo": stage(f"{role}-cargo", tool, root / "bin/cargo", "-Vv"),
        "host_libraries": stage(f"{role}-host-libraries", tree_digest, root / "lib/rustlib" / HOST / "lib"),
        "host_toolchain_bin": stage(f"{role}-host-toolchain-bin", tree_digest, root / "lib/rustlib" / HOST / "bin"),
    }


def node_tool():
    selected = shutil.which("node")
    if selected is None:
        raise ValueError("missing node")
    executable, _ = command(Path(selected), "-p", "process.execPath")
    return tool(Path(executable.strip()), "--version")


def collect2():
    selected, _ = command(Path("/usr/bin/cc"), "-print-prog-name=collect2")
    selected = selected.strip()
    if selected == "collect2":
        return None
    path = Path(selected)
    if not path.is_absolute():
        raise ValueError("unexpected collect2 path")
    return {"sha256": digest(path), "libraries": libraries(path)}


def measure(repo, unit, channel, bindgen, host_channel, rustup_home, setup):
    """Return the canonicalizable observation for this unit and prepared tool roots."""
    info = stage("recipe", recipe, repo, unit, channel, bindgen)
    rust = rustup_home / "toolchains" / f"{channel}-{HOST}"
    host = rustup_home / "toolchains" / f"{host_channel}-{HOST}"
    clang = Path("/usr/bin/clang-18")
    ar = Path("/usr/bin/llvm-ar-18")
    toolchain_bin = rust / "lib/rustlib" / HOST / "bin"

    info.update({
        "schema": "cad-builder-measurement/1",
        "rust": rust_tools(rust, "target-rust"),
        "host_rust_channel": host_channel,
        "bindgen_host_rust": rust_tools(host, "bindgen-host-rust") if host != rust else "same-as-target",
        "target_libraries": stage("target-libraries", tree_digest, rust / "lib/rustlib" / TARGET / "lib"),
        "wasm_linker": stage("wasm-linker", tool, toolchain_bin / "rust-lld", "-flavor", "wasm", "--version"),
        "clang": stage("clang", tool, clang, "--version"),
        "archiver": stage("archiver", tool, ar, "--version"),
        "host_cc": stage("host-cc", tool, Path("/usr/bin/cc"), "--version"),
        "host_linker": stage("host-linker", tool, Path("/usr/bin/ld"), "--version"),
        "bindgen": stage("bindgen", tool, setup / "install/bin/wasm-bindgen", "--version"),
    })
    if info["bindgen"]["version"] != [f"wasm-bindgen {bindgen}"]:
        raise MeasurementError("bindgen-version")
    locks = sorted((setup / "cargo/registry/src").glob(f"*/wasm-bindgen-cli-{bindgen}/Cargo.lock"))
    if len(locks) != 1:
        raise MeasurementError("bindgen-install-lock")
    info["bindgen_install_lock"] = stage("bindgen-install-lock", digest, locks[0])
    info["bindgen_install_flags"] = [
        "--locked", "SOURCE_DATE_EPOCH=0", "CARGO_INCREMENTAL=0",
        "--remap-path-prefix=<setup>=/cad-builder",
    ]
    _, trace = stage("clang-driver", command, clang, f"--target={TARGET}", "-###", "-c", "-x", "c", "/dev/null")
    roots = stage("clang-search-roots", search_roots, trace)
    if not any(flag == "-resource-dir" and path.is_dir() for flag, path in roots):
        raise MeasurementError("clang-resource-directory")
    info["clang_search"] = [
        [flag, path.name, stage("clang-search-closure", tree_digest, path) if path.exists() else None]
        for flag, path in roots
    ]
    info["node"] = stage("node", node_tool)
    info["collect2"] = stage("host-collect2", collect2)
    if unit == "studio":
        info["gzip"] = stage("gzip", tool, Path("/usr/bin/gzip"), "--version")
        info["gzip_flags"] = [f'-{json.loads((repo / "vendor/cad/units.json").read_text())["units"][unit]["gzipLevel"]}', *COMPRESS[1:]]
    return info


def fingerprint(observation):
    return hashlib.sha256(canonical(observation).encode()).hexdigest()


def main():
    repo = Path(__file__).resolve().parents[3]
    args = [os.environ[key] for key in ("CAD_UNIT", "CAD_TARGET_RUST", "CAD_BINDGEN")]
    if sys.argv[1:] == ["--check-recipe"]:
        stage("recipe", recipe, repo, *args)
        return
    if sys.argv[1:]:
        raise ValueError("unexpected arguments")
    observation = measure(repo, *args, os.environ["CAD_HOST_RUST"],
                          Path.home() / ".rustup", Path(os.environ["CAD_MEASURE_ROOT"]))
    line = canonical(observation)
    if len(line) > 24_000:
        raise ValueError("measurement exceeds log limit")
    print(line)
    print(f"{observation['unit']} sha256 {fingerprint(observation)}")


if __name__ == "__main__":
    try:
        main()
    except MeasurementError as error:
        sys.exit(f"CAD builder measurement failed at {error}")
    except (KeyError, OSError, ValueError, subprocess.SubprocessError):
        sys.exit("CAD builder measurement failed at configuration-or-output")
