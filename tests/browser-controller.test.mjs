import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import {
  defaults,
  estimatePasswordBits,
  generationOptions,
  normalizeUuidWrapper,
  normalizeSymbols,
  symbolCharacters,
  isValueType,
} from "../dist/generator.mjs";

import {
  lengthToSlider,
  maxLength,
  minLength,
  normalizeLength,
  sliderMax,
  sliderToLength,
} from "../dist/length.mjs";

const source = await readFile(
  new URL("../dist/app.mjs", import.meta.url),
  "utf8",
);
const synthetic = "Synthetic-test-credential-42!";
const flush = () => new Promise((resolve) => setImmediate(resolve));

function mount(initial, clipboard, dark = false) {
  const nodes = new Map();
  const events = new Map();
  const root = { dataset: {} };
  const media = {
    matches: dark,
    addEventListener: (type, listener) => events.set("media:" + type, listener),
  };
  let stored = initial;
  let count = 0;
  let timeout;
  const credential = (number) => synthetic + number;
  function byId(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        dataset: {},
        setAttribute(name, value) {
          this[name] = value;
        },
        toggleAttribute(name, value) {
          this[name] = value;
        },
        addEventListener(type, listener) {
          events.set(id + ":" + type, listener);
        },
      });
    return nodes.get(id);
  }

  const storage = {
    getItem: () => stored,
    setItem: (_, value) => {
      stored = value;
    },
    removeItem: () => {
      stored = null;
    },
  };
  runInNewContext(source.replace(/^import [^;]+;\r?\n/gm, ""), {
    defaults,
    estimatePasswordBits,
    generationOptions,
    normalizeUuidWrapper,
    normalizeSymbols,
    symbolCharacters,
    isValueType,
    lengthToSlider,
    maxLength,
    minLength,
    normalizeLength,
    sliderMax,
    sliderToLength,
    generate: () => credential(++count),
    setTimeout(callback, delay) {
      timeout = { callback, delay };
    },
    clearTimeout() {
      timeout = undefined;
    },
    document: {
      documentElement: root,
      getElementById: byId,
      addEventListener: (type, listener) => events.set(type, listener),
    },
    navigator: { clipboard },
    localStorage: storage,
    window: {
      matchMedia: () => media,
      addEventListener: (type, listener) => events.set(type, listener),
    },
  });
  return {
    root,
    media,
    storage,
    node: byId,
    stored: () => stored,
    count: () => count,
    credential,
    timeout: () => timeout,
    act: (type, event) => events.get(type)(event),
    optIn: () => {
      byId("save-settings").checked = true;
      events.get("save-settings:change")();
    },
    containsSecret: () =>
      JSON.stringify([...nodes]).includes(synthetic) ||
      stored?.includes(synthetic),
  };
}

test("generates on load, copies on demand, and regenerates without copying", async () => {
  const writes = [];
  const app = mount(null, {
    writeText: async (text) => {
      writes.push(text);
    },
  });
  assert.equal(app.count(), 1);
  assert.equal(app.node("copy").disabled, false);
  assert.deepEqual(writes, []);
  assert.ok(!app.containsSecret());
  app.act("copy:click");
  assert.deepEqual(writes, [app.credential(1)]);
  await flush();
  assert.equal(app.node("status").textContent, "Copied to clipboard.");
  app.act("copy:click");
  await flush();
  assert.deepEqual(writes, [app.credential(1), app.credential(1)]);
  app.act("generate:click");
  assert.equal(app.count(), 2);
  assert.equal(writes.length, 2);
  assert.ok(!app.containsSecret());
});

test("symbol modes default to Common, migrate saved booleans and persist changes", () => {
  for (const [stored, expected] of [
    [undefined, "common"],
    [false, "off"],
    [true, "extended"],
    ["extended", "extended"],
    ["invalid", "common"],
    [["off"], "common"],
  ]) {
    const app = mount(JSON.stringify({ saveSettings: true, symbols: stored }));
    assert.equal(app.node("symbols").value, expected);
    assert.equal(
      app.node("symbols-help").textContent,
      [...symbolCharacters(expected)].join(" ") || "No symbols",
    );
  }
  const app = mount(null);
  app.optIn();
  for (const mode of ["off", "common", "extended"]) {
    const previous = app.count();
    app.node("symbols").value = mode;
    app.act("symbols:change", { target: { value: mode } });
    assert.equal(app.count(), previous + 1);
    assert.equal(
      app.node("symbols-help").textContent,
      [...symbolCharacters(mode)].join(" ") || "No symbols",
    );
    assert.equal(JSON.parse(app.stored()).symbols, mode);
    assert.equal(mount(app.stored()).node("symbols").value, mode);
  }
  app.act("customEnabled:change", { target: { checked: true } });
  assert.equal(app.node("symbols").disabled, true);
});

