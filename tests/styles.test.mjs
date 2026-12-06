import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("all referenced theme properties have a declaration", async () => {
  const css = await readFile(
    new URL("../dist/style.css", import.meta.url),
    "utf8",
  );
  const names = new Set(
    Array.from(css.matchAll(/(--[\w-]+)\s*:/g), (match) => match[1]),
  );
  for (const [, name] of css.matchAll(/var\((--[\w-]+)\b/g)) {
    assert.ok(names.has(name), "Missing CSS property " + name);
  }
});
