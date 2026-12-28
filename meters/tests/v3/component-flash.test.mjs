// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultFlash,
  flashPaint,
  flashPhase,
  flashRates,
} from "../../designer/components/component-flash.mjs";

test("alert rules use inclusive thresholds and ignore unavailable readings", () => {
  assert.equal(flashPaint(defaultFlash, 6499, 0), null);
  assert.equal(flashPaint(defaultFlash, 6500, 0), defaultFlash.color);
  assert.equal(flashPaint(defaultFlash, null, 0), null);
  const cold = { ...defaultFlash, direction: "below", threshold: 40 };
  assert.equal(flashPaint(cold, 40, 0), cold.color);
  assert.equal(flashPaint(cold, 41, 0), null);
});

test("all rates follow the shared clock without dropping a half-cycle", () => {
  for (const rate of flashRates) {
    const rule = { ...defaultFlash, mode: "off", rate };
    const phases = Array.from({ length: 24 }, (_, step) =>
      flashPhase((step * 1000) / 6 + 1),
    );
    const colors = phases.map((phase) => flashPaint(rule, 7000, phase));
    const half = 3 / rate;
    assert.deepEqual(
      colors,
      phases.map((_, i) => (Math.floor(i / half) % 2 ? null : "off")),
    );
  }
});

test("a paused preview shows the steady alert color, or the normal layer for on/off mode", () => {
  assert.equal(flashPaint(defaultFlash, 6500, null), defaultFlash.color);
  assert.equal(flashPaint({ ...defaultFlash, mode: "off" }, 6500, null), null);
});
