import {
  defaults,
  estimatePasswordBits,
  generate,
  generationOptions,
  normalizeUuidWrapper,
  normalizeSymbols,
  symbolCharacters,
  isValueType,
} from "./generator.mjs";

import {
  lengthToSlider,
  maxLength,
  minLength,
  normalizeLength,
  sliderMax,
  sliderToLength,
} from "./length.mjs";

const preferenceKey = "blind-password.preferences.v1";
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const byId = (id) => document.getElementById(id);
const backgroundButton = byId("background-mode");
const slider = byId("length-slider");
const number = byId("length-number");
const custom = byId("custom");
const type = byId("value-type");
const uuidWrapper = byId("uuid-wrapper");
const output = byId("placeholder");
const outputHeading = byId("password-heading");
const revealButton = byId("reveal");
const generateButton = byId("generate");
const copyButton = byId("copy");
const status = byId("status");
const strength = byId("strength");
const saveSettings = byId("save-settings");
const characterSwitches = ["upper", "lower", "digits"];
const savedSwitches = [...characterSwitches, "exclude", "revealed"];
const savedLengths = ["length", "pinLength", "tokenBytes"];
const savedFields = [
  ...savedSwitches,
  ...savedLengths,
  "backgroundMode",
  "type",
  "uuidWrapper",
  "symbols",
];
const switches = [...characterSwitches, "exclude", "customEnabled"];
const options = { ...defaults };
const valueLabels = {
  alphanumeric: "Password",
  pin: "PIN",
  hex: "Hex value",
  base64: "Base64 secret",
  base64url: "Base64url secret",
  uuid: "UUID / GUID",
};

let current = null;
let currentLength = 0;
let tooltipTimer;
let clipboardPending = false;
let copySequence = 0;
let generation = 0;

saveSettings.checked = false;
try {
  const saved = JSON.parse(localStorage.getItem(preferenceKey));
  const stored = saved?.saveSettings === true ? saved : null;
  saveSettings.checked = stored !== null;
  if (saved !== null && stored === null) localStorage.removeItem(preferenceKey);
  options.backgroundMode = ["light", "dark"].find(
    (mode) => mode === stored?.backgroundMode,
  );
  options.type =
    Object.keys(valueLabels).find((type) => type === stored?.type) ??
    defaults.type;
  options.uuidWrapper = normalizeUuidWrapper(stored?.uuidWrapper);
  options.symbols = normalizeSymbols(stored?.symbols);
  for (const key of savedSwitches) {
    if (typeof stored?.[key] === "boolean") options[key] = stored[key] === true;
  }
  for (const key of savedLengths) {
    if (
      Number.isInteger(stored?.[key]) &&
      stored[key] >= minLength &&
      stored[key] <= maxLength
    ) {
      options[key] = normalizeLength(stored[key]);
    }
  }
  if (stored && ("custom" in stored || "customEnabled" in stored))
    saveOptions();
} catch {
  // Generation works without local storage.
}

function clearSavedOptions() {
  try {
    localStorage.removeItem(preferenceKey);
  } catch {
    // Generation still works if storage is blocked.
  }
}

function saveOptions(enable = false) {
  if (!saveSettings.checked) return;
  try {
    // Another tab can revoke consent before its storage event arrives here.
    if (
      !enable &&
      JSON.parse(localStorage.getItem(preferenceKey))?.saveSettings !== true
    ) {
      saveSettings.checked = false;
      return;
    }
    const preferences = { saveSettings: true };
    for (const key of savedFields) preferences[key] = options[key];
    localStorage.setItem(preferenceKey, JSON.stringify(preferences));
  } catch {
    saveSettings.checked = false;
    clearSavedOptions();
  }
}

saveSettings.addEventListener("change", () => {
  if (saveSettings.checked) saveOptions(true);
  else clearSavedOptions();
});

window.addEventListener("storage", (event) => {
  if (
    event.storageArea === localStorage &&
    (event.key === null ||
      (event.key === preferenceKey && event.newValue === null))
  ) {
    saveSettings.checked = false;
  }
});

