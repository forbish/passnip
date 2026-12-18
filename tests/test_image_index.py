"""Regression fixtures from Passnip's failed GHCR publish on 2026-12-17."""

import copy
import hashlib
import importlib.util
import io
import json
import tarfile
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("verify_image_index", ROOT / "scripts/verify-image-index.py")
VERIFIER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(VERIFIER)
AMD_RECEIPT = "sha256:d686821e73b3a8dc28cfcbcbe57c5aa8a5a7562f5e2bd9d8577665353ca30c19"
AMD_IMAGE = "sha256:1447e71693a3733f1bb5d992e8b75bb9de3af655a790f8444773c10ba77c526f"
ARM_IMAGE = "sha256:cba9d004c5c44a0c8c1a056336ee96bb312b364320b9f1ce26048cd3ed069783"
INDEX = "sha256:e89a4158aed382c279aaeb7c6a1ce7220fe2fdca907520185f1e9f4180b1763b"


class ImageIndexTests(unittest.TestCase):
    def setUp(self):
        self.records = json.loads((ROOT / "tests/fixtures/ghcr-publish.json").read_text(encoding="utf-8-sig"))

    def inspect(self, digest, field):
        return copy.deepcopy(self.records[digest][field])

    def verify(self, amd64=AMD_RECEIPT, arm64=ARM_IMAGE, require_provenance=False):
        VERIFIER.verify(self.inspect, INDEX, amd64, arm64, require_provenance)

    def test_observed_mixed_receipts_preserve_attestation(self):
        self.verify()

    def test_two_single_manifests(self):
        self.records[INDEX]["raw"]["manifests"] = [
            item for item in self.records[INDEX]["raw"]["manifests"]
            if item.get("platform", {}).get("os") == "linux"
        ]
        self.verify(amd64=AMD_IMAGE)

    def test_both_receipts_can_include_attestations(self):
        receipt = "sha256:" + "f" * 64
        # Locate the arm image independently of the observed descriptor order.
        image = next(item for item in self.records[INDEX]["raw"]["manifests"] if item["digest"] == ARM_IMAGE)
        attestation = copy.deepcopy(self.records[AMD_RECEIPT]["raw"]["manifests"][1])
        attestation["digest"] = "sha256:" + "9" * 64
        attestation["annotations"][VERIFIER.REFERENCE_DIGEST] = ARM_IMAGE
        self.records[receipt] = {"raw": {"schemaVersion": 2, "mediaType": "application/vnd.oci.image.index.v1+json", "manifests": [image, attestation]}}
        self.records[INDEX]["raw"]["manifests"].append(attestation)
        self.verify(arm64=receipt)
        for digest in (AMD_RECEIPT, receipt):
            self.records[digest]["Provenance"] = {"SLSA": {"buildType": "fixture"}}
        self.verify(arm64=receipt, require_provenance=True)

    def test_publishing_rejects_the_observed_missing_arm64_provenance(self):
        self.records[AMD_RECEIPT]["Provenance"] = {"SLSA": {"buildType": "fixture"}}
        with self.assertRaisesRegex(ValueError, "missing arm64 provenance"):
            self.verify(require_provenance=True)

    def test_publishing_rejects_an_attestation_without_slsa(self):
        self.records[AMD_RECEIPT]["Provenance"] = {"SPDX": {"version": "fixture"}}
        with self.assertRaisesRegex(ValueError, "missing amd64 SLSA"):
            self.verify(require_provenance=True)

    def test_descriptor_order_does_not_matter(self):
        self.records[INDEX]["raw"]["manifests"].reverse()
        self.verify()

    def test_rejects_changed_combined_descriptors(self):
        original = copy.deepcopy(self.records)
        for change in ("missing attestation", "extra", "duplicate", "digest", "platform", "size", "binding", "media type"):
            with self.subTest(change=change):
                self.records = copy.deepcopy(original)
                children = self.records[INDEX]["raw"]["manifests"]
                image = next(item for item in children if item["digest"] == AMD_IMAGE)
                attestation = next(item for item in children if "annotations" in item)
                if change == "missing attestation":
                    children.remove(attestation)
                elif change in ("extra", "duplicate"):
                    extra = copy.deepcopy(image)
                    if change == "extra":
                        extra["digest"] = "sha256:" + "a" * 64
                    children.append(extra)
                elif change == "digest":
                    image["digest"] = "sha256:" + "a" * 64
                elif change == "platform":
                    image["platform"]["architecture"] = "arm64"
                elif change == "size":
                    image["size"] += 1
                elif change == "binding":
                    attestation["annotations"][VERIFIER.REFERENCE_DIGEST] = ARM_IMAGE
                else:
                    image["mediaType"] = "application/unknown"
                with self.assertRaises(ValueError):
                    self.verify()

    def test_rejects_unbound_or_unknown_source_extras(self):
        original = copy.deepcopy(self.records)
        for change in ("binding", "type", "platform", "duplicate", "extra image", "nested index"):
            with self.subTest(change=change):
                self.records = copy.deepcopy(original)
                children = self.records[AMD_RECEIPT]["raw"]["manifests"]
                attestation = children[1]
                if change == "binding":
                    attestation["annotations"][VERIFIER.REFERENCE_DIGEST] = ARM_IMAGE
                elif change == "type":
                    attestation["annotations"][VERIFIER.REFERENCE_TYPE] = "unknown"
                elif change == "platform":
                    attestation["platform"]["os"] = "linux"
                elif change == "duplicate":
                    children.append(copy.deepcopy(attestation))
                elif change == "extra image":
                    children.append(copy.deepcopy(children[0]))
                else:
                    children[0]["mediaType"] = "application/vnd.oci.image.index.v1+json"
                # Keep the final index equally malformed: equality alone must not accept it.
                arm = next(item for item in self.records[INDEX]["raw"]["manifests"] if item["digest"] == ARM_IMAGE)
                self.records[INDEX]["raw"]["manifests"] = copy.deepcopy(children) + [arm]
                with self.assertRaises(ValueError):
                    self.verify()

    def test_rejects_false_platform_claims(self):
        for digest in (AMD_IMAGE, ARM_IMAGE):
            with self.subTest(digest=digest):
                self.setUp()
                self.records[digest]["Image"]["architecture"] = "riscv64"
                with self.assertRaises(ValueError):
                    self.verify()

    def test_rejects_wrong_receipt_descriptor(self):
        self.records[ARM_IMAGE]["Manifest"]["digest"] = AMD_IMAGE
        with self.assertRaises(ValueError):
            self.verify()

    def test_rejects_unknown_manifest_type(self):
        self.records[ARM_IMAGE]["raw"]["mediaType"] = "application/unknown"
        with self.assertRaises(ValueError):
            self.verify()

    def test_rejects_malformed_receipt_digest(self):
        with self.assertRaises(ValueError):
            self.verify(amd64="latest")


