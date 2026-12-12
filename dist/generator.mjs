import { maxLength, minLength } from "./length.mjs";

export const defaults = Object.freeze({
  length: 32,
  upper: true,
  lower: true,
  digits: true,
  symbols: "common",
  pinLength: 8,
  tokenBytes: 32,
  revealed: false,
  type: "alphanumeric",
  uuidWrapper: "",
  exclude: false,
  customEnabled: false,
  custom: "",
});

// Standard pools are disjoint, and a custom alphabet replaces them entirely.
const classes = {
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lower: "abcdefghijklmnopqrstuvwxyz",
  digits: "0123456789",
};
const symbolSets = {
  common: "!@#$%*_+-=",
  extended: "!@#$%^&*()-_=+[]{};:,.?/|~",
};
const ambiguous = new Set("Il1|O0o");

export function normalizeSymbols(value) {
  if (value === true) return "extended";
  if (value === false) return "off";
  return (
    ["off", "common", "extended"].find((mode) => mode === value) ??
    defaults.symbols
  );
}

export function symbolCharacters(mode) {
  return symbolSets[normalizeSymbols(mode)] ?? "";
}

export function alphabetGroups(options) {
  const sets = options.customEnabled
    ? [options.custom]
    : Object.keys(classes)
        .filter((key) => options[key])
        .map((key) => classes[key]);
  const symbols = symbolCharacters(options.symbols);
  if (!options.customEnabled && symbols) sets.push(symbols);

  return sets.map((set) =>
    [...new Set(set)].filter(
      (character) =>
        !/[\p{C}\p{Z}]/u.test(character) &&
        (!options.exclude || !ambiguous.has(character)),
    ),
  );
}

export function estimatePasswordBits(options) {
  if (options.type === "base64" || options.type === "base64url")
    return options.byteLength * 8;
  const sizes = alphabetGroups(options).map((group) => group.length);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total < 2) return null;
  if (options.length < sizes.length) return options.length * Math.log2(total);

  // Character groups are disjoint. Inclusion–exclusion gives the fraction
  // of draws containing every required group without counting huge integers.
  let accepted = 0;
  for (let mask = 0; mask < 1 << sizes.length; mask++) {
    let remaining = total;
    let sign = 1;
    for (let index = 0; index < sizes.length; index++) {
      if (mask & (1 << index)) {
        remaining -= sizes[index];
        sign = -sign;
      }
    }
    accepted += sign * (remaining / total) ** options.length;
  }
  return options.length * Math.log2(total) + Math.log2(accepted);
}

export function randomIndex(size, next) {
  const limit = 2 ** 32 - (2 ** 32 % size);
  let word;
  do {
    word = next();
  } while (word >= limit);
  return word % size;
}

export function normalizeUuidWrapper(wrapper) {
  return ["<>", "[]", "{}"].find((allowed) => allowed === wrapper) ?? "";
}

function randomUuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  bytes.fill(0);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export function generate(options) {
  if (options.type === "uuid") {
    const wrapper = normalizeUuidWrapper(options.uuidWrapper);
    return wrapper.slice(0, 1) + randomUuid() + wrapper.slice(1);
  }

  const length = options.byteLength ?? options.length;
  if (!Number.isInteger(length) || length < minLength || length > maxLength) {
    throw new RangeError(
      "Choose a length from " + minLength + " to " + maxLength + ".",
    );
  }

  if (options.type === "base64" || options.type === "base64url") {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    try {
      const encoded = btoa(
        Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
      );
      return options.type === "base64"
        ? encoded
        : encoded.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    } finally {
      bytes.fill(0);
    }
  }

  const groups = alphabetGroups(options);
  const entries = groups.flatMap((group, index) => {
    const groupMask = 1 << index;
    return group.map((character) => [character, groupMask]);
  });

  if (entries.length < 2) {
    throw new RangeError(
      options.customEnabled
        ? "Enter at least two distinct usable characters."
        : "Turn on at least one character type.",
    );
  }

  // Batch long draws without approaching Web Crypto's per-call byte limit.
  const words = new Uint32Array(Math.min(Math.max(length, 64), 1024));
  let cursor = words.length;
  const next = () => {
    if (cursor === words.length) {
      crypto.getRandomValues(words);
      cursor = 0;
    }
    return words[cursor++];
  };

  // Reject whole candidates missing a selected class. Every accepted
  // sequence has equal probability because each input position is uniform.
  // Below the group count, sample the union: not every selected class can fit.
  const required = length < groups.length ? 0 : (1 << groups.length) - 1;
  try {
    for (;;) {
      let seen = 0;
      let value = "";
      for (let position = 0; position < length; position++) {
        const [character, group] = entries[randomIndex(entries.length, next)];
        value += character;
        seen |= group;
      }
      if ((seen & required) === required) return value;
    }
  } finally {
    words.fill(0);
  }
}

export const presets = Object.freeze({
  alphanumeric: null,
  base64: Object.freeze({ type: "base64" }),
  base64url: Object.freeze({ type: "base64url" }),
  uuid: Object.freeze({ type: "uuid", length: 36 }),
  pin: Object.freeze({ length: 8, customEnabled: true, custom: "0123456789" }),
  hex: Object.freeze({
    length: 32,
    customEnabled: true,
    custom: "0123456789abcdef",
  }),
});

export function isValueType(type) {
  return (
    typeof type === "string" &&
    Object.prototype.hasOwnProperty.call(presets, type)
  );
}

export function generationOptions(options) {
  if (!isValueType(options.type)) return options;
  const preset = presets[options.type];
  if (options.type === "base64" || options.type === "base64url") {
    const byteLength = options.tokenBytes;
    const length =
      options.type === "base64"
        ? 4 * Math.ceil(byteLength / 3)
        : Math.ceil((byteLength * 4) / 3);
    return { ...preset, byteLength, length };
  }
  if (options.type === "pin")
    return { ...preset, length: options.pinLength ?? preset.length };
  if (options.type !== "uuid") return preset ?? options;

  const uuidWrapper = normalizeUuidWrapper(options.uuidWrapper);
  return { ...preset, uuidWrapper, length: preset.length + uuidWrapper.length };
}
