"""Check a combined index against the immutable per-platform push receipts."""

import argparse
import json
import re
import subprocess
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


def source_descriptors(inspect, digest, architecture):
    check_digest(digest)
    manifest = inspect(digest, "raw")
    require(manifest.get("schemaVersion") == 2, "unsupported manifest schema")
    if manifest.get("mediaType") in IMAGE_TYPES:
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
    return children


def verify(inspect, index_digest, amd64_digest, arm64_digest):
    check_digest(index_digest)
    expected = source_descriptors(inspect, amd64_digest, "amd64") + source_descriptors(inspect, arm64_digest, "arm64")
    index = inspect(index_digest, "raw")
    require(index.get("schemaVersion") == 2 and index.get("mediaType") in INDEX_TYPES,
            "expected a combined image index")
    actual = index.get("manifests")
    require(isinstance(actual, list), "combined index has no descriptors")
    # Compare every field, including provenance bindings, and retain duplicate counts.
    def descriptors(items):
        return Counter(json.dumps(item, sort_keys=True) for item in items)
    require(descriptors(actual) == descriptors(expected), "combined index differs from push receipts")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("image", "index_digest", "amd64_digest", "arm64_digest"):
        parser.add_argument(name)
    args = parser.parse_args()

    def inspect(digest, field):
        command = ["docker", "buildx", "imagetools", "inspect", f"{args.image}@{digest}"]
        command += ["--raw"] if field == "raw" else ["--format", "{{json ." + field + "}}"]
        return json.loads(subprocess.check_output(command, text=True))

    try:
        verify(inspect, args.index_digest, args.amd64_digest, args.arm64_digest)
    except (ValueError, KeyError, TypeError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Image index verification failed: {error}\n")
    print("Combined index matches both push receipts, including their attestations.")


if __name__ == "__main__":
    main()
