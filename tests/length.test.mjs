import { test } from "node:test";
import assert from "node:assert/strict";

const load = () => import("../dist/length.mjs");

test("logarithmic scale doubles length at equal slider intervals", async () => {
  const { lengthToSlider, sliderToLength, maxLength, sliderMax } = await load();
  assert.equal(sliderToLength(0), 1);
  assert.equal(sliderToLength(sliderMax), maxLength);
  assert.equal(
    lengthToSlider(64) - lengthToSlider(32),
    lengthToSlider(32) - lengthToSlider(16),
  );
  for (let position = 1; position <= sliderMax; position++) {
    assert.ok(Number.isInteger(sliderToLength(position)));
    assert.ok(sliderToLength(position) >= sliderToLength(position - 1));
  }
});

test("snaps only near preferred positions and allows exact typed lengths", async () => {
  const { lengthToSlider, sliderToLength, normalizeLength } = await load();
  for (const length of [16, 48, 96, 1536, 24576]) {
    const position = lengthToSlider(length);
    assert.equal(sliderToLength(position - 2), length);
    assert.equal(sliderToLength(position + 2), length);
    assert.notEqual(sliderToLength(position + 9), length);
  }
  assert.equal(normalizeLength(12345), 12345);
});
