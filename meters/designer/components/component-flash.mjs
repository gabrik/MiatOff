// SPDX-License-Identifier: GPL-3.0-or-later
export const flashRates = [1, 1.5, 3];
export const defaultFlash = {
  reading: "rpm",
  direction: "above",
  threshold: 6500,
  rate: 3,
  mode: "color",
  color: "#ff5b50",
};

// Use a shared clock at six steps per second so layers can change at the same boundaries.
// Disable animation when the operating system requests reduced motion.
export function flashPhase(now) {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? null
    : Math.floor((now * 6) / 1000) % 12;
}

export function flashPaint(rule, value, phase) {
  if (!rule || !Number.isFinite(value)) return null;
  const active =
    rule.direction === "above"
      ? value >= rule.threshold
      : value <= rule.threshold;
  if (!active) return null;
  if (phase === null) return rule.mode === "color" ? rule.color : null;
  const period = 6 / rule.rate;
  return phase % period < period / 2
    ? rule.mode === "color"
      ? rule.color
      : "off"
    : null;
}