test("visibility stays selected across regeneration and clears the value on page hide", () => {
  const app = mount(null, undefined);
  app.act("reveal:click");
  assert.equal(app.node("placeholder").textContent, app.credential(1));
  assert.equal(app.node("placeholder")["aria-hidden"], "false");
  app.act("generate:click");
  assert.equal(app.node("placeholder").textContent, app.credential(2));
  assert.equal(app.stored(), null);
  app.act("pagehide");
  assert.ok(!app.containsSecret());
  assert.equal(app.node("copy").disabled, true);
  app.act("pageshow", { persisted: true });
  assert.equal(app.node("placeholder").textContent, app.credential(3));
  app.act("reveal:click");
  assert.ok(!app.containsSecret());
});

test("switching preset replaces the value, keeps visibility, and restores modifiers on return", () => {
  const app = mount(null, undefined);
  app.act("reveal:click");
  app.node("value-type").value = "pin";
  app.act("value-type:change");
  assert.equal(app.node("modifiers").hidden, true);
  for (const key of ["upper", "lower", "digits"])
    assert.equal(app.node(key + "-field").hidden, true);
  assert.equal(app.node("placeholder").textContent, app.credential(2));
  assert.equal(app.count(), 2);
  app.node("value-type").value = "alphanumeric";
  app.act("value-type:change");
  assert.equal(app.node("modifiers").hidden, false);
  for (const key of ["upper", "lower", "digits"])
    assert.equal(app.node(key + "-field").hidden, false);
});

test("clipboard denial or absence leaves an invisible, retryable credential", async () => {
  for (const clipboard of [
    undefined,
    {
      writeText: async () => {
        throw new Error(synthetic);
      },
    },
  ]) {
    const app = mount(null, clipboard);
    app.act("copy:click");
    await flush();
    assert.equal(
      app.node("status").textContent,
      "Clipboard unavailable. Try Copy again.",
    );
    assert.equal(app.node("copy").disabled, false);
    assert.ok(!app.containsSecret());
  }
});

test("persists normalized length and restores options without restoring a credential", () => {
  const app = mount(null, undefined);
  app.optIn();
  app.node("length-number").valueAsNumber = 12345;
  app.act("length-number:change");
  const restored = mount(app.stored(), undefined);
  assert.equal(restored.node("length-number").value, 12345);
  assert.equal(restored.count(), 1);
  assert.ok(!restored.containsSecret());
});

test("ignores stored preset names that are not strings", () => {
  const app = mount(
    JSON.stringify({ type: ["pin"], length: 64, saveSettings: true }),
    undefined,
  );
  assert.equal(app.node("value-type").value, "alphanumeric");
  assert.equal(app.node("modifiers").hidden, false);
  assert.equal(app.node("placeholder").textContent, "*".repeat(64));
});

test("slider reports a snapped length without resetting the dragged position", () => {
  const app = mount(null, undefined);
  app.optIn();
  const slider = app.node("length-slider");
  slider.valueAsNumber = lengthToSlider(96) + 2;
  slider.value = slider.valueAsNumber;
  app.act("length-slider:input");
  assert.equal(app.count(), 2);
  assert.equal(app.node("placeholder").textContent, "*".repeat(96));
  assert.equal(slider.value, slider.valueAsNumber);
  assert.equal(slider["aria-valuetext"], "96 characters");
  assert.equal(app.node("length-number").value, 96);
  app.act("length-slider:change");
  app.act("generate:click");
  assert.equal(app.node("placeholder").textContent, "*".repeat(96));
  assert.equal(JSON.parse(app.stored()).length, 96);
});

test("UUID wrapping is selectable and persists without saving the generated value", () => {
  const app = mount(null, undefined);
  app.optIn();
  app.node("value-type").value = "uuid";
  app.act("value-type:change");
  assert.equal(app.node("uuid-format").hidden, false);
  app.node("uuid-wrapper").value = "[]";
  app.act("uuid-wrapper:change");
  assert.equal(app.node("placeholder").textContent, "*".repeat(38));
  assert.ok(!app.containsSecret());
  const restored = mount(app.stored(), undefined);
  assert.equal(restored.node("uuid-wrapper").value, "[]");
});