function labelIcon(button, label, tooltip = label) {
  button.setAttribute("aria-label", label);
  button.dataset.tooltip = tooltip;
}

function activeBackground() {
  return options.backgroundMode ?? (systemDark.matches ? "dark" : "light");
}

function renderBackground() {
  const mode = activeBackground();
  const label =
    mode === "dark"
      ? "Dark background. Switch to light."
      : "Light background. Switch to dark.";
  document.documentElement.dataset.background = mode;
  labelIcon(
    backgroundButton,
    label,
    mode === "dark" ? "Switch to light mode" : "Switch to dark mode",
  );
}

backgroundButton.addEventListener("click", () => {
  options.backgroundMode = activeBackground() === "light" ? "dark" : "light";
  renderBackground();
  saveOptions();
});
if (systemDark.addEventListener)
  systemDark.addEventListener("change", renderBackground);
else systemDark.addListener(renderBackground);

function renderOutput() {
  const revealed = options.revealed && current !== null;
  const length = currentLength || generationOptions(options).length;
  const label = valueLabels[options.type];
  outputHeading.textContent = label;
  // Keep more mask characters than the capped layout can show. CSS clips them to one line.
  output.textContent = revealed ? current : "*".repeat(Math.min(length, 256));
  output.setAttribute("aria-hidden", String(!revealed));
  labelIcon(revealButton, (revealed ? "Hide " : "Show ") + label.toLowerCase());
  revealButton.toggleAttribute("data-revealed", revealed);
  labelIcon(copyButton, "Copy " + label.toLowerCase());
  type.disabled = uuidWrapper.disabled = clipboardPending;
  generateButton.disabled = clipboardPending;
  copyButton.disabled = !currentLength || clipboardPending;
  revealButton.disabled = !currentLength;
}

function regenerate() {
  generation++;
  current = null;
  currentLength = 0;
  status.textContent = "";
  try {
    const settings = generationOptions(options);
    current = generate(settings);
    currentLength = settings.length;
  } catch (error) {
    status.textContent =
      error instanceof RangeError
        ? error.message
        : "Secure generation is unavailable.";
  }
  renderOutput();
}

function renderOptions() {
  type.value = options.type;
  uuidWrapper.value = options.uuidWrapper;
  byId("uuid-format").hidden = options.type !== "uuid";
  byId("modifiers").hidden = options.type !== "alphanumeric";
  const editableLength = !["uuid", "hex"].includes(options.type);
  byId("length-field").hidden = byId("length-control").hidden = !editableLength;
  slider.value = lengthToSlider(selectedLength());
  renderLength();
  for (const key of switches) byId(key).checked = options[key];
  byId("symbols").value = options.symbols;
  byId("symbols-help").textContent =
    [...symbolCharacters(options.symbols)].join(" ") || "No symbols";
  for (const key of [...characterSwitches, "symbols"]) {
    byId(key).disabled = options.customEnabled;
    if (key !== "symbols")
      byId(key + "-field").hidden = options.type !== "alphanumeric";
  }
  byId("custom-field").hidden = !options.customEnabled;
}

function renderStrength() {
  const bits =
    options.type === "uuid"
      ? 122
      : estimatePasswordBits(generationOptions(options));
  const score = bits === null ? null : Math.floor(bits);
  const rating =
    score === null
      ? "Unavailable"
      : score < 40
        ? "Weak"
        : score < 64
          ? "Fair"
          : "Strong";
  strength.dataset.rating = rating.toLowerCase();
  strength.dataset.tooltip =
    score === null
      ? "Choose a usable character set."
      : rating + ": about " + score + " bits of entropy.";
  strength.setAttribute("aria-label", "Strength. " + strength.dataset.tooltip);
}

function lengthKey() {
  return options.type === "pin"
    ? "pinLength"
    : options.type === "base64" || options.type === "base64url"
      ? "tokenBytes"
      : "length";
}

function selectedLength() {
  return options[lengthKey()];
}

function applySettings() {
  regenerate();
  saveOptions();
}

