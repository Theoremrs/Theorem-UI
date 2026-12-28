"""Unpack only exact lock-pinned files from the two fixed historical ZIPs."""
import hashlib
import json
import sys
from pathlib import Path
from zipfile import ZipFile

TRUSTED = Path(__file__).resolve().parent


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def unpack(archives, output):
    pins = json.loads((TRUSTED / "historical-artifacts.json").read_text())
    lock_path = TRUSTED / "historical-lock.json"
    if digest(lock_path) != pins["lockSha256"]:
        raise ValueError("historical lock digest mismatch")
    lock = json.loads(lock_path.read_text())
    for unit in ("spatial", "studio"):
        pin = pins["artifacts"][unit]
        archive = archives / f"{unit}.zip"
        if digest(archive) != pin["sha256"]:
            raise ValueError("historical ZIP digest mismatch")
        entry = lock["units"][unit]
        expected = {file["name"]: (file["bytes"], file["sha256"]) for file in entry["files"]}
        expected["manifest.json"] = (None, entry["manifestSha256"])
        directory = output / unit
        directory.mkdir(parents=True)
        with ZipFile(archive) as source:
            members = source.infolist()
            if len(members) != len(expected) or {member.filename for member in members} != set(expected):
                raise ValueError("historical ZIP file table differs")
            for member in members:
                size, sha256 = expected[member.filename]
                if (size is None and not 0 < member.file_size <= 65536) or (
                    size is not None and size != member.file_size
                ):
                    raise ValueError("historical ZIP member size differs")
                data = source.read(member)
                if hashlib.sha256(data).hexdigest() != sha256:
                    raise ValueError("historical ZIP member digest differs")
                with (directory / member.filename).open("xb") as stream:
                    stream.write(data)


if __name__ == "__main__":
    unpack(Path(sys.argv[1]), Path(sys.argv[2]))
