import { test } from "node:test";
import assert from "node:assert/strict";

const load = () => import("../dist/generator.mjs");

test("symbol modes share the same alphabet between generation and strength", async () => {
  const { defaults, alphabetGroups, generate, estimatePasswordBits } =
    await load();
  assert.equal(defaults.symbols, "common");
  for (const [symbols, alphabet] of [
    ["common", "!@#$%*_+-="],
    ["extended", "!@#$%^&*()-_=+[]{};:,.?/|~"],
  ]) {
    const options = {
      ...defaults,
      upper: false,
      lower: false,
      digits: false,
      symbols,
    };
    assert.deepEqual(alphabetGroups(options), [[...alphabet]]);
    assert.ok(
      [...generate(options)].every((character) => alphabet.includes(character)),
    );
    assert.equal(
      estimatePasswordBits(options),
      options.length * Math.log2(alphabet.length),
    );
  }
  assert.deepEqual(
    alphabetGroups({ ...defaults, symbols: "off" }).map(
      (group) => group.length,
    ),
    [26, 26, 10],
  );
});

test("rejects the incomplete interval before mapping a random word", async () => {
  const { randomIndex } = await load();
  const draws = [4294967295, 4];
  assert.equal(
    randomIndex(3, () => draws.shift()),
    1,
  );
  assert.equal(draws.length, 0);
});

test("supports length boundaries and all selected classes", async () => {
  const { generate, defaults } = await load();
  for (const length of [8, 32, 256, 32768]) {
    const value = generate({ ...defaults, length, symbols: true });
    assert.equal(value.length, length);
    for (const group of [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/]) {
      assert.ok(group.test(value));
    }
  }
});

test("deduplicates custom code points and excludes ambiguous characters", async () => {
  const { generate, alphabetGroups, defaults } = await load();
  const options = {
    ...defaults,
    customEnabled: true,
    custom: "I0l🟢🟢Z",
    exclude: true,
  };
  assert.deepEqual(alphabetGroups(options), [["🟢", "Z"]]);
  assert.ok(/^[🟢Z]{32}$/u.test(generate(options)));
});

test("rejects unusable settings", async () => {
  const { generate, defaults } = await load();
  for (const patch of [
    { length: 0 },
    { length: 32769 },
    { length: 8.1 },
    { customEnabled: true, custom: "aaa" },
    { upper: false, lower: false, digits: false, symbols: false },
  ]) {
    assert.throws(() => generate({ ...defaults, ...patch }));
  }
});

test("short values use the selected alphabet when every class cannot fit", async () => {
  const { generate, estimatePasswordBits, defaults } = await load();
  for (const length of [1, 2]) {
    const options = { ...defaults, length, symbols: "off" };
    assert.match(
      generate(options),
      new RegExp("^[A-Za-z0-9]{" + length + "}$"),
    );
    assert.equal(estimatePasswordBits(options), length * Math.log2(62));
  }
  const options = { ...defaults, length: 2, upper: false, symbols: "off" };
  assert.match(generate(options), /^(?:[a-z][0-9]|[0-9][a-z])$/);
  assert.ok(
    Math.abs(estimatePasswordBits(options) - Math.log2(2 * 26 * 10)) < 1e-10,
  );
});

test("presets constrain length and alphabet independently of password preferences", async () => {
  const { generate, generationOptions, defaults } = await load();
  assert.ok(
    /^[A-Za-z0-9]{32}$/.test(generate({ ...defaults, symbols: "off" })),
  );
  for (const [type, pattern] of [
    ["pin", /^[0-9]{8}$/],
    ["hex", /^[0-9a-f]{32}$/],
  ]) {
    assert.ok(
      pattern.test(
        generate(
          generationOptions({ ...defaults, type, length: 256, exclude: true }),
        ),
      ),
    );
  }
});

test("PINs support arbitrary digit counts without inheriting password restrictions", async () => {
  const { generate, generationOptions, defaults } = await load();
  for (const pinLength of [1, 4, 12, 32768]) {
    const settings = generationOptions({
      ...defaults,
      type: "pin",
      pinLength,
      exclude: true,
    });
    assert.match(generate(settings), new RegExp("^[0-9]{" + pinLength + "}$"));
  }
});

test("Base64 secrets encode the requested random bytes with exact entropy", async () => {
  const { generate, generationOptions, estimatePasswordBits, defaults } =
    await load();
  for (const type of ["base64", "base64url"]) {
    for (const tokenBytes of [1, 2, 3, 32, 64, 32768]) {
      const settings = generationOptions({ ...defaults, type, tokenBytes });
      const value = generate(settings);
      const bytes = Buffer.from(value, type);
      assert.equal(bytes.length, tokenBytes);
      assert.equal(bytes.toString(type), value);
      assert.equal(settings.length, value.length);
      assert.equal(estimatePasswordBits(settings), tokenBytes * 8);
    }
  }
});

test("UUID/GUID produces a canonical random version 4 identifier", async () => {
  const { generate, generationOptions, defaults } = await load();
  const options = generationOptions({ ...defaults, type: "uuid", length: 8 });
  assert.equal(options.length, 36);
  const format =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.ok(format.test(generate(options)));
});

test("UUID wrappers change presentation without changing the underlying identifier format", async () => {
  const { generate, generationOptions, defaults } = await load();
  for (const wrapper of ["<>", "[]", "{}"]) {
    const options = generationOptions({
      ...defaults,
      type: "uuid",
      uuidWrapper: wrapper,
    });
    const value = generate(options);
    assert.equal(options.length, 38);
    assert.equal(value.length, options.length);
    assert.equal(value[0] + value.at(-1), wrapper);
    assert.match(
      value.slice(1, -1),
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    );
  }
  const invalid = generationOptions({
    ...defaults,
    type: "uuid",
    uuidWrapper: "a",
  });
  assert.equal(generate(invalid).length, 36);
});

test("strength counts only passwords the selected generator can produce", async () => {
  const { estimatePasswordBits, defaults } = await load();
  assert.equal(
    estimatePasswordBits({ ...defaults, customEnabled: true, custom: "aabb" }),
    32,
  );
  assert.equal(
    estimatePasswordBits({
      ...defaults,
      customEnabled: true,
      custom: "O0a",
      exclude: true,
    }),
    null,
  );
  assert.equal(
    estimatePasswordBits({
      ...defaults,
      upper: false,
      lower: false,
      digits: false,
      symbols: "off",
    }),
    null,
  );

  const bits = estimatePasswordBits({
    ...defaults,
    length: 8,
    digits: false,
    symbols: "off",
  });
  const expected = Math.log2(52 ** 8 - 2 * 26 ** 8);
  assert.ok(Math.abs(bits - expected) < 1e-10);
});