test("hidden mask leaves truncation to the layout and bounds long placeholders", () => {
  for (const [length, stars] of [
    [8, 8],
    [32, 32],
    [32768, 256],
  ]) {
    const app = mount(
      JSON.stringify({ length, saveSettings: true }),
      undefined,
    );
    assert.equal(app.node("placeholder").textContent, "*".repeat(stars));
    assert.equal(app.node("placeholder")["aria-hidden"], "true");
  }
});

test("strength and the current value follow length and custom settings immediately", () => {
  const app = mount(null, undefined);
  assert.equal(app.node("strength").dataset.rating, "strong");
  app.node("length-number").valueAsNumber = 8;
  app.act("length-number:change");
  assert.equal(app.node("strength").dataset.rating, "fair");
  app.act("customEnabled:change", { target: { checked: true } });
  assert.equal(app.node("strength").dataset.rating, "unavailable");
  app.node("custom").value = "ab";
  app.act("custom:input");
  assert.match(app.node("strength")["aria-label"], /Strength. Weak/);
  assert.equal(app.node("placeholder").textContent, "*".repeat(8));
  assert.equal(app.count(), 4);
  assert.ok(!app.containsSecret());
});

test("strength covers short values and every preset without revealing a credential", () => {
  const app = mount(null, undefined);
  app.node("length-number").valueAsNumber = 1;
  app.act("length-number:change");
  assert.equal(app.node("strength").dataset.rating, "weak");
  assert.match(app.node("strength").dataset.tooltip, /6 bits/);
  for (const [type, rating, bits] of [
    ["pin", "weak", 26],
    ["hex", "strong", 128],
    ["uuid", "strong", 122],
  ]) {
    app.node("value-type").value = type;
    app.act("value-type:change");
    assert.equal(app.node("strength").dataset.rating, rating);
    assert.match(
      app.node("strength").dataset.tooltip,
      new RegExp(bits + " bits"),
    );
  }
  assert.ok(!app.containsSecret());
});

test("background starts from the OS preference and toggles directly between light and dark", () => {
  const app = mount(
    JSON.stringify({ backgroundMode: "system" }),
    undefined,
    true,
  );
  assert.equal(app.root.dataset.background, "dark");
  app.media.matches = false;
  app.act("media:change");
  assert.equal(app.root.dataset.background, "light");
  app.act("background-mode:click");
  assert.equal(
    app.node("background-mode")["aria-label"],
    "Dark background. Switch to light.",
  );
  assert.equal(app.stored(), null);
  app.optIn();
  const restored = mount(app.stored(), undefined);
  assert.equal(restored.root.dataset.background, "dark");
  restored.act("background-mode:click");
  assert.equal(restored.root.dataset.background, "light");
  assert.ok(!restored.containsSecret());
});

test("saving is opt-in and turning it off clears settings without changing the current value", () => {
  const app = mount(JSON.stringify({ length: 12 }), undefined);
  assert.equal(app.node("save-settings").checked, false);
  assert.equal(app.node("length-number").value, 32);
  assert.equal(app.stored(), null);
  app.node("length-number").valueAsNumber = 24;
  app.act("length-number:change");
  app.act("generate:click");
  assert.equal(app.stored(), null);
  app.optIn();
  assert.equal(JSON.parse(app.stored()).length, 24);
  assert.ok(!app.containsSecret());
  app.node("save-settings").checked = false;
  app.act("save-settings:change");
  assert.equal(app.stored(), null);
  assert.equal(app.node("placeholder").textContent, "*".repeat(24));
});

test("an open tab cannot recreate preferences after another tab revokes consent", () => {
  const initial = JSON.stringify({ saveSettings: true, length: 24 });
  const app = mount(initial, undefined);
  app.storage.removeItem();
  app.node("length-number").valueAsNumber = 48;
  app.act("length-number:change");
  assert.equal(app.stored(), null);
  assert.equal(app.node("save-settings").checked, false);

  const notifiedTab = mount(initial, undefined);
  notifiedTab.storage.removeItem();
  notifiedTab.act("storage", {
    key: "blind-password.preferences.v1",
    newValue: null,
    storageArea: notifiedTab.storage,
  });
  assert.equal(notifiedTab.node("save-settings").checked, false);
});

test("saved preferences exclude custom characters and scrub legacy copies", () => {
  const app = mount(
    JSON.stringify({
      saveSettings: true,
      length: 24,
      customEnabled: true,
      custom: synthetic,
    }),
  );
  assert.equal(app.node("length-number").value, 24);
  assert.equal(app.node("customEnabled").checked, false);
  assert.equal(app.node("custom").value, "");
  assert.ok(!app.stored().includes(synthetic));

  app.act("customEnabled:change", { target: { checked: true } });
  app.node("custom").value = synthetic;
  app.act("custom:input");
  const saved = JSON.parse(app.stored());
  assert.equal(Object.hasOwn(saved, "custom"), false);
  assert.equal(Object.hasOwn(saved, "customEnabled"), false);
  assert.equal(saved.saveSettings, true);
});