function renderLength() {
  const unit = lengthKey() === "tokenBytes" ? "bytes" : "characters";
  byId("length-label").textContent = unit === "bytes" ? "Bytes" : "Length";
  number.value = selectedLength();
  slider.setAttribute(
    "aria-label",
    unit === "bytes" ? "Secret bytes" : "Value length",
  );
  slider.setAttribute("aria-valuetext", selectedLength() + " " + unit);
  renderStrength();
}

function setExactLength(commit = false) {
  const value = number.valueAsNumber;
  if (
    !commit &&
    (!Number.isInteger(value) || value < minLength || value > maxLength)
  )
    return;
  const previous = selectedLength();
  if (Number.isFinite(value)) options[lengthKey()] = normalizeLength(value);
  slider.value = lengthToSlider(selectedLength());
  renderLength();
  if (selectedLength() !== previous) applySettings();
}

type.addEventListener("change", () => {
  if (!isValueType(type.value)) return;
  options.type = type.value;
  renderOptions();
  applySettings();
});
uuidWrapper.addEventListener("change", () => {
  options.uuidWrapper = normalizeUuidWrapper(uuidWrapper.value);
  applySettings();
});
slider.addEventListener("input", () => {
  options[lengthKey()] = sliderToLength(slider.valueAsNumber);
  renderLength();
  applySettings();
});
slider.addEventListener("change", () => saveOptions());
// Number inputs accept exponent notation; lengths use decimal digits only.
number.addEventListener("beforeinput", (event) => {
  if (event.data && /\D/.test(event.data)) event.preventDefault();
});
number.addEventListener("paste", (event) => {
  if (/\D/.test(event.clipboardData.getData("text"))) event.preventDefault();
});
number.addEventListener("input", () => setExactLength());
number.addEventListener("change", () => setExactLength(true));
number.addEventListener("keydown", (event) => {
  if (event.key === "Enter") setExactLength(true);
});
for (const key of switches) {
  byId(key).addEventListener("change", (event) => {
    options[key] = event.target.checked;
    renderOptions();
    applySettings();
  });
}
byId("symbols").addEventListener("change", (event) => {
  options.symbols = normalizeSymbols(event.target.value);
  renderOptions();
  applySettings();
});
custom.value = options.custom;
custom.addEventListener("input", () => {
  options.custom = custom.value;
  renderStrength();
  applySettings();
});

async function copyCurrent() {
  const sequence = ++copySequence;
  const copiedGeneration = generation;
  clipboardPending = true;
  renderOutput();
  status.textContent = "Copying…";
  try {
    // Keep the native Clipboard API call inside the button's user gesture.
    await navigator.clipboard.writeText(current);
    if (sequence === copySequence && copiedGeneration === generation)
      status.textContent = "Copied to clipboard.";
  } catch {
    if (sequence === copySequence && copiedGeneration === generation)
      status.textContent = "Clipboard unavailable. Try Copy again.";
  } finally {
    if (sequence === copySequence) {
      clipboardPending = false;
      renderOutput();
    }
  }
}

generateButton.addEventListener("click", regenerate);
copyButton.addEventListener("click", () => {
  if (current !== null && !clipboardPending) void copyCurrent();
});
revealButton.addEventListener("click", () => {
  if (!current) return;
  options.revealed = !options.revealed;
  renderOutput();
  saveOptions();
});

function closeStrength() {
  clearTimeout(tooltipTimer);
  strength.dataset.open = "false";
}

strength.addEventListener("click", () => {
  const open = strength.dataset.open !== "true";
  closeStrength();
  strength.dataset.open = String(open);
  if (open) tooltipTimer = setTimeout(closeStrength, 7000);
});
strength.addEventListener("blur", closeStrength);
strength.addEventListener("focus", () => {
  delete strength.dataset.open;
});
strength.addEventListener("pointerenter", () => {
  delete strength.dataset.open;
});
strength.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeStrength();
});

window.addEventListener("pagehide", () => {
  closeStrength();
  current = null;
  currentLength = 0;
  clipboardPending = false;
  copySequence++;
  status.textContent = "";
  renderOutput();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) regenerate();
});

renderBackground();
number.min = minLength;
number.max = maxLength;
slider.max = sliderMax;
renderOptions();
regenerate();
