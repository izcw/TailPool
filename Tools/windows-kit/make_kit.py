"""Build the offline Windows instructions with the matching source and manual workflow."""
import argparse
import base64
import hashlib
import html
import io
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PROJECT = Path("PrivateFiles.xcodeproj/project.pbxproj")
WORKFLOW = Path(".github/workflows/ios.yml")


def get_sources(path):
    files = [ROOT / PROJECT] + sorted((ROOT / "Sources/PrivateFiles").glob("*.swift"))
    expected = {"PrivateFiles/" + p.relative_to(ROOT).as_posix(): p.read_bytes() for p in files}
    if "PrivateFiles/Sources/PrivateFiles/PrivateFilesApp.swift" not in expected:
        raise ValueError("Missing entry point")
    if path:
        data = path.read_bytes()
        with ZipFile(io.BytesIO(data)) as archive:
            if sorted(archive.namelist()) != sorted(expected):
                raise ValueError("Unexpected project archive layout")
            for name, contents in expected.items():
                if archive.read(name) != contents:
                    raise ValueError("Source mismatch in " + name)
        return data
    result = io.BytesIO()
    with ZipFile(result, "w", compression=ZIP_DEFLATED) as archive:
        for name, contents in expected.items():
            archive.writestr(name, contents)
    return result.getvalue()


def build(output, source):
    versions = set(re.findall(r"MARKETING_VERSION = ([\d.]+);", (ROOT / PROJECT).read_text(encoding="utf-8")))
    if len(versions) != 1:
        raise ValueError("Use a single marketing version")
    version = versions.pop()
    payload = get_sources(source)
    digest = hashlib.sha256(payload).hexdigest()
    workflow = (ROOT / WORKFLOW).read_text(encoding="utf-8")
    marker = "# WINDOWS_ARCHIVE_CHECK"
    if workflow.count(marker) != 1:
        raise ValueError("Missing the archive check insertion point")
    workflow = workflow.replace(
        marker, 'echo "' + digest + '  $archive" | shasum -a 256 -c -'
    )
    guide = (HERE / "guide.html").read_text(encoding="utf-8")
    tokens = {
        "VERSION": version,
        "ARCHIVE": base64.b64encode(payload).decode("ascii"),
        "SHA256": digest,
        "WORKFLOW": html.escape(workflow, quote=False),
        "FILENAME": WORKFLOW.as_posix(),
    }
    for key, value in tokens.items():
        key = "@@" + key + "@@"
        if key not in guide:
            raise ValueError("Missing template field " + key)
        guide = guide.replace(key, value)
    output.mkdir(parents=True, exist_ok=True)
    prefix = "PrivateFiles-" + version + "-Windows"
    (output / (prefix + ".html")).write_bytes(guide.encode())
    kit = output / (prefix + ".zip")
    with ZipFile(kit, "w", compression=ZIP_DEFLATED) as bundle:
        bundle.writestr("Start.html", guide.encode())
        bundle.writestr("PrivateFiles-iOS.zip", payload)
        bundle.writestr("ios.yml.txt", workflow.encode())
    print(kit)
    print("iOS project SHA-256", digest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--source-zip", type=Path)
    args = parser.parse_args()
    build(args.output, args.source_zip)
