# Car component renderer trial

This trial compiles the shared component renderer to ES5 and compares it with the Designer. It does not install anything, change the USB payload, or enable **Send to MiatOff**. Both renderers run in Chromium for comparison. Opera Presto and the physical Mazda head unit remain untested.

Start `tools/meters_designer.py` on loopback port 8907. Install the Meters test dependencies as described in [`meters/tests/v3/README.md`](../../meters/tests/v3/README.md). Run this from the repository root:

```sh
trial=$(mktemp -d)
npm install --prefix "$trial" --ignore-scripts --no-audit --no-fund typescript@5.9.3
node dev/component-car/compile.mjs "$trial/node_modules/typescript" "$trial/component-trial.js"
node dev/component-car/parity.mjs "$trial/component-trial.js" meters/tests/v3/node_modules
```

Set `CHROME_CHANNEL=chrome` to use an installed Google Chrome instead of Playwright Chromium. Optionally pass the local Designer origin as the third argument to `parity.mjs`.

The fixtures cover a 240 km/h speed scale, a flashing segmented shift light and a coolant reading with static SVG artwork. The script checks that the generated renderer parses as ES5 and compares the output pixels at different reading values and flash phases.

Before enabling handoff:

1. Define a versioned component payload with limits for layers, images, and the total page size. Validate it in both the editor and desktop builder. Resolve SVG recoloring before shipping and preserve layout backups.
2. Connect the shared renderer to the car's live Custom page drawing. Test caching, page switches, missing readings, and failed image loads without affecting other gauges.
3. Run editor → builder → generated payload → Meters tests in the car browser harness. Test the target head unit's image decoding, font behavior, refresh rate and memory use before calling it ready for the car.

Leave unsupported pages in the draft and keep the handoff guard until the builder and renderer both handle them. Do not silently skip them from a full-collection send.