test("visibility is saved only with consent and copying keeps it selected", async () => {
  const app = mount(null, { writeText: async () => {} });
  app.act("reveal:click");
  assert.equal(app.stored(), null);
  app.optIn();
  const saved = JSON.parse(app.stored());
  assert.equal(saved.revealed, true);
  assert.ok(!app.stored().includes(synthetic));
  const restored = mount(app.stored(), undefined);
  assert.equal(
    restored.node("placeholder").textContent,
    restored.credential(1),
  );
  app.act("copy:click");
  await flush();
  assert.equal(app.node("placeholder").textContent, app.credential(1));
  app.act("reveal:click");
  assert.equal(JSON.parse(app.stored()).revealed, false);
  assert.ok(
    !mount(JSON.stringify({ ...saved, saveSettings: false })).containsSecret(),
  );
});

test("strength tooltip opens on tap, dismisses on a second tap, and times out", () => {
  const app = mount(null);
  app.act("strength:click");
  assert.equal(app.node("strength").dataset.open, "true");
  assert.equal(app.timeout().delay, 7000);
  app.timeout().callback();
  assert.equal(app.node("strength").dataset.open, "false");
  app.act("strength:click");
  app.act("strength:click");
  assert.equal(app.node("strength").dataset.open, "false");
});

test("PIN length is editable, regenerates immediately, and survives saving", () => {
  const app = mount(null);
  app.node("value-type").value = "pin";
  app.act("value-type:change");
  assert.equal(app.node("length-field").hidden, false);
  assert.equal(app.node("length-number").value, 8);
  app.node("length-number").valueAsNumber = 4;
  app.act("length-number:change");
  assert.equal(app.node("placeholder").textContent, "****");
  assert.equal(app.count(), 3);
  app.optIn();
  assert.equal(mount(app.stored()).node("length-number").value, 4);
});

test("numeric input allows clearing and immediately generates for a valid replacement", () => {
  const app = mount(null);
  app.node("length-number").value = "";
  app.node("length-number").valueAsNumber = NaN;
  app.act("length-number:input");
  assert.equal(app.node("length-number").value, "");
  assert.equal(app.count(), 1);
  app.node("length-number").valueAsNumber = 24;
  app.act("length-number:input");
  assert.equal(app.node("placeholder").textContent, "*".repeat(24));
  assert.equal(app.count(), 2);
  app.act("length-number:change");
  assert.equal(app.count(), 2);
});

test("length entry rejects exponent notation, signs and decimal separators", () => {
  const app = mount(null);
  for (const event of ["beforeinput", "paste"]) {
    for (const text of ["e", "E", "1e3", "+", "-", ".", "1.5", "1,5"]) {
      let prevented = false;
      app.act("length-number:" + event, {
        data: text,
        clipboardData: { getData: () => text },
        preventDefault: () => {
          prevented = true;
        },
      });
      assert.equal(prevented, true, event + " must reject " + text);
    }
    for (const text of ["", "1", "32768"]) {
      app.act("length-number:" + event, {
        data: text,
        clipboardData: { getData: () => text },
        preventDefault: () =>
          assert.fail("Digits and deletion must remain usable"),
      });
    }
  }
});

test("a pending copy cannot report success for a value replaced by settings", async () => {
  let complete;
  const app = mount(null, {
    writeText: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  });
  app.act("copy:click");
  app.node("length-number").valueAsNumber = 24;
  app.act("length-number:change");
  complete();
  await flush();
  assert.equal(app.node("status").textContent, "");
  assert.equal(app.node("copy").disabled, false);
});

test("Base64 byte settings regenerate, report entropy, and restore with consent", () => {
  const app = mount(null);
  app.node("value-type").value = "base64url";
  app.act("value-type:change");
  assert.equal(app.node("length-label").textContent, "Bytes");
  assert.match(app.node("strength").dataset.tooltip, /256 bits/);
  app.node("length-number").valueAsNumber = 64;
  app.act("length-number:input");
  assert.equal(app.node("placeholder").textContent, "*".repeat(86));
  assert.match(app.node("strength").dataset.tooltip, /512 bits/);
  app.optIn();
  const restored = mount(app.stored());
  assert.equal(restored.node("value-type").value, "base64url");
  assert.equal(restored.node("length-number").value, 64);
});
