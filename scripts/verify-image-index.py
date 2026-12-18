"""Verify saved images and receipt-bound indexes, including SLSA provenance."""

import argparse
import hashlib
import json
import re
import subprocess
import tarfile
from collections import Counter


INDEX_TYPES = {
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
}
IMAGE_TYPES = {
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.v2+json",
}
REFERENCE_TYPE = "vnd.docker.reference.type"
REFERENCE_DIGEST = "vnd.docker.reference.digest"
SLSA_TYPES = {"https://slsa.dev/provenance/v0.2", "https://slsa.dev/provenance/v1"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_digest(digest):
    require(isinstance(digest, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", digest),
            "expected a sha256 digest")


def check_descriptor(descriptor):
    require(isinstance(descriptor, dict), "invalid manifest descriptor")
    check_digest(descriptor.get("digest"))
    require(descriptor.get("mediaType") in IMAGE_TYPES, "unsupported child manifest type")
    require(type(descriptor.get("size")) is int and descriptor["size"] > 0,
            "invalid manifest size")
    require(isinstance(descriptor.get("annotations", {}), dict), "invalid annotations")


def platform_matches(platform, architecture):
    return isinstance(platform, dict) and platform.get("os") == "linux" and platform.get("architecture") == architecture


def source_descriptors(inspect, digest, architecture, require_provenance=False):
    check_digest(digest)
    manifest = inspect(digest, "raw")
    require(manifest.get("schemaVersion") == 2, "unsupported manifest schema")
    if manifest.get("mediaType") in IMAGE_TYPES:
        require(not require_provenance, f"missing {architecture} provenance: receipt is a bare image")
        descriptor = inspect(digest, "Manifest")
        check_descriptor(descriptor)
        require(descriptor["digest"] == digest, "receipt descriptor digest mismatch")
        require(descriptor["mediaType"] == manifest["mediaType"], "receipt media type mismatch")
        config = inspect(digest, "Image")
        require(platform_matches(config, architecture), "receipt image platform mismatch")
        descriptor["platform"] = {key: config[key] for key in ("os", "architecture", "variant") if key in config}
        return [descriptor]

    require(manifest.get("mediaType") in INDEX_TYPES, "unsupported source manifest type")
    children = manifest.get("manifests")
    require(isinstance(children, list) and children, "empty source index")
    for child in children:
        check_descriptor(child)
    images = [child for child in children if REFERENCE_TYPE not in child.get("annotations", {})]
    require(len(images) == 1, "source index must contain exactly one image")
    image = images[0]
    require(REFERENCE_DIGEST not in image.get("annotations", {}), "image has attestation binding")
    require(platform_matches(image.get("platform"), architecture), "source index platform mismatch")
    # Check the actual image configuration as well as the index's platform claim.
    require(platform_matches(inspect(image["digest"], "Image"), architecture), "source image platform mismatch")
    require(len({child["digest"] for child in children}) == len(children), "duplicate source descriptors")
    for child in children:
        if child is image:
            continue
        annotations = child.get("annotations", {})
        require(annotations.get(REFERENCE_TYPE) == "attestation-manifest", "unknown source descriptor")
        require(annotations.get(REFERENCE_DIGEST) == image["digest"], "unbound attestation")
        require(child.get("platform") == {"os": "unknown", "architecture": "unknown"},
                "invalid attestation platform")
    if require_provenance:
        provenance = inspect(digest, "Provenance")
        require(isinstance(provenance, dict) and isinstance(provenance.get("SLSA"), dict) and bool(provenance["SLSA"]),
                f"missing {architecture} SLSA provenance")
    return children


def verify(inspect, index_digest, amd64_digest, arm64_digest, require_provenance=False):
    check_digest(index_digest)
    expected = source_descriptors(inspect, amd64_digest, "amd64", require_provenance) + source_descriptors(inspect, arm64_digest, "arm64", require_provenance)
    index = inspect(index_digest, "raw")
    require(index.get("schemaVersion") == 2 and index.get("mediaType") in INDEX_TYPES,
            "expected a combined image index")
    actual = index.get("manifests")
    require(isinstance(actual, list), "combined index has no descriptors")
    # Compare every field, including provenance bindings, and retain duplicate counts.
    def descriptors(items):
        return Counter(json.dumps(item, sort_keys=True) for item in items)
    require(descriptors(actual) == descriptors(expected), "combined index differs from push receipts")


class ArchiveReader:
    """Read OCI metadata from docker save without extracting image layers."""

    def __init__(self, archive):
        self.archive = archive
        self.cache = {}

    def read(self, name, digest=None):
        if name not in self.cache:
            member = self.archive.getmember(name)
            require(member.isfile() and member.size < 2_000_000, "invalid archive metadata member")
            with self.archive.extractfile(member) as stream:
                data = stream.read()
            if digest:
                require("sha256:" + hashlib.sha256(data).hexdigest() == digest, "archive blob digest mismatch")
            self.cache[name] = (json.loads(data), len(data))
        return self.cache[name]

    def blob(self, digest):
        check_digest(digest)
        return self.read("blobs/sha256/" + digest.removeprefix("sha256:"), digest)

    def inspect(self, digest, field):
        manifest, size = self.blob(digest)
        if field == "raw":
            return manifest
        if field == "Manifest":
            return {"digest": digest, "size": size, "mediaType": manifest["mediaType"]}
        if field == "Image":
            return self.blob(manifest["config"]["digest"])[0]
        require(field == "Provenance", "unsupported metadata field")
        provenance = {}
        for child in manifest["manifests"]:
            annotations = child.get("annotations", {})
            if annotations.get(REFERENCE_TYPE) != "attestation-manifest":
                continue
            attestation = self.blob(child["digest"])[0]
            for layer in attestation["layers"]:
                predicate = layer.get("annotations", {}).get("in-toto.io/predicate-type")
                if predicate not in SLSA_TYPES:
                    continue
                require(layer["mediaType"] == "application/vnd.in-toto+json", "invalid provenance layer")
                statement = self.blob(layer["digest"])[0]
                require(statement.get("_type") in {"https://in-toto.io/Statement/v0.1", "https://in-toto.io/Statement/v1"}, "invalid in-toto statement")
                require(statement["predicateType"] == predicate, "provenance predicate mismatch")
                subjects = statement["subject"]
                require(subjects and all(subject["digest"].get("sha256") == annotations[REFERENCE_DIGEST].removeprefix("sha256:") for subject in subjects), "provenance subject mismatch")
                require(isinstance(statement["predicate"], dict), "invalid provenance predicate")
                provenance["SLSA"] = statement["predicate"]
        return provenance


def verify_archive(path, architecture):
    with tarfile.open(path) as archive:
        reader = ArchiveReader(archive)
        index = reader.read("index.json")[0]
        require(index.get("schemaVersion") == 2 and index.get("mediaType") in INDEX_TYPES,
                "expected an OCI archive index")
        require(len(index["manifests"]) == 1, "archive must contain exactly one image reference")
        source_descriptors(reader.inspect, index["manifests"][0]["digest"], architecture, True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    registry = commands.add_parser("registry", help="verify published receipts and the combined index")
    for name in ("image", "index_digest", "amd64_digest", "arm64_digest"):
        registry.add_argument(name)
    archive = commands.add_parser("archive", help="require provenance in a saved image before upload")
    archive.add_argument("path")
    archive.add_argument("architecture", choices=("amd64", "arm64"))
    args = parser.parse_args()

    def inspect(digest, field):
        command = ["docker", "buildx", "imagetools", "inspect", f"{args.image}@{digest}"]
        command += ["--raw"] if field == "raw" else ["--format", "{{json ." + field + "}}"]
        return json.loads(subprocess.check_output(command, text=True))

    try:
        if args.command == "archive":
            verify_archive(args.path, args.architecture)
        else:
            verify(inspect, args.index_digest, args.amd64_digest, args.arm64_digest, True)
    except (ValueError, KeyError, TypeError, OSError, tarfile.TarError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Image verification failed: {error}\n")
    print("Verified image metadata and required SLSA provenance.")


if __name__ == "__main__":
    main()
