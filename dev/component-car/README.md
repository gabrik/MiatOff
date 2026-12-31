# Car component renderer

The desktop Designer sends a version 1 component snapshot. It rasterizes gauge artwork first, including SVG path colors. The builder validates the snapshot, deduplicates artwork and writes `js/custom-pages.js`. The editable draft and its library do not change. The car uses live metric readings and does not load remote artwork or execute user scripts.

## Regenerate the ES5 geometry

Use a temporary directory for the pinned compiler. Regenerate the checked-in file after changing shared geometry or reading definitions.

```sh
trial=$(mktemp -d)
npm install --prefix "$trial" --no-audit --no-fund typescript@5.9.3
node dev/component-car/compile.mjs "$trial/node_modules/typescript" meters/js/component-geometry.js
CHROME_CHANNEL=chrome node dev/component-car/parity.mjs meters/js/component-geometry.js meters/tests/v3/node_modules
```

The parity script compares geometry in Chromium against a running Designer at `http://127.0.0.1:8907`. Pass another Designer URL as the third argument if needed. It covers a speed scale, a flashing shift light and a coolant gauge with artwork. The builder browser test also sends a gauge to a temporary desktop library, builds the real USB payload and checks a live reading change and recolored artwork in the car app.

## Parked hardware check

Opera Presto and the physical Mazda head unit remain untested. Chromium does not prove that the head unit renders serialized SVG images, nested PNG artwork, text, or flashing correctly. Check frame timing and memory on the head unit before recommending use while driving.

1. Back up the editable layout and keep a working Meters stick.
2. Test one Custom page while parked. Include a readable coolant gauge, one recolored image, and an existing instrument.
3. Check reading changes, missing data, artwork, page switching and a return to a built-in Meters style.
4. If the page fails or Meters slows down, switch to a built-in style and restore the working Meters payload.
