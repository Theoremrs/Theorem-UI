import hashlib
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

unpack = runpy.run_path(str(Path(__file__).with_name("unpack.py")))["unpack"]


def sha(data):
    return hashlib.sha256(data).hexdigest()


with TemporaryDirectory() as temp:
    root = Path(temp)
    artifacts = {}
    entries = {}
    for unit in ("spatial", "studio"):
        manifest = b"trusted manifest"
        file_bytes = b"trusted bytes"
        archive = root / f"{unit}.zip"
        with ZipFile(archive, "w") as package:
            package.writestr("manifest.json", manifest)
            package.writestr("demo.js", file_bytes)
        entries[unit] = {
            "manifestSha256": sha(manifest),
            "files": [{"name": "demo.js", "bytes": len(file_bytes), "sha256": sha(file_bytes)}],
        }
        artifacts[unit] = {"sha256": sha(archive.read_bytes())}
    lock = json.dumps({"units": entries}).encode()
    (root / "historical-lock.json").write_bytes(lock)
    pins_path = root / "historical-artifacts.json"
    pins = {"lockSha256": sha(lock), "artifacts": artifacts}
    pins_path.write_text(json.dumps(pins))
    with patch.dict(unpack.__globals__, TRUSTED=root):
        unpack(root, root / "success")
        assert (root / "success/spatial/demo.js").read_bytes() == file_bytes
        archive = root / "spatial.zip"
        with ZipFile(archive, "a") as package:
            package.writestr("../unexpected", b"x")
        try:
            unpack(root, root / "bad-pin")
        except ValueError as error:
            assert "ZIP digest mismatch" in str(error)
        else:
            raise AssertionError("changed archive was accepted")
        artifacts["spatial"]["sha256"] = sha(archive.read_bytes())
        pins_path.write_text(json.dumps(pins))
        try:
            unpack(root, root / "bad-members")
        except ValueError as error:
            assert "ZIP file table differs" in str(error)
        else:
            raise AssertionError("unexpected archive member was accepted")
print("Synthetic ZIP verification, altered digest and traversal member refusals passed")