class ImageArchiveTests(unittest.TestCase):
    def make_archive(self, path, architecture="amd64", provenance=True,
                     predicate="https://slsa.dev/provenance/v1", wrong_subject=False,
                     corrupt=False, extra_reference=False):
        blobs = {}

        def blob(document, media_type):
            data = json.dumps(document, sort_keys=True).encode()
            digest = "sha256:" + hashlib.sha256(data).hexdigest()
            blobs["blobs/sha256/" + digest.removeprefix("sha256:")] = data
            return {"digest": digest, "size": len(data), "mediaType": media_type}

        image_type = "application/vnd.oci.image.manifest.v1+json"
        index_type = "application/vnd.oci.image.index.v1+json"
        config = blob({"os": "linux", "architecture": architecture}, "application/vnd.oci.image.config.v1+json")
        image = blob({"schemaVersion": 2, "mediaType": image_type, "config": config, "layers": []}, image_type)
        image["platform"] = {"os": "linux", "architecture": architecture}
        reference = image
        if provenance:
            subject = "0" * 64 if wrong_subject else image["digest"].removeprefix("sha256:")
            statement = blob({"_type": "https://in-toto.io/Statement/v1", "predicateType": predicate,
                              "subject": [{"digest": {"sha256": subject}}],
                              "predicate": {"buildDefinition": {"buildType": "fixture"}}},
                             "application/vnd.in-toto+json")
            statement["annotations"] = {"in-toto.io/predicate-type": predicate}
            attestation = blob({"schemaVersion": 2, "mediaType": image_type, "config": config,
                                "layers": [statement]}, image_type)
            attestation["platform"] = {"os": "unknown", "architecture": "unknown"}
            attestation["annotations"] = {VERIFIER.REFERENCE_TYPE: "attestation-manifest", VERIFIER.REFERENCE_DIGEST: image["digest"]}
            reference = blob({"schemaVersion": 2, "mediaType": index_type,
                              "manifests": [image, attestation]}, index_type)
            if corrupt:
                blobs["blobs/sha256/" + statement["digest"].removeprefix("sha256:")] += b" "
        references = [reference, reference] if extra_reference else [reference]
        blobs["index.json"] = json.dumps({"schemaVersion": 2, "mediaType": index_type,
                                          "manifests": references}).encode()
        with tarfile.open(path, "w:gz") as archive:
            for name, data in blobs.items():
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))

    def test_saved_images_require_bound_provenance_on_both_architectures(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "image.tar.gz"
            for architecture in ("amd64", "arm64"):
                with self.subTest(architecture=architecture):
                    self.make_archive(path, architecture=architecture)
                    VERIFIER.verify_archive(path, architecture)

    def test_saved_images_reject_missing_or_corrupt_evidence(self):
        cases = [
            ({"provenance": False}, "bare image"),
            ({"predicate": "https://spdx.dev/Document"}, "SLSA provenance"),
            ({"wrong_subject": True}, "subject mismatch"),
            ({"corrupt": True}, "blob digest mismatch"),
            ({"extra_reference": True}, "exactly one image reference"),
            ({"architecture": "arm64"}, "platform mismatch"),
        ]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "image.tar.gz"
            for options, error in cases:
                with self.subTest(options=options):
                    self.make_archive(path, **options)
                    with self.assertRaisesRegex(ValueError, error):
                        VERIFIER.verify_archive(path, "amd64")


if __name__ == "__main__":
    unittest.main()
