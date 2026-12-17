"""Regression fixtures from Passnip's failed GHCR publish on 2026-12-17."""

import copy
import importlib.util
import json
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

    def verify(self, amd64=AMD_RECEIPT, arm64=ARM_IMAGE):
        VERIFIER.verify(self.inspect, INDEX, amd64, arm64)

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


if __name__ == "__main__":
    unittest.main()
