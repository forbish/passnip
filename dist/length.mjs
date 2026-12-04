export const minLength = 1;
export const maxLength = 32768;

const stepsPerDoubling = 100;
export const sliderMax = lengthToSlider(maxLength);

export function normalizeLength(length) {
  return Math.min(maxLength, Math.max(minLength, Math.round(length)));
}

export function lengthToSlider(length) {
  return Math.round(stepsPerDoubling * Math.log2(length / minLength));
}

export function sliderToLength(position) {
  const octave = Math.floor(position / stepsPerDoubling);
  const withinOctave = position % stepsPerDoubling;
  const base = minLength * 2 ** octave;

  // Give powers of two and their 1.5× neighbors a small target area,
  // while keeping the rest of the slider continuous on a log scale.
  if (withinOctave <= 3) return base;
  if (withinOctave >= 97) return base * 2;
  if (Math.abs(withinOctave - 58) <= 3) return normalizeLength(base * 1.5);
  return normalizeLength(minLength * 2 ** (position / stepsPerDoubling));
}
